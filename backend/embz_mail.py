"""EMBZ Mail — the store's own Mailchimp replacement.

Subscribers with double opt-in, admin email campaigns with per-recipient
delivery claims, and one-click unsubscribe. Sending goes through
emailer.send_email (Resend / Brevo free tiers, Emergent legacy fallback);
with no provider configured nothing is ever reported as sent.

Tokens are stored only as SHA-256 hashes. Because the plaintext is never
kept, a fresh unsubscribe token is minted (and its hash stored) at each
campaign send, so the footer link in the latest email is the live one.
"""

import csv
import hashlib
import hmac
import io
import logging
import os
import re
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from html import escape
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse, StreamingResponse
from pydantic import BaseModel, EmailStr, Field
from pymongo.errors import DuplicateKeyError

import emailer
from core import db, now_iso, rate_limit, require_admin
from settings_store import get_settings

logger = logging.getLogger(__name__)

public = APIRouter(prefix="/api")
admin = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])

CONFIRM_TTL_DAYS = 7
STALE_CLAIM_MINUTES = 15
STATUSES = ("pending", "confirmed", "unsubscribed")


# ---------------------------------------------------------------- tokens
def _new_token() -> str:
    return secrets.token_urlsafe(32)


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _token_matches(token: str, stored_hash: str | None) -> bool:
    return bool(stored_hash) and hmac.compare_digest(_token_hash(token), stored_hash)


def public_origin(request: Request | None = None) -> str:
    configured = (os.environ.get("EMBZ_PUBLIC_URL") or "").strip().rstrip("/")
    if configured.startswith("https://"):
        return configured
    if request is not None:
        return str(request.base_url).rstrip("/")
    return ""


def _link(origin: str, path: str, token: str) -> str:
    return f"{origin}{path}?token={quote(token)}"


# ---------------------------------------------------------------- rendering
def render_body_html(body: str) -> str:
    """Tiny safe markdown subset: # headings, - lists, **bold**, [text](https://…)."""
    out, in_list = [], False
    for raw in (body or "").splitlines():
        line = raw.strip()
        if line.startswith("- "):
            if not in_list:
                out.append('<ul style="margin:0 0 14px;padding-left:20px;color:#D4D4D8;font-size:15px;line-height:1.6">')
                in_list = True
            out.append(f"<li>{_inline(line[2:])}</li>")
            continue
        if in_list:
            out.append("</ul>")
            in_list = False
        if not line:
            continue
        if line.startswith("## "):
            out.append(f'<h2 style="margin:22px 0 8px;font-size:20px;text-transform:uppercase">{_inline(line[3:])}</h2>')
        elif line.startswith("# "):
            out.append(f'<h1 style="margin:22px 0 8px;font-size:26px;text-transform:uppercase">{_inline(line[2:])}</h1>')
        else:
            out.append(f'<p style="margin:0 0 14px;color:#D4D4D8;font-size:15px;line-height:1.6">{_inline(line)}</p>')
    if in_list:
        out.append("</ul>")
    return "".join(out)


def _inline(text: str) -> str:
    html = escape(text)
    html = re.sub(r"\[([^\]]+)\]\((https://[^\s)]+)\)",
                  r'<a href="\2" style="color:#FFB800">\1</a>', html)
    html = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", html)
    return html


def render_campaign_html(campaign: dict, settings: dict, unsubscribe_url: str) -> str:
    brand, accent = settings["brand"]["name"], settings["theme"]["accent"]
    preheader = escape(campaign.get("preheader") or "")
    inner = ""
    if preheader:
        inner += (f'<div style="display:none;max-height:0;overflow:hidden">{preheader}</div>')
    inner += render_body_html(campaign.get("body") or "")
    inner += (f'<p style="margin:28px 0 0;font-size:12px;color:#A1A1AA">You are receiving this because you '
              f'confirmed your subscription to {escape(brand)} drop alerts. '
              f'<a href="{escape(unsubscribe_url)}" style="color:#A1A1AA;text-decoration:underline">Unsubscribe</a></p>')
    return emailer._shell(brand, accent, campaign.get("subject") or brand, inner)


def render_campaign_text(campaign: dict, unsubscribe_url: str) -> str:
    body = re.sub(r"\[([^\]]+)\]\((https://[^\s)]+)\)", r"\1 (\2)", campaign.get("body") or "")
    body = body.replace("**", "")
    return f"{body.strip()}\n\nUnsubscribe: {unsubscribe_url}\n"


