import hashlib
import logging
import os
import time
from datetime import datetime
from html import escape
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from core import db, now_iso, require_admin
from settings_store import get_settings

logger = logging.getLogger(__name__)
CONNECTORS_BASE = (os.environ.get("INTEGRATION_PROXY_URL") or "").strip() or "https://integrations.emergentagent.com"
admin = APIRouter(prefix="/api/admin/mailchimp", dependencies=[Depends(require_admin)])
_tokens: dict[str, tuple[str, float]] = {}
_endpoint: dict[str, str] = {}


class ConnectorError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


def conn_id() -> str | None:
    return os.environ.get("MAILCHIMP_CONNECTION_ID")


def _expiry(expires_at: str | None) -> float:
    try:
        return datetime.fromisoformat(expires_at.replace("Z", "+00:00")).timestamp()
    except (AttributeError, ValueError):
        return time.time() + 300


async def provider_token(fresh: bool = False) -> str:
    cid = conn_id()
    key = os.environ.get("EMERGENT_LLM_KEY")
    if not cid or not key:
        raise ConnectorError("connection_not_found", "Connect Mailchimp in the chat")
    token, expires = _tokens.get(cid, ("", 0.0))
    if token and not fresh and time.time() < expires - 60:
        return token
    async with httpx.AsyncClient(timeout=15) as client:
        r = await client.post(CONNECTORS_BASE.rstrip("/") + "/connectors/v2/access-token",
                              headers={"Authorization": f"Bearer {key}"}, json={"connection_id": cid})
    try:
        body = r.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    if r.status_code != 200 or not body.get("access_token"):
        raise ConnectorError(body.get("code", "provider_error"), "Mailchimp connector did not return a token")
    _tokens[cid] = (body["access_token"], _expiry(body.get("expires_at")))
    return body["access_token"]


async def api_endpoint() -> str:
    if "url" not in _endpoint:
        token = await provider_token()
        async with httpx.AsyncClient(timeout=15) as client:
            r = await client.get("https://login.mailchimp.com/oauth2/metadata", headers={"Authorization": f"OAuth {token}"})
        r.raise_for_status()
        base = urlsplit(r.json()["api_endpoint"])
        if (base.scheme != "https" or not base.hostname or not base.hostname.endswith(".api.mailchimp.com")
                or base.username or base.password or base.port not in (None, 443)
                or base.path not in ("", "/") or base.query or base.fragment):
            raise ConnectorError("provider_error", "Invalid Mailchimp API endpoint")
        _endpoint["url"] = f"https://{base.hostname}"
    return _endpoint["url"]


async def mc(method: str, path: str, **kw) -> dict:
    if method != "GET" and os.environ.get("VERCEL_ENV") in {"preview", "development"}:
        raise HTTPException(503, "Mailchimp writes disabled in this environment")
    try:
        base = await api_endpoint()
        for fresh in (False, True):
            token = await provider_token(fresh=fresh)
            async with httpx.AsyncClient(timeout=30) as client:
                r = await client.request(method, base + path, headers={"Authorization": f"Bearer {token}"}, **kw)
            if r.status_code != 401:
                break
    except ConnectorError as e:
        msg = {"connection_expired": "Reconnect Mailchimp in the chat", "connection_not_found": "Connect Mailchimp in the chat"}.get(e.code, str(e))
        raise HTTPException(503 if e.code in ("provider_error", "unavailable", "rate_limited") else 400, msg)
    except (httpx.HTTPError, KeyError, ValueError, TypeError):
        raise HTTPException(503, "Mailchimp is unreachable, try again later")
    if r.status_code >= 400:
        logger.warning("Mailchimp request failed (status %d)", r.status_code)
        raise HTTPException(429 if r.status_code == 429 else 502, "Mailchimp rejected the request")
    try:
        return r.json() if r.content else {}
    except ValueError:
        raise HTTPException(502, "Invalid Mailchimp response") from None


def _hash(email: str) -> str:
    return hashlib.md5(email.lower().encode()).hexdigest()


