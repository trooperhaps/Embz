import hashlib
import hmac
import logging
import os
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pymongo.errors import DuplicateKeyError
from pydantic import BaseModel, field_validator

from ai_tools import ask_json, product_copy
from chat_files import brand_context
from core import db, effective_images, now_iso, publish_errors, require_admin
from mailchimp import make_campaign, send_campaign
from settings_store import get_settings

logger = logging.getLogger(__name__)
admin = APIRouter(prefix="/api/admin/drops", dependencies=[Depends(require_admin)])
public = APIRouter(prefix="/api")


class Post(BaseModel):
    channel: str
    content: str


class DropIn(BaseModel):
    name: str
    launch_at: str
    product_ids: list[str]
    email_mode: str = "draft"
    email_subject: str = ""
    email_body: str = ""
    social: list[Post] = []
    store_url: str = ""

    @field_validator("launch_at")
    @classmethod
    def utc(cls, v: str) -> str:
        try:
            d = datetime.fromisoformat(v.replace("Z", "+00:00"))
        except ValueError:
            raise ValueError("Invalid launch date")
        return (d if d.tzinfo else d.replace(tzinfo=timezone.utc)).astimezone(timezone.utc).isoformat()

    @field_validator("email_mode")
    @classmethod
    def mode(cls, v: str) -> str:
        if v not in ("send", "draft", "off"):
            raise ValueError("email_mode must be send, draft or off")
        return v


async def validate(d: DropIn) -> None:
    if not d.name.strip() or not d.product_ids:
        raise HTTPException(400, "Give the drop a name and pick at least one product")
    if await db.products.count_documents({"id": {"$in": d.product_ids}, "status": {"$ne": "archived"}}) != len(set(d.product_ids)):
        raise HTTPException(400, "Some picked products no longer exist")


@admin.get("")
async def list_drops():
    return await db.drops.find({"status": {"$ne": "cancelled"}}, {"_id": 0}).sort("launch_at", -1).to_list(100)


@admin.post("")
async def create_drop(d: DropIn):
    await validate(d)
    doc = {**d.model_dump(), "id": str(uuid.uuid4()), "status": "scheduled", "created_at": now_iso()}
    await db.drops.insert_one(doc.copy())
    return doc


@admin.put("/{did}")
async def update_drop(did: str, d: DropIn):
    await validate(d)
    res = await db.drops.update_one({"id": did, "status": "scheduled"}, {"$set": {**d.model_dump(), "updated_at": now_iso()}})
    if not res.matched_count:
        raise HTTPException(400, "Only scheduled drops can be edited")
    return await db.drops.find_one({"id": did}, {"_id": 0})


@admin.delete("/{did}")
async def cancel_drop(did: str):
    await db.drops.update_one({"id": did, "status": "scheduled"}, {"$set": {"status": "cancelled", "updated_at": now_iso()}})
    return {"ok": True}


@admin.post("/{did}/launch")
async def launch_now(did: str):
    r = await launch(did, manual=True)
    if not r:
        raise HTTPException(400, "This drop can't be launched right now")
    if r.get("failed"):
        raise HTTPException(502, f"{r['error']} — products already live stay live; press Retry launch")
    return r


class KitReq(BaseModel):
    name: str
    product_ids: list[str]
    launch_at: str = ""
    notes: str = ""