# ---------------------------------------------------------------- subscribers
def _status_of(doc: dict | None) -> str:
    status = (doc or {}).get("status")
    return status if status in STATUSES else "pending"  # legacy rows never confirmed in EMBZ Mail


async def subscribe_email(email: str, source: str = "drop-alert", origin: str = "") -> dict:
    """Create/refresh a pending subscriber and send double opt-in if possible.

    Never claims a subscription that has not been confirmed, and never
    depends on Mailchimp sync.
    """
    email = email.strip().lower()
    existing = await db.subscribers.find_one({"email": email}, {"_id": 0})
    if existing and _status_of(existing) == "confirmed":
        return {"ok": True, "status": "confirmed", "confirmation": "already_confirmed",
                "message": "You're already confirmed on the list."}
    confirm_token, unsub_token = _new_token(), _new_token()
    now = now_iso()
    await db.subscribers.update_one(
        {"email": email},
        {"$set": {"email": email, "status": "pending", "source": (source or "drop-alert")[:64],
                  "confirm_token_hash": _token_hash(confirm_token),
                  "unsubscribe_token_hash": _token_hash(unsub_token),
                  "confirm_expires_at": (datetime.now(timezone.utc) + timedelta(days=CONFIRM_TTL_DAYS)).isoformat(),
                  "confirmation_sent_at": "", "updated_at": now},
         "$setOnInsert": {"at": now, "created_at": now}},
        upsert=True)
    if not emailer.email_configured() or os.environ.get("VERCEL_ENV") in {"preview", "development"}:
        return {"ok": True, "status": "pending", "confirmation": "pending_configuration",
                "message": "Almost there — confirmation email is pending mail setup."}
    settings = await get_settings()
    brand, accent = settings["brand"]["name"], settings["theme"]["accent"]
    confirm_url = _link(origin, "/api/confirm", confirm_token)
    unsub_url = _link(origin, "/api/unsubscribe", unsub_token)
    inner = (f'<p style="font-size:15px;color:#D4D4D8">Confirm you want {escape(brand)} drop alerts. '
             f'No confirmation, no emails — simple.</p>'
             f'{emailer._button(confirm_url, "Confirm subscription", accent)}'
             f'<p style="margin:24px 0 0;font-size:12px;color:#A1A1AA">Didn\'t sign up? '
             f'<a href="{escape(unsub_url)}" style="color:#A1A1AA;text-decoration:underline">Unsubscribe</a> '
             f'and we will not email you again.</p>')
    try:
        await emailer.send_email(
            to=[email], subject=f"Confirm your {brand} drop alerts", from_name=brand,
            html=emailer._shell(brand, accent, "Confirm subscription", inner),
            text=f"Confirm your {brand} drop alerts: {confirm_url}\n\nUnsubscribe: {unsub_url}\n",
            reply_to=settings["brand"].get("support_email") or None,
            idempotency_key=f"confirm-{_token_hash(confirm_token)[:32]}",
            headers={"List-Unsubscribe": f"<{unsub_url}>",
                     "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"})
    except (HTTPException, ValueError) as exc:
        logger.warning("Confirmation email failed (%s)", type(exc).__name__)
        return {"ok": True, "status": "pending", "confirmation": "send_failed",
                "message": "Saved — confirmation email could not be sent yet. Try again shortly."}
    await db.subscribers.update_one({"email": email}, {"$set": {"confirmation_sent_at": now_iso()}})
    return {"ok": True, "status": "pending", "confirmation": "sent",
            "message": "Check your inbox to confirm your subscription."}


async def confirm_token(token: str) -> dict:
    if not token or len(token) > 200:
        raise HTTPException(404, "Confirmation link not recognised")
    doc = await db.subscribers.find_one({"confirm_token_hash": _token_hash(token)}, {"_id": 0})
    if not doc or not _token_matches(token, doc.get("confirm_token_hash")):
        raise HTTPException(404, "Confirmation link not recognised")
    if _status_of(doc) == "confirmed":
        return {"ok": True, "status": "confirmed", "message": "Already confirmed — you're on the list."}
    expires = doc.get("confirm_expires_at") or ""
    if expires and expires < now_iso():
        raise HTTPException(410, "Confirmation link expired — sign up again for a fresh one")
    await db.subscribers.update_one(
        {"email": doc["email"]},
        {"$set": {"status": "confirmed", "confirmed_at": now_iso(), "updated_at": now_iso()},
         "$unset": {"confirm_token_hash": "", "confirm_expires_at": "", "unsubscribed_at": ""}})
    return {"ok": True, "status": "confirmed", "message": "Confirmed — you'll hear about the next drop first."}