async def add_subscriber(email: str, list_id: str | None = None) -> str:
    s = dict((await get_settings())["mailchimp"])
    if list_id:
        s["list_id"], s["enabled"] = list_id, True
    if not (s.get("enabled") and s.get("list_id") and conn_id()):
        return "skipped"
    body = {"email_address": email, "status_if_new": "pending" if s.get("double_opt_in", True) else "subscribed"}
    await mc("PUT", f"/3.0/lists/{s['list_id']}/members/{_hash(email)}", json=body)
    if s.get("tag"):
        await mc("POST", f"/3.0/lists/{s['list_id']}/members/{_hash(email)}/tags", json={"tags": [{"name": s["tag"], "status": "active"}]})
    return s["list_id"]


async def sync_one(email: str, list_id: str | None = None) -> None:
    try:
        state = await add_subscriber(email, list_id)
        if state != "skipped":
            await db.subscribers.update_one({"email": email}, {"$set": {"mailchimp": "synced", "mailchimp_list": state, "mailchimp_error": "", "mailchimp_at": now_iso()}})
    except HTTPException as e:
        logger.warning("Mailchimp sync failed for a subscriber: %s", e.detail)
        await db.subscribers.update_one({"email": email}, {"$set": {"mailchimp": "failed", "mailchimp_error": str(e.detail)[:200]}})


@admin.get("/status")
async def status():
    if not conn_id():
        return {"connected": False}
    try:
        data = await mc("GET", "/3.0/lists", params={"count": 100, "fields": "lists.id,lists.name,lists.stats.member_count,total_items"})
        return {"connected": True, "audiences": [{"id": l["id"], "name": l["name"], "members": l["stats"]["member_count"]} for l in data.get("lists", [])]}
    except HTTPException as e:
        return {"connected": False, "error": e.detail}


@admin.post("/sync")
async def sync_all(list_id: str | None = None):
    list_id = list_id or (await get_settings())["mailchimp"].get("list_id")
    if not list_id:
        raise HTTPException(400, "Pick a Mailchimp audience first")
    subs = await db.subscribers.find({"$or": [{"mailchimp": {"$ne": "synced"}}, {"mailchimp_list": {"$ne": list_id}}]}, {"_id": 0, "email": 1}).to_list(5000)
    for sub in subs:
        await sync_one(sub["email"], list_id)
    failed = await db.subscribers.count_documents({"mailchimp": "failed"})
    return {"attempted": len(subs), "failed": failed}


class DraftReq(BaseModel):
    subject: str
    content: str


async def make_campaign(subject: str, content: str, link: str = "", link_label: str = "Shop the drop", send: bool = False) -> dict:
    st = await get_settings()
    s = st["mailchimp"]
    if not conn_id():
        raise HTTPException(400, "Connect Mailchimp in the chat first")
    if not s.get("list_id"):
        raise HTTPException(400, "Pick a Mailchimp audience first and save")
    camp = await mc("POST", "/3.0/campaigns", json={
        "type": "regular", "recipients": {"list_id": s["list_id"]},
        "settings": {"subject_line": subject[:150], "title": f"{st['brand']['name']} — {subject[:80]}",
                     "from_name": st["brand"]["name"][:60], "reply_to": s.get("reply_to") or st["brand"].get("support_email") or ""}})
    paras = "".join(f"<p>{escape(p)}</p>" for p in content.split("\n") if p.strip())
    if link.startswith("https://"):
        paras += (f"<p><a href='{escape(link)}' style='display:inline-block;background:{st['theme']['accent']};color:#08080A;padding:14px 26px;"
                  f"font-weight:bold;text-decoration:none'>{escape(link_label)}</a></p>")
    await mc("PUT", f"/3.0/campaigns/{camp['id']}/content", json={"html": f"<div style='font-family:Arial,sans-serif'>{paras}</div>"})
    if send:
        await mc("POST", f"/3.0/campaigns/{camp['id']}/actions/send")
    return {"id": camp["id"], "web_id": camp.get("web_id"), "edit_url": f"https://admin.mailchimp.com/campaigns/edit?id={camp.get('web_id')}", "sent": send}


async def send_campaign(cid: str) -> None:
    try:
        await mc("POST", f"/3.0/campaigns/{cid}/actions/send")
    except HTTPException:
        c = await mc("GET", f"/3.0/campaigns/{cid}")
        if c.get("status") not in ("sent", "sending"):
            raise


@admin.post("/draft")
async def create_draft(req: DraftReq):
    return await make_campaign(req.subject, req.content)
