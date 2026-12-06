import asyncio
import logging
import os
import re
import uuid
from contextlib import suppress
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, FastAPI, File, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, EmailStr
from pymongo import ASCENDING, DESCENDING, IndexModel
from starlette.concurrency import run_in_threadpool
from starlette.middleware.cors import CORSMiddleware

import ai_agent
import ai_tools
import chat_files
import drops
import jobs
import lookbooks
import pod_import
import rewards
import emailer
import mailchimp
import payments
import printful
from ai_features import FEATURES
from core import SUPPLIERS, Product, normalize_stock, check_code, client, create_admin_session, db, now_iso, require_admin
from settings_store import admin_view, get_settings, public_view, save_settings
from storage import APP_NAME, MIME_TYPES, get_object, put_object

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)

INDEXES: dict[str, list[IndexModel]] = {
    "products": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("status", ASCENDING), ("created_at", DESCENDING)], name="status_created")],
    "orders": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("session_id", ASCENDING)], name="session_id"),
               IndexModel([("created_at", DESCENDING)], name="created_desc"), IndexModel([("stripe_payment_intent_id", ASCENDING)], name="pi")],
    "events": [IndexModel([("type", ASCENDING), ("at", DESCENDING)], name="type_at")],
    "admin_sessions": [IndexModel([("token", ASCENDING)], name="token", unique=True)],
    "ai_messages": [IndexModel([("session_id", ASCENDING), ("at", ASCENDING)], name="session_at")],
    "ai_sessions": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
    "files": [IndexModel([("storage_path", ASCENDING)], name="path")],
    "subscribers": [IndexModel([("email", ASCENDING)], name="email", unique=True)],
    "discount_codes": [IndexModel([("code", ASCENDING)], name="code", unique=True), IndexModel([("visitor", ASCENDING)], name="visitor")],
    "scores": [IndexModel([("visitor", ASCENDING)], name="visitor", unique=True), IndexModel([("score", DESCENDING)], name="score_desc")],
    "campaigns": [IndexModel([("created_at", DESCENDING)], name="created_desc")],
    "drops": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("status", ASCENDING), ("launch_at", ASCENDING)], name="status_launch")],
    "lookbooks": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("status", ASCENDING), ("published_at", DESCENDING)], name="status_pub")],
    "pod_events": [IndexModel([("event_id", ASCENDING)], name="event_id", unique=True)],
    "cron_runs": [IndexModel([("run_id", ASCENDING)], name="run_id", unique=True)],
    "ai_jobs": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
}


async def ensure_indexes() -> None:
    for collection, models in INDEXES.items():
        for model in models:
            try:
                await db[collection].create_indexes([model])
            except Exception as exc:
                logger.error("ensure_indexes(%s.%s): %s", collection, model.document["name"], exc)


app = FastAPI()
api = APIRouter(prefix="/api")
admin = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])


@api.get("/")
async def root():
    return {"ok": True}


# ---------- public ----------
@api.get("/settings/public")
async def settings_public():
    return public_view(await get_settings())


@api.get("/products")
async def list_products(category: str | None = None, q: str | None = None):
    f: dict = {"status": "active"}
    if category:
        f["category"] = category
    if q:
        f["name"] = {"$regex": re.escape(q), "$options": "i"}
    return await db.products.find(f, {"_id": 0}).sort([("featured", -1), ("created_at", -1)]).to_list(500)


@api.get("/products/{pid}")
async def get_product(pid: str):
    p = await db.products.find_one({"id": pid, "status": "active"}, {"_id": 0})
    if not p:
        raise HTTPException(404, "Product not found")
    return p


@api.get("/media/{path:path}")
async def media(path: str):
    rec = await db.files.find_one({"storage_path": path, "is_deleted": False})
    if not rec:
        raise HTTPException(404, "File not found")
    data, ct = await run_in_threadpool(get_object, path)
    return Response(content=data, media_type=rec.get("content_type", ct), headers={"Cache-Control": "public, max-age=31536000"})


class TrackEvent(BaseModel):
    type: str
    product_id: str | None = None
    path: str | None = None
    visitor: str | None = None


@api.post("/track")
async def track(e: TrackEvent):
    if e.type not in ("page_view", "product_view", "add_to_cart"):
        raise HTTPException(400, "Unknown event")
    await db.events.insert_one({**e.model_dump(), "at": now_iso()})
    return {"ok": True}