async def unsubscribe_token(token: str) -> dict:
    if not token or len(token) > 200:
        raise HTTPException(404, "Unsubscribe link not recognised")
    doc = await db.subscribers.find_one({"unsubscribe_token_hash": _token_hash(token)}, {"_id": 0})
    if not doc or not _token_matches(token, doc.get("unsubscribe_token_hash")):
        raise HTTPException(404, "Unsubscribe link not recognised")
    if _status_of(doc) != "unsubscribed":
        await db.subscribers.update_one(
            {"email": doc["email"]},
            {"$set": {"status": "unsubscribed", "unsubscribed_at": now_iso(), "updated_at": now_iso()},
             "$unset": {"confirm_token_hash": "", "confirm_expires_at": ""}})
    return {"ok": True, "status": "unsubscribed", "message": "Unsubscribed — no more drop alerts."}


def _result_page(title: str, message: str) -> HTMLResponse:
    html = (f'<!doctype html><html lang="en"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width,initial-scale=1"><title>{escape(title)}</title></head>'
            f'<body style="margin:0;background:#08080A;color:#F5F5F7;font-family:Arial,sans-serif">'
            f'<main style="max-width:560px;margin:12vh auto;padding:32px;border:1px solid #262630;background:#111114">'
            f'<h1 style="margin:0 0 12px;text-transform:uppercase">{escape(title)}</h1>'
            f'<p style="color:#D4D4D8;line-height:1.6">{escape(message)}</p>'
            f'<p><a href="/" style="color:#FFB800">Back to the store</a></p></main></body></html>')
    return HTMLResponse(html)


class SubscribeIn(BaseModel):
    email: EmailStr
    source: str = Field(default="drop-alert", max_length=64)


@public.post("/subscribe")
async def subscribe(body: SubscribeIn, request: Request):
    await rate_limit("subscribe", request.client.host if request.client else "unknown", 5)
    return await subscribe_email(body.email, body.source, public_origin(request))


@public.get("/confirm")
async def confirm(token: str = Query(max_length=200)):
    try:
        result = await confirm_token(token)
    except HTTPException as exc:
        return _result_page("Link problem", str(exc.detail))
    return _result_page("You're in", result["message"])


@public.get("/unsubscribe")
async def unsubscribe_get(token: str = Query(max_length=200)):
    try:
        result = await unsubscribe_token(token)
    except HTTPException as exc:
        return _result_page("Link problem", str(exc.detail))
    return _result_page("Unsubscribed", result["message"])


@public.post("/unsubscribe")
async def unsubscribe_post(token: str = Query(max_length=200)):
    # RFC 8058 one-click unsubscribe from mail clients.
    return await unsubscribe_token(token)


# ---------------------------------------------------------------- campaigns
class CampaignIn(BaseModel):
    subject: str = Field(min_length=1, max_length=200)
    preheader: str = Field(default="", max_length=200)
    body: str = Field(min_length=1, max_length=50000)


class LegacyCampaignIn(BaseModel):
    title: str = Field(max_length=200)
    channel: str = Field(max_length=100)
    content: str = Field(max_length=50000)


def _public_campaign(doc: dict) -> dict:
    return {k: v for k, v in doc.items() if k != "_id"}


async def create_email_campaign(data: CampaignIn) -> dict:
    doc = {"id": str(uuid.uuid4()), "kind": "email", "subject": data.subject.strip(),
           "preheader": data.preheader.strip(), "body": data.body, "status": "draft",
           "counts": {"sent": 0, "failed": 0, "skipped": 0},
           "created_at": now_iso(), "updated_at": now_iso(), "sent_at": ""}
    await db.campaigns.insert_one(doc.copy())
    return doc


@admin.get("/campaigns")
async def list_campaigns(kind: str | None = None):
    query = {"kind": kind} if kind else {}
    return await db.campaigns.find(query, {"_id": 0}).sort("created_at", -1).to_list(200)


@admin.post("/campaigns")
async def create_campaign(payload: dict):
    if payload.get("subject") or payload.get("body"):
        return await create_email_campaign(CampaignIn(**payload))
    legacy = LegacyCampaignIn(**payload)
    doc = {**legacy.model_dump(), "id": str(uuid.uuid4()), "kind": "content", "created_at": now_iso()}
    await db.campaigns.insert_one(doc.copy())
    return doc