@admin.post("/kit")
async def launch_kit(req: KitReq):
    s = await get_settings()
    products = await db.products.find({"id": {"$in": req.product_ids}}, {"_id": 0}).to_list(50)
    if not products:
        raise HTTPException(400, "Pick at least one product")
    brand_text, brand_images = await brand_context()
    channels = [c for c in ("instagram", "tiktok", "x", "facebook", "threads", "pinterest") if c in ("instagram", "tiktok", "x") or s["social"].get(c)]
    cur = s["commerce"]["currency"].upper()
    lines = "\n\n".join(f"{p['name']} — {p['price_cents'] / 100:.2f} {cur}\n{product_copy(p)}" for p in products)
    data = await ask_json(
        "You are the launch copywriter of a street fashion label. Write a drop launch kit using ONLY the real product data given. Return ONLY JSON "
        "{\"email_subject\": str, \"email_body\": str (plain text, 80-160 words, short punchy paragraphs, no links, no placeholders), "
        f"\"social\": [{{\"channel\": one of {channels}, \"content\": str (ready to post, with hashtags where native)}}] one per channel, "
        "plus one extra 'countdown' post for instagram}." + brand_text,
        f"Brand: {s['brand']['name']} — {s['brand']['slogan']}\nDrop: {req.name}\nLaunch: {req.launch_at or 'soon'}\nNotes: {req.notes or '-'}\n\nProducts:\n{lines}",
        brand_images)
    social = [{"channel": str(x.get("channel", "instagram"))[:20], "content": str(x.get("content", ""))} for x in data.get("social") or [] if isinstance(x, dict) and x.get("content")]
    return {"email_subject": str(data.get("email_subject") or ""), "email_body": str(data.get("email_body") or ""), "social": social}


async def save_steps(did: str, steps: dict) -> None:
    await db.drops.update_one({"id": did}, {"$set": {"steps": steps}})


async def publish_step(d: dict) -> dict:
    block = (await get_settings())["ai"].get("brand_check") == "block"
    published, held = [], []
    for p in await db.products.find({"id": {"$in": d["product_ids"]}, "status": {"$ne": "archived"}}, {"_id": 0}).to_list(100):
        bc = p.get("brand_check") or {}
        if block and not (bc.get("verdict") == "pass" and bc.get("copy") == product_copy(p)):
            held.append(p["name"])
            continue
        if publish_errors(p):
            held.append(p["name"])
            continue
        await db.products.update_one({"id": p["id"]}, {"$set": {"status": "active", "drop_label": p.get("drop_label") or d["name"][:30], "updated_at": now_iso()}})
        published.append(p["name"])
    return {"published": published, "held": held}


async def email_step(d: dict, steps: dict) -> str:
    if os.getenv("VERCEL_ENV") == "preview":
        return "suppressed in preview"
    if d["email_mode"] == "off" or not d.get("email_subject") or not d.get("email_body"):
        return "off"
    if not steps.get("campaign_id"):
        r = await make_campaign(d["email_subject"], d["email_body"], d.get("store_url", ""))
        steps.update(campaign_id=r["id"], edit_url=r["edit_url"])
        await save_steps(d["id"], steps)
    if d["email_mode"] == "send" and steps["products"]["published"]:
        await send_campaign(steps["campaign_id"])
        return "sent to your Mailchimp audience"
    return f"Mailchimp draft ready: {steps['edit_url']}"


async def launch(did: str, manual: bool = False) -> dict | None:
    t = now_iso()
    stale = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
    due = {} if manual else {"launch_at": {"$lte": t}}
    f = {"id": did, "$or": [{"status": "scheduled", **due}, {"status": "failed", **({} if manual else {"attempts": {"$lt": 3}})},
                            {"status": "launching", "launch_started_at": {"$lt": stale}}]}
    d = await db.drops.find_one_and_update(f, {"$set": {"status": "launching", "launch_started_at": t, "error": ""}, "$inc": {"attempts": 1}},
                                           projection={"_id": 0}, return_document=True)
    if not d:
        return None
    steps = d.get("steps") or {}
    try:
        if "products" not in steps:
            steps["products"] = await publish_step(d)
            await save_steps(did, steps)
        if "email" not in steps:
            try:
                steps["email"] = await email_step(d, steps)
            except HTTPException as e:
                raise HTTPException(e.status_code, f"Launch email failed: {e.detail}")
            await save_steps(did, steps)
        if not steps.get("social"):
            for i, post in enumerate(d.get("social") or []):
                await db.campaigns.update_one({"id": f"{did}-{i}"}, {"$setOnInsert": {"id": f"{did}-{i}", "title": f"{d['name']} — {post['channel']}", "channel": post["channel"],
                                                                                    "content": post["content"], "drop_id": did, "created_at": now_iso()}}, upsert=True)
            steps["social"] = True
            await save_steps(did, steps)
    except Exception as e:
        msg = str(e.detail) if isinstance(e, HTTPException) else "Unexpected error"
        if not isinstance(e, HTTPException):
            logger.error("drop launch failed: %s", type(e).__name__)
        await db.drops.update_one({"id": did}, {"$set": {"status": "failed", "error": msg, "steps": steps}})
        await db.activity.insert_one({"id": str(uuid.uuid4()), "actor": "system", "at": now_iso(), "action": f"Drop '{d['name']}' launch failed: {msg[:120]}"})
        return {"failed": True, "error": msg, **steps.get("products", {})}
    results = {**steps["products"], "email": steps["email"], "social_saved": len(d.get("social") or [])}
    await db.drops.update_one({"id": did}, {"$set": {"status": "live", "launched_at": now_iso(), "results": results}})
    await db.activity.insert_one({"id": str(uuid.uuid4()), "actor": "system", "at": now_iso(),
                                  "action": f"Drop '{d['name']}' launched: {len(results['published'])} live, {len(results['held'])} held, email {results['email'][:60]}"})
    return results