class Subscribe(BaseModel):
    email: EmailStr


@api.post("/subscribe")
async def subscribe(s: Subscribe):
    await db.subscribers.update_one({"email": s.email.lower()}, {"$setOnInsert": {"email": s.email.lower(), "at": now_iso()}}, upsert=True)
    asyncio.create_task(mailchimp.sync_one(s.email.lower()))
    return {"ok": True}


class LoginReq(BaseModel):
    code: str


@api.post("/admin/login")
async def admin_login(req: LoginReq, request: Request):
    check_code(req.code, request.client.host if request.client else "?")
    return {"token": await create_admin_session()}


# ---------- admin ----------
@admin.get("/me")
async def me():
    return {"ok": True}


@admin.post("/logout")
async def logout(request: Request):
    await db.admin_sessions.delete_one({"token": request.headers.get("x-admin-token")})
    return {"ok": True}


@admin.get("/settings")
async def admin_settings():
    return admin_view(await get_settings())


@admin.put("/settings")
async def update_settings(data: dict):
    return admin_view(await save_settings(data))


@admin.get("/features")
async def features():
    return FEATURES


@admin.get("/products")
async def admin_products():
    return await db.products.find({"status": {"$ne": "archived"}}, {"_id": 0}).sort("created_at", -1).to_list(1000)


@admin.post("/products")
async def create_product():
    raise HTTPException(400, "Products are designed in your print-on-demand store — import them from Products → Import from print store")


@admin.put("/products/{pid}")
async def update_product(pid: str, p: Product):
    data = normalize_stock(p).to_mongo()
    for k in ("id", "created_at", "created_by", "brand_check", "images", "supplier"):
        data.pop(k)
    data["updated_at"] = now_iso()
    old = await db.products.find_one({"id": pid}, {"_id": 0, "needs_price": 1, "price_cents": 1})
    if old and old.get("needs_price"):
        if p.price_cents == old["price_cents"] and p.status == "active":
            raise HTTPException(400, "The print store gave no price for this product — set your retail price before publishing")
        data["needs_price"] = p.price_cents == old["price_cents"]
    res = await db.products.update_one({"id": pid}, {"$set": data})
    if not res.matched_count:
        raise HTTPException(404, "Product not found")
    return await db.products.find_one({"id": pid}, {"_id": 0})


@admin.delete("/products/{pid}")
async def delete_product(pid: str):
    await db.products.update_one({"id": pid}, {"$set": {"status": "archived", "updated_at": now_iso()}})
    return {"ok": True}


@admin.post("/upload")
async def upload(file: UploadFile = File(...)):
    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(413, "File is too large (max 10MB)")
    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in (file.filename or "") else ""
    if ext not in MIME_TYPES:
        raise HTTPException(400, "Only JPG, PNG, GIF or WEBP images")
    path = f"{APP_NAME}/products/{uuid.uuid4()}.{ext}"
    try:
        result = await run_in_threadpool(put_object, path, data, MIME_TYPES[ext])
    except Exception as e:
        raise HTTPException(502, f"Storage error: {str(e)[:120]}")
    await db.files.insert_one({"id": str(uuid.uuid4()), "storage_path": result["path"], "content_type": MIME_TYPES[ext],
                               "original_filename": file.filename, "source": "upload", "is_deleted": False, "created_at": now_iso()})
    return {"path": result["path"]}


@admin.get("/orders")
async def orders(status: str | None = None):
    f = {"payment_status": "paid"} if status == "paid" else ({"status": status} if status else {})
    return await db.orders.find(f, {"_id": 0}).sort("created_at", -1).to_list(1000)


class OrderUpdate(BaseModel):
    status: str | None = None
    tracking_number: str | None = None
    notes: str | None = None


@admin.patch("/orders/{oid}")
async def update_order(oid: str, u: OrderUpdate):
    changes = {k: v for k, v in u.model_dump().items() if v is not None}
    if changes.get("status") and changes["status"] not in ("paid", "processing", "fulfilled", "shipped", "delivered", "cancelled"):
        raise HTTPException(400, "Invalid status")
    changes["updated_at"] = now_iso()
    await db.orders.update_one({"id": oid}, {"$set": changes})
    if changes.get("status") == "shipped":
        await emailer.send_order_email(oid, "shipped")
    return await db.orders.find_one({"id": oid}, {"_id": 0})