@admin.get("/campaigns/{cid}")
async def get_campaign(cid: str):
    doc = await db.campaigns.find_one({"id": cid}, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Campaign not found")
    return doc


@admin.put("/campaigns/{cid}")
async def update_campaign(cid: str, data: CampaignIn):
    doc = await db.campaigns.find_one({"id": cid}, {"_id": 0})
    if not doc or doc.get("kind") != "email":
        raise HTTPException(404, "Email campaign not found")
    if doc.get("status") in ("sending", "sent"):
        raise HTTPException(409, "A sent or sending campaign cannot be edited")
    changes = {"subject": data.subject.strip(), "preheader": data.preheader.strip(),
               "body": data.body, "status": "draft", "updated_at": now_iso()}
    await db.campaigns.update_one({"id": cid}, {"$set": changes})
    return {**doc, **changes}


@admin.delete("/campaigns/{cid}")
async def delete_campaign(cid: str):
    doc = await db.campaigns.find_one({"id": cid}, {"_id": 0, "status": 1})
    if doc and doc.get("status") in ("sending", "sent"):
        raise HTTPException(409, "A sent or sending campaign cannot be deleted")
    await db.campaigns.delete_one({"id": cid})
    return {"ok": True}


class TestSendIn(BaseModel):
    email: EmailStr


@admin.post("/campaigns/{cid}/test")
async def test_campaign(cid: str, body: TestSendIn, request: Request):
    doc = await db.campaigns.find_one({"id": cid}, {"_id": 0})
    if not doc or doc.get("kind") != "email":
        raise HTTPException(404, "Email campaign not found")
    if os.environ.get("VERCEL_ENV") in {"preview", "development"}:
        raise HTTPException(503, "Campaign sends are disabled in Preview/development")
    settings = await get_settings()
    origin = public_origin(request)
    unsub_url = f"{origin}/api/unsubscribe"
    await emailer.send_email(
        to=[body.email.lower()], subject=f"[TEST] {doc['subject']}", from_name=settings["brand"]["name"],
        html=render_campaign_html(doc, settings, unsub_url),
        text=render_campaign_text(doc, unsub_url),
        reply_to=settings["brand"].get("support_email") or None,
        idempotency_key=f"campaign-test-{cid}-{uuid.uuid4().hex[:16]}")
    return {"ok": True, "test_sent_to": body.email.lower(), "provider": emailer.email_provider()}


async def _claim_delivery(campaign_id: str, email: str) -> str:
    """Returns 'claimed', 'sent' (already delivered) or 'skipped' (in flight)."""
    existing = await db.campaign_deliveries.find_one(
        {"campaign_id": campaign_id, "email": email}, {"_id": 0})
    now = now_iso()
    if not existing:
        try:
            await db.campaign_deliveries.insert_one(
                {"campaign_id": campaign_id, "email": email, "status": "sending",
                 "attempts": 1, "claimed_at": now, "created_at": now, "updated_at": now})
            return "claimed"
        except DuplicateKeyError:
            existing = await db.campaign_deliveries.find_one(
                {"campaign_id": campaign_id, "email": email}, {"_id": 0})
            if not existing:
                return "skipped"
    if existing.get("status") == "sent":
        return "sent"
    if existing.get("status") == "sending":
        claimed_at = existing.get("claimed_at") or ""
        stale_before = (datetime.now(timezone.utc) - timedelta(minutes=STALE_CLAIM_MINUTES)).isoformat()
        if claimed_at > stale_before:
            return "skipped"
    # failed, or a stale sending claim from a crashed run: reclaim it.
    result = await db.campaign_deliveries.update_one(
        {"campaign_id": campaign_id, "email": email, "status": existing.get("status"),
         "claimed_at": existing.get("claimed_at")},
        {"$set": {"status": "sending", "claimed_at": now, "updated_at": now},
         "$inc": {"attempts": 1}})
    return "claimed" if result.modified_count else "skipped"


async def send_email_campaign(cid: str, origin: str, batch_size: int = 50) -> dict:
    if os.environ.get("VERCEL_ENV") in {"preview", "development"}:
        raise HTTPException(503, "Campaign sends are disabled in Preview/development")
    if not emailer.email_configured():
        raise HTTPException(503, "Email is not configured yet — set RESEND_API_KEY or BREVO_API_KEY plus EMBZ_EMAIL_FROM")
    if not origin.startswith("https://"):
        raise HTTPException(400, "Set EMBZ_PUBLIC_URL to the store's https origin before sending")
    campaign = await db.campaigns.find_one({"id": cid}, {"_id": 0})
    if not campaign or campaign.get("kind") != "email":
        raise HTTPException(404, "Email campaign not found")
    settings = await get_settings()
    brand = settings["brand"]["name"]
    await db.campaigns.update_one({"id": cid}, {"$set": {"status": "sending", "updated_at": now_iso()}})
    subscribers = await db.subscribers.find({"status": "confirmed"}, {"_id": 0}).sort("email", 1).to_list(100000)
    counts = {"sent": 0, "failed": 0, "skipped": 0}
    batch_size = max(1, min(batch_size, 200))
    for start in range(0, len(subscribers), batch_size):
        for sub in subscribers[start:start + batch_size]:
            email = sub["email"]
            claim = await _claim_delivery(cid, email)
            if claim == "sent":
                counts["skipped"] += 1
                continue
            if claim != "claimed":
                counts["skipped"] += 1
                continue
            unsub_token = _new_token()
            await db.subscribers.update_one(
                {"email": email}, {"$set": {"unsubscribe_token_hash": _token_hash(unsub_token)}})
            unsub_url = _link(origin, "/api/unsubscribe", unsub_token)
            try:
                message_id = await emailer.send_email(
                    to=[email], subject=campaign["subject"], from_name=brand,
                    html=render_campaign_html(campaign, settings, unsub_url),
                    text=render_campaign_text(campaign, unsub_url),
                    reply_to=settings["brand"].get("support_email") or None,
                    idempotency_key=f"campaign-{cid}-{hashlib.sha256(email.encode()).hexdigest()[:32]}",
                    headers={"List-Unsubscribe": f"<{unsub_url}>",
                             "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"})
            except (HTTPException, ValueError) as exc:
                counts["failed"] += 1
                await db.campaign_deliveries.update_one(
                    {"campaign_id": cid, "email": email},
                    {"$set": {"status": "failed", "updated_at": now_iso(),
                              "error": str(getattr(exc, "detail", exc))[:200]}})
                continue
            counts["sent"] += 1
            await db.campaign_deliveries.update_one(
                {"campaign_id": cid, "email": email},
                {"$set": {"status": "sent", "sent_at": now_iso(), "updated_at": now_iso(),
                          "provider": emailer.email_provider(), "message_id": message_id, "error": ""}})
    totals = {
        "sent": await db.campaign_deliveries.count_documents({"campaign_id": cid, "status": "sent"}),
        "failed": await db.campaign_deliveries.count_documents({"campaign_id": cid, "status": "failed"}),
        "skipped": counts["skipped"],
    }
    status = "failed" if totals["failed"] else "sent"
    await db.campaigns.update_one(
        {"id": cid},
        {"$set": {"status": status, "counts": totals, "updated_at": now_iso(),
                  "sent_at": now_iso() if status == "sent" else campaign.get("sent_at", "")}})
    return {"ok": status == "sent", "campaign_id": cid, "status": status,
            "recipients": len(subscribers), "counts": totals, "provider": emailer.email_provider()}


@admin.post("/campaigns/{cid}/send")
async def send_campaign(cid: str, request: Request):
    return await send_email_campaign(cid, public_origin(request))


# ---------------------------------------------------------------- subscriber admin
@admin.get("/subscribers/stats")
async def subscriber_stats():
    counts = {status: 0 for status in STATUSES}
    docs = await db.subscribers.find({}, {"_id": 0, "status": 1}).to_list(100000)
    for doc in docs:
        counts[_status_of(doc)] += 1
    return {"total": len(docs), **counts, "provider": emailer.email_status(),
            "mailchimp": {"optional_legacy": True}}


@admin.get("/subscribers/export.csv")
async def export_subscribers():
    docs = await db.subscribers.find({}, {"_id": 0}).sort("email", 1).to_list(100000)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["email", "status", "source", "created_at", "confirmed_at", "unsubscribed_at"])
    for doc in docs:
        writer.writerow([doc.get("email", ""), _status_of(doc), doc.get("source", ""),
                         doc.get("created_at") or doc.get("at", ""), doc.get("confirmed_at", ""),
                         doc.get("unsubscribed_at", "")])
    return StreamingResponse(iter([buffer.getvalue()]), media_type="text/csv",
                             headers={"Content-Disposition": "attachment; filename=embz-subscribers.csv"})