async def launch_due() -> None:
    t = now_iso()
    stale = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
    q = {"$or": [{"status": "scheduled", "launch_at": {"$lte": t}}, {"status": "failed", "attempts": {"$lt": 3}},
                 {"status": "launching", "launch_started_at": {"$lt": stale}}]}
    for d in await db.drops.find(q, {"_id": 0, "id": 1}).sort("launch_at", 1).to_list(1):
        await launch(d["id"])


@public.get("/drops/next")
async def next_drop():
    d = await db.drops.find_one({"status": {"$in": ["scheduled", "launching", "failed"]}}, {"_id": 0}, sort=[("launch_at", 1)])
    if not d:
        since = (datetime.now(timezone.utc) - timedelta(hours=72)).isoformat()
        d = await db.drops.find_one({"status": "live", "launched_at": {"$gte": since}}, {"_id": 0}, sort=[("launched_at", -1)])
    if not d:
        return {"drop": None}
    prods = await db.products.find({"id": {"$in": d["product_ids"]}, "status": {"$ne": "archived"}}, {"_id": 0, "images": 1, "custom_images": 1}).to_list(50)
    return {"drop": {"id": d["id"], "name": d["name"], "launch_at": d["launch_at"], "status": "live" if d["status"] == "live" or (d.get("steps") or {}).get("products") else "scheduled",
                     "product_count": len(prods), "teaser_images": [effective_images(p)[0] for p in prods if effective_images(p)][:4]}}


@public.get("/cron/drops")
@public.post("/cron/drops")
async def cron_drops(request: Request, authorization: str = Header(None), x_webhook_id: str = Header(None)):
    # Vercel Cron uses GET and CRON_SECRET. Preserve authenticated legacy POST.
    secret = os.getenv("CRON_SECRET") if request.method == "GET" else os.getenv("WEBHOOK_CRON_SECRET")
    token = (authorization or "").removeprefix("Bearer ") if (authorization or "").startswith("Bearer ") else ""
    if not secret or not token or not hmac.compare_digest(token.encode(), secret.encode()):
        raise HTTPException(401, "Unauthorized")
    run_id = x_webhook_id
    if request.method == "POST":
        try:
            body = await request.json()
        except ValueError:
            raise HTTPException(400, "Invalid body") from None
        if not isinstance(body, dict):
            raise HTTPException(400, "Invalid body")
        run_id = run_id or body.get("run_id")
    if run_id is not None and (not isinstance(run_id, str) or not 1 <= len(run_id) <= 128):
        raise HTTPException(400, "Invalid run ID")
    # The drop itself is claimed atomically. Only record successful invocations.
    key = "drops:" + hashlib.sha256(run_id.encode()).hexdigest() if run_id else None
    if key and await db.cron_runs.find_one({"_id": key}):
        return {"ok": True, "duplicate": True}
    await launch_due()
    if key:
        try:
            await db.cron_runs.insert_one({"_id": key, "job": "drops", "at": now_iso()})
        except DuplicateKeyError:
            return {"ok": True, "duplicate": True}
    return {"ok": True}