@admin.post("/orders/{oid}/resend-email")
async def resend_email(oid: str, kind: str = "confirmation"):
    if kind not in ("confirmation", "shipped"):
        raise HTTPException(400, "Unknown email")
    await db.orders.update_one({"id": oid}, {"$unset": {f"email_{kind}_sent": "", f"email_{kind}_error": ""}})
    await emailer.send_order_email(oid, kind)
    o = await db.orders.find_one({"id": oid}, {"_id": 0, f"email_{kind}_sent": 1, f"email_{kind}_error": 1})
    if not o.get(f"email_{kind}_sent"):
        raise HTTPException(502, o.get(f"email_{kind}_error") or "Email not sent (no customer email or tracking link)")
    return {"ok": True}


# ---------- game leaderboard ----------
class ScoreIn(BaseModel):
    visitor: str
    name: str
    score: int


@api.post("/game/score")
async def submit_score(s: ScoreIn):
    name = re.sub(r"[^A-Z0-9]", "", s.name.upper())[:3]
    if len(name) < 2 or not (6 <= len(s.visitor) <= 64) or not (0 < s.score <= 100000):
        raise HTTPException(400, "Invalid score")
    await db.scores.update_one({"visitor": s.visitor}, {"$set": {"name": name, "updated_at": now_iso()}, "$max": {"score": s.score},
                                                        "$setOnInsert": {"visitor": s.visitor, "created_at": now_iso()}}, upsert=True)
    rank = await db.scores.count_documents({"score": {"$gt": s.score}}) + 1
    return {"rank": rank}


@api.get("/game/leaderboard")
async def leaderboard():
    return await db.scores.find({}, {"_id": 0, "name": 1, "score": 1, "updated_at": 1}).sort("score", -1).to_list(10)


@api.get("/track/{token}")
async def track_order(token: str):
    o = await db.orders.find_one({"track_token": token, "payment_status": {"$ne": "pending"}}, {"_id": 0})
    if not o or len(token) < 16:
        raise HTTPException(404, "Order not found")
    return {k: o.get(k) for k in ("number", "status", "created_at", "updated_at", "tracking_number", "tracking_url", "currency", "total_cents")} | {
        "items": [{k: i.get(k) for k in ("name", "size", "color", "quantity", "image")} for i in o["items"]]}


@admin.get("/fulfilment")
async def fulfilment(supplier: str):
    if supplier not in SUPPLIERS:
        raise HTTPException(400, "Unknown supplier")
    orders = await db.orders.find({"payment_status": "paid", "status": {"$nin": ["cancelled", "refund_requested"]}, "items.supplier": supplier},
                                  {"_id": 0}).sort("created_at", -1).to_list(500)
    return [{"id": o["id"], "number": o["number"], "created_at": o["created_at"], "customer_name": o["customer_name"],
             "customer_email": o["customer_email"], "shipping_address": o.get("shipping_address") or {},
             "state": (o.get("supplier_status") or {}).get(supplier, "pending"),
             "error": (o.get("supplier_errors") or {}).get(supplier, ""), "ref": (o.get("supplier_refs") or {}).get(supplier, ""),
             "items": [i for i in o["items"] if i.get("supplier") == supplier]} for o in orders]


class FulfilMark(BaseModel):
    supplier: str
    order_ids: list[str]
    state: str = "sent"


@admin.post("/fulfilment/mark")
async def fulfilment_mark(m: FulfilMark):
    if m.supplier not in SUPPLIERS or m.state not in ("pending", "sent"):
        raise HTTPException(400, "Invalid request")
    await db.orders.update_many({"id": {"$in": m.order_ids}}, {"$set": {f"supplier_status.{m.supplier}": m.state, "updated_at": now_iso()}})
    return {"ok": True}


@admin.post("/orders/{oid}/refund")
async def refund(oid: str):
    o = await db.orders.find_one({"id": oid}, {"_id": 0})
    if not o:
        raise HTTPException(404, "Order not found")
    await payments.refund_order(o)
    await db.orders.update_one({"id": oid}, {"$set": {"status": "refund_requested", "updated_at": now_iso()}})
    return {"ok": True}


@admin.get("/analytics")
async def analytics(days: int = 14):
    since = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    paid = await db.orders.find({"payment_status": "paid", "status": {"$nin": ["cancelled", "refund_requested"]}}, {"_id": 0}).to_list(5000)
    count = lambda t: db.events.count_documents({"type": t, "at": {"$gte": since}})  # noqa: E731
    views, pviews, carts = await count("page_view"), await count("product_view"), await count("add_to_cart")
    checkouts = await count("checkout_start")
    visitors = len(await db.events.distinct("visitor", {"type": "page_view", "at": {"$gte": since}}))
    revenue = sum(o["total_cents"] for o in paid)
    recent_paid = [o for o in paid if o["created_at"] >= since]
    series = {}
    for i in range(days):
        d = (datetime.now(timezone.utc) - timedelta(days=days - 1 - i)).strftime("%m-%d")
        series[d] = {"day": d, "revenue": 0, "orders": 0}
    for o in recent_paid:
        d = o["created_at"][5:10]
        if d in series:
            series[d]["revenue"] += o["total_cents"] / 100
            series[d]["orders"] += 1
    top: dict = {}
    for o in paid:
        for i in o["items"]:
            t = top.setdefault(i["product_id"], {"name": i["name"], "units": 0, "revenue": 0})
            t["units"] += i["quantity"]
            t["revenue"] += i["quantity"] * i["unit_cents"]
    return {
        "revenue_cents": revenue, "orders": len(paid), "aov_cents": revenue // len(paid) if paid else 0,
        "products": await db.products.count_documents({}), "active_products": await db.products.count_documents({"status": "active"}),
        "subscribers": await db.subscribers.count_documents({}), "visitors": visitors,
        "funnel": [{"stage": "Page views", "value": views}, {"stage": "Product views", "value": pviews},
                   {"stage": "Add to cart", "value": carts}, {"stage": "Checkout", "value": checkouts},
                   {"stage": "Paid", "value": len(recent_paid)}],
        "conversion": round(len(recent_paid) / visitors * 100, 2) if visitors else 0,
        "series": list(series.values()),
        "top_products": sorted(top.values(), key=lambda x: -x["revenue"])[:5],
        "low_stock": await db.products.find({"stock": {"$lte": (await get_settings())["commerce"]["low_stock_threshold"]}},
                                            {"_id": 0, "id": 1, "name": 1, "stock": 1}).to_list(20),
    }


@admin.get("/subscribers")
async def subscribers():
    return await db.subscribers.find({}, {"_id": 0}).sort("at", -1).to_list(5000)


@admin.get("/activity")
async def activity():
    return await db.activity.find({}, {"_id": 0}).sort("at", -1).to_list(50)


class Campaign(BaseModel):
    title: str
    channel: str
    content: str


@admin.get("/campaigns")
async def campaigns():
    return await db.campaigns.find({}, {"_id": 0}).sort("created_at", -1).to_list(200)


@admin.post("/campaigns")
async def save_campaign(c: Campaign):
    doc = {**c.model_dump(), "id": str(uuid.uuid4()), "created_at": now_iso()}
    await db.campaigns.insert_one(doc.copy())
    return doc


@admin.delete("/campaigns/{cid}")
async def delete_campaign(cid: str):
    await db.campaigns.delete_one({"id": cid})
    return {"ok": True}


app.include_router(api)
app.include_router(admin)
app.include_router(ai_agent.router)
app.include_router(ai_tools.router)
app.include_router(chat_files.router)
app.include_router(payments.router)
app.include_router(printful.admin)
app.include_router(mailchimp.admin)
app.include_router(printful.public)
app.include_router(jobs.router)
app.include_router(pod_import.admin)
app.include_router(pod_import.public)
app.include_router(drops.admin)
app.include_router(drops.public)
app.include_router(rewards.router)
app.include_router(lookbooks.admin)
app.include_router(lookbooks.public)

cors_origins = [origin.strip() for origin in os.environ.get("CORS_ORIGINS", "").split(",") if origin.strip()]
app.add_middleware(CORSMiddleware, allow_credentials=True, allow_origins=cors_origins,
                   allow_methods=["*"], allow_headers=["*"])


@app.on_event("startup")
async def startup():
    app.state.index_task = asyncio.create_task(ensure_indexes())


@app.on_event("shutdown")
async def shutdown():
    app.state.index_task.cancel()
    with suppress(asyncio.CancelledError):
        await app.state.index_task
    client.close()
