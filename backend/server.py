import argparse
import asyncio
import io
import logging
import os
import re
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, FastAPI, File, HTTPException, Query, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, StreamingResponse
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, EmailStr, Field
from bson import Binary
from bson.errors import InvalidId
from bson.objectid import ObjectId
from pymongo.errors import PyMongoError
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
import embz_mail
import mailchimp
import payments
import printful
from ai_features import FEATURES
from core import (DEFAULT_SECTION, PRODUCT_CATEGORIES, PRODUCT_SECTIONS, SUPPLIERS, DatabaseNotConfigured,
                  Product, admin_token_queries, check_code, clean_image_list,
                  create_admin_session, db, effective_images, normalize_category, normalize_section,
                  normalize_stock, now_iso, product_taxonomy, publish_errors, rate_limit, require_admin)
from settings_store import admin_view, get_settings, public_view, save_settings
from storage import APP_NAME, MIME_TYPES, get_object, put_object, upload_limit

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger(__name__)
# Provider request URLs and HTTP access paths can contain private tokens.
for noisy_logger in ("httpx", "httpx2", "httpcore", "stripe"):
    logging.getLogger(noisy_logger).setLevel(logging.WARNING)
logging.getLogger("uvicorn.access").disabled = True

INDEXES: dict[str, list[IndexModel]] = {
    "products": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("status", ASCENDING), ("created_at", DESCENDING)], name="status_created"),
                 # One live record per supplier product; archived copies excluded so cleanup/re-import still works.
                 IndexModel([("source.provider", ASCENDING), ("source.external_id", ASCENDING)], name="source_external_unique", unique=True,
                            partialFilterExpression={"status": {"$ne": "archived"}, "source.provider": {"$type": "string", "$gt": ""},
                                                     "source.external_id": {"$type": "string", "$gt": ""}})],
    "orders": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("session_id", ASCENDING)], name="session_id"),
               IndexModel([("checkout_key", ASCENDING)], name="checkout_key", unique=True,
                          partialFilterExpression={"checkout_key": {"$type": "string", "$gt": ""}}),
               IndexModel([("created_at", DESCENDING)], name="created_desc"), IndexModel([("stripe_payment_intent_id", ASCENDING)], name="pi"),
               IndexModel([("track_token", ASCENDING)], name="track_token", unique=True,
                          partialFilterExpression={"track_token": {"$type": "string", "$gt": ""}})],
    "events": [IndexModel([("type", ASCENDING), ("at", DESCENDING)], name="type_at"),
               IndexModel([("visitor", ASCENDING), ("type", ASCENDING), ("at", DESCENDING)], name="visitor_type_at")],
    "admin_sessions": [IndexModel([("token", ASCENDING)], name="token", unique=True),
                       IndexModel([("expires_at_dt", ASCENDING)], name="expires_ttl", expireAfterSeconds=0)],
    # expires_at is a BSON datetime on counters; TTL only fires on datetime
    # values, so legacy string-dated session docs are untouched by the TTL.
    "admin_login_attempts": [IndexModel([("expires_at", ASCENDING)], name="expires_ttl", expireAfterSeconds=0)],
    "rate_limits": [IndexModel([("expires_at", ASCENDING)], name="expires_ttl", expireAfterSeconds=0)],
    "settings": [IndexModel([("key", ASCENDING)], name="key", unique=True)],
    "ai_messages": [IndexModel([("session_id", ASCENDING), ("at", ASCENDING)], name="session_at")],
    "ai_sessions": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
    "files": [IndexModel([("storage_path", ASCENDING)], name="path", unique=True,
                          partialFilterExpression={"storage_path": {"$type": "string", "$gt": ""}})],
    "subscribers": [IndexModel([("email", ASCENDING)], name="email", unique=True),
                    IndexModel([("status", ASCENDING), ("email", ASCENDING)], name="status_email"),
                    IndexModel([("confirm_token_hash", ASCENDING)], name="confirm_token", unique=True,
                               partialFilterExpression={"confirm_token_hash": {"$type": "string", "$gt": ""}}),
                    IndexModel([("unsubscribe_token_hash", ASCENDING)], name="unsubscribe_token", unique=True,
                               partialFilterExpression={"unsubscribe_token_hash": {"$type": "string", "$gt": ""}})],
    "discount_codes": [IndexModel([("code", ASCENDING)], name="code", unique=True), IndexModel([("visitor", ASCENDING)], name="visitor")],
    "scores": [IndexModel([("visitor", ASCENDING)], name="visitor", unique=True), IndexModel([("score", DESCENDING)], name="score_desc")],
    "campaigns": [IndexModel([("created_at", DESCENDING)], name="created_desc"),
                  IndexModel([("id", ASCENDING)], name="id", unique=True,
                             partialFilterExpression={"id": {"$type": "string", "$gt": ""}}),
                  IndexModel([("kind", ASCENDING), ("status", ASCENDING), ("created_at", DESCENDING)], name="kind_status_created")],
    "campaign_deliveries": [IndexModel([("campaign_id", ASCENDING), ("email", ASCENDING)], name="campaign_email", unique=True),
                            IndexModel([("campaign_id", ASCENDING), ("status", ASCENDING)], name="campaign_status")],
    "drops": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("status", ASCENDING), ("launch_at", ASCENDING)], name="status_launch")],
    "lookbooks": [IndexModel([("id", ASCENDING)], name="id", unique=True), IndexModel([("status", ASCENDING), ("published_at", DESCENDING)], name="status_pub")],
    "pod_events": [IndexModel([("event_id", ASCENDING)], name="event_id", unique=True)],
    "cron_runs": [IndexModel([("run_id", ASCENDING)], name="run_id", unique=True)],
    "ai_jobs": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
    "media": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
}


async def ensure_indexes() -> None:
    """An explicit operator action; no DDL during a serverless cold start."""
    for collection, models in INDEXES.items():
        await db[collection].create_indexes(models)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        yield
    finally:
        await jobs.shutdown_jobs()
        db.close()


_PRODUCTION = os.getenv("VERCEL_ENV") == "production"
app = FastAPI(lifespan=lifespan, debug=False,
              docs_url=None if _PRODUCTION else "/docs",
              redoc_url=None if _PRODUCTION else "/redoc",
              openapi_url=None if _PRODUCTION else "/openapi.json")


@app.exception_handler(RequestValidationError)
async def validation_error(_request: Request, _exc: RequestValidationError):
    # Validation errors normally echo submitted values, including passwords.
    return JSONResponse(status_code=422, content={"detail": "Invalid input"})


@app.middleware("http")
async def secure_responses(request: Request, call_next):
    try:
        response = await call_next(request)
    except (DatabaseNotConfigured, PyMongoError) as exc:
        logger.warning("Database request failed (%s)", type(exc).__name__)
        response = JSONResponse(status_code=503, content={"detail": "Service temporarily unavailable"})
    except Exception as exc:
        # Tracebacks and exception strings may carry a provider payload or DSN.
        logger.error("Unhandled request failure (%s)", type(exc).__name__)
        response = JSONResponse(status_code=500, content={"detail": "Unexpected server error"})
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-Frame-Options", "DENY")
    if request.url.path.startswith(("/api/admin", "/api/health", "/api/track", "/api/checkout", "/api/payments")):
        response.headers["Cache-Control"] = "no-store"
    return response


api = APIRouter(prefix="/api")
admin = APIRouter(prefix="/api/admin", dependencies=[Depends(require_admin)])


@api.get("/")
async def root():
    return {"ok": True}


@api.get("/health")
async def health():
    return {"ok": True}


@api.get("/health/ready")
async def readiness():
    try:
        await asyncio.wait_for(db.ping(), timeout=5)
    except TimeoutError:
        raise HTTPException(503, "Service temporarily unavailable") from None
    return {"ok": True}


# ---------- public ----------
PUBLIC_PRODUCT_FIELDS = {
    "_id": 0, "id": 1, "name": 1, "description": 1, "price_cents": 1, "compare_at_cents": 1,
    "images": 1, "custom_images": 1, "sizes": 1, "colors": 1, "tags": 1, "section": 1, "category": 1, "stock": 1, "size_stock": 1,
    "status": 1, "featured": 1, "drop_label": 1, "materials": 1, "fit_notes": 1, "created_at": 1, "updated_at": 1,
}
@api.get("/settings/public")
async def settings_public():
    return public_view(await get_settings())


def public_product(p: dict) -> dict:
    """Public view: custom images first; legacy docs default to Heritage
    with a canonical category so they land in the right shop tab/filter."""
    out = dict(p)
    out["custom_images"] = clean_image_list(p.get("custom_images"))
    out["images"] = effective_images(p)
    out["section"], out["category"] = product_taxonomy(p.get("name") or "", p.get("section"), p.get("category"))
    return out


def product_query(pid: str) -> dict:
    """Match the app-level id, or a legacy Mongo _id for products created
    before the id field existed (admin list strips _id, so the UI would
    otherwise send 'undefined' and every lookup 404s)."""
    clauses = [{"id": pid}]
    try:
        clauses.append({"_id": ObjectId(pid)})
    except (InvalidId, TypeError):
        pass
    return {"$or": clauses} if len(clauses) > 1 else clauses[0]


def with_product_id(doc: dict | None) -> dict | None:
    if doc and not doc.get("id") and doc.get("_id") is not None:
        doc = {**doc, "id": str(doc["_id"])}
    if doc:
        doc.pop("_id", None)
    return doc


async def find_product(pid: str, projection=None) -> dict | None:
    doc = await db.products.find_one(product_query(pid), projection)
    if doc and not doc.get("id"):
        # Backfill the app id once so future lookups are direct.
        await db.products.update_one({"_id": doc["_id"]}, {"$set": {"id": str(doc["_id"])}})
    return with_product_id(doc)


@api.get("/products/taxonomy")
async def taxonomy_view():
    """Shop tabs/filters in display order, Heritage first."""
    return {"sections": list(PRODUCT_SECTIONS), "categories": list(PRODUCT_CATEGORIES),
            "default_section": DEFAULT_SECTION}


@api.get("/products")
async def list_products(category: str | None = Query(None, max_length=80),
                        section: str | None = Query(None, max_length=80),
                        q: str | None = Query(None, max_length=120)):
    f: dict = {"status": "active"}
    if q:
        f["name"] = {"$regex": re.escape(q), "$options": "i"}
    rows = await db.products.find(f, {**PUBLIC_PRODUCT_FIELDS, "_id": 1}).sort([("featured", -1), ("created_at", -1)]).to_list(500)
    out = [public_product(with_product_id(r)) for r in rows]
    # Filter on normalised taxonomy: legacy docs (no section, category
    # "apparel"/"Blankets") match Heritage / their real category.
    if section:
        want = normalize_section(section)
        out = [r for r in out if r["section"] == want]
    if category:
        want = normalize_category(category)
        out = [r for r in out if r["category"] == want]
    return out


@api.get("/products/{pid}")
async def get_product(pid: str):
    p = await db.products.find_one({**product_query(pid), "status": "active"}, {**PUBLIC_PRODUCT_FIELDS, "_id": 1})
    if not p:
        raise HTTPException(404, "Product not found")
    return public_product(with_product_id(p))


@api.get("/media/{path:path}")
async def media(path: str):
    # Mongo-stored fallback media: custom_images hold "<id>.<ext>".
    media_id = path.rsplit("/", 1)[-1].rsplit(".", 1)[0]
    if "/" not in path.strip("/"):
        rec = await db.media.find_one({"id": media_id})
        if rec and rec.get("content_type") in set(MIME_TYPES.values()):
            data = bytes(rec.get("data") or b"")
            if data:
                return Response(content=data, media_type=rec["content_type"],
                                headers={"Cache-Control": "public, max-age=31536000, immutable",
                                         "Content-Length": str(len(data))})
    rec = await db.files.find_one({"storage_path": path, "is_deleted": False,
                                   "content_type": {"$in": list(set(MIME_TYPES.values()))}})
    if not rec:
        raise HTTPException(404, "File not found")
    try:
        data, _ = await run_in_threadpool(get_object, path)
    except Exception as exc:
        logger.warning("Media retrieval failed (%s)", type(exc).__name__)
        raise HTTPException(502, "Could not retrieve media") from None
    headers = {"Cache-Control": "public, max-age=3600"}
    if os.getenv("VERCEL") == "1" and len(data) > upload_limit():
        # Stream large legacy assets instead of exceeding the buffered response cap.
        chunks = (data[offset : offset + 65536] for offset in range(0, len(data), 65536))
        return StreamingResponse(chunks, media_type=rec["content_type"], headers=headers)
    return Response(content=data, media_type=rec["content_type"], headers=headers)


class TrackEvent(BaseModel):
    type: str = Field(max_length=32)
    product_id: str | None = Field(None, max_length=64)
    path: str | None = Field(None, max_length=400)
    visitor: str | None = Field(None, max_length=64)


@api.post("/track")
async def track(e: TrackEvent, request: Request):
    await rate_limit("track", request.client.host if request.client else "unknown", 120)
    if e.type not in ("page_view", "product_view", "add_to_cart"):
        raise HTTPException(400, "Unknown event")
    await db.events.insert_one({**e.model_dump(), "at": now_iso()})
    return {"ok": True}


class LoginReq(BaseModel):
    code: str = Field(min_length=1, max_length=512)


@api.post("/admin/login")
async def admin_login(req: LoginReq, request: Request):
    await check_code(req.code, request.client.host if request.client else "unknown")
    return {"token": await create_admin_session()}


# ---------- admin ----------
@admin.get("/me")
async def me():
    return {"ok": True}


@admin.post("/logout")
async def logout(request: Request):
    await db.admin_sessions.update_many(admin_token_queries(request.headers["x-admin-token"]),
                                        {"$set": {"expires_at": now_iso()}})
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
    rows = await db.products.find({"status": {"$ne": "archived"}}).sort("created_at", -1).to_list(1000)
    out = []
    for r in rows:
        r = with_product_id(r)
        r["section"], r["category"] = product_taxonomy(r.get("name") or "", r.get("section"), r.get("category"))
        out.append(r)
    return out


@admin.post("/products/assign-heritage")
async def assign_all_to_heritage():
    """Bulk-assign every existing (non-archived) product to Heritage and
    canonicalise its category. Idempotent; safe to run repeatedly."""
    rows = await db.products.find({"status": {"$ne": "archived"}},
                                  {"_id": 1, "name": 1, "section": 1, "category": 1}).to_list(2000)
    updated = 0
    for row in rows:
        _, category = product_taxonomy(row.get("name") or "", row.get("section"), row.get("category"))
        if row.get("section") != DEFAULT_SECTION or row.get("category") != category:
            await db.products.update_one({"_id": row["_id"]},
                                         {"$set": {"section": DEFAULT_SECTION, "category": category,
                                                   "updated_at": now_iso()}})
            updated += 1
    return {"ok": True, "section": DEFAULT_SECTION, "matched": len(rows), "updated": updated}


class ProductCreate(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    section: str = Field(default=DEFAULT_SECTION, max_length=80)
    category: str = Field(default="Accessories", max_length=80)
    price_cents: int | None = Field(default=None, ge=50)
    price: float | None = Field(default=None, gt=0)  # dollars, alternative to price_cents
    compare_at_cents: int | None = None
    description: str = Field(default="", max_length=5000)
    sizes: list[str] = Field(default_factory=list, max_length=30)
    no_size: bool = False
    colors: list[dict] = Field(default_factory=list, max_length=20)
    tags: list[str] = Field(default_factory=list, max_length=30)
    stock: int = Field(default=0, ge=0)
    size_stock: dict[str, int] = Field(default_factory=dict)
    status: str = "draft"
    featured: bool = False
    drop_label: str = Field(default="", max_length=60)
    materials: str = Field(default="", max_length=500)
    fit_notes: str = Field(default="", max_length=500)
    custom_images: list[str] = Field(default_factory=list, max_length=20)
    images: list[str] = Field(default_factory=list, max_length=20)


@admin.post("/products", status_code=201)
async def create_product(body: ProductCreate):
    """Manual product (cups, blankets, anything printable) — no print store needed."""
    if body.status not in ("draft", "active"):
        raise HTTPException(400, "Status must be draft or active")
    price_cents = body.price_cents if body.price_cents is not None else (
        round(body.price * 100) if body.price is not None else None)
    if not price_cents or price_cents < 50:
        raise HTTPException(400, "A price of at least 0.50 is required")
    sizes = [s.strip() for s in body.sizes if isinstance(s, str) and s.strip()]
    product = Product(name=body.name.strip(), section=body.section, category=body.category,
                      price_cents=price_cents, compare_at_cents=body.compare_at_cents,
                      description=body.description, sizes=sizes, no_size=body.no_size,
                      colors=[c for c in body.colors if isinstance(c, dict) and c.get("name")],
                      tags=body.tags, stock=body.stock, size_stock=body.size_stock,
                      status=body.status, featured=body.featured, drop_label=body.drop_label,
                      materials=body.materials, fit_notes=body.fit_notes,
                      custom_images=clean_image_list(body.custom_images),
                      images=clean_image_list(body.images), supplier="", created_by="admin")
    doc = normalize_stock(product).to_mongo() | {"source": {"provider": "manual"}}
    if body.status == "active":
        errors = publish_errors(doc)
        if errors:
            raise HTTPException(400, "Cannot publish yet: " + "; ".join(errors))
    await db.products.insert_one(doc)
    return with_product_id(doc)


@admin.put("/products/{pid}")
async def update_product(pid: str, p: Product):
    data = normalize_stock(p).to_mongo()
    for k in ("id", "created_at", "created_by", "brand_check", "images", "supplier"):
        data.pop(k)
    data["updated_at"] = now_iso()
    old = await find_product(pid)
    if not old:
        raise HTTPException(404, "Product not found")
    if p.status == "active":
        errors = publish_errors({**old, **data})
        if errors:
            raise HTTPException(400, "Cannot publish yet: " + "; ".join(errors))
    if old.get("needs_price"):
        if p.price_cents == old["price_cents"] and p.status == "active":
            raise HTTPException(400, "The print store gave no price for this product — set your retail price before publishing")
        data["needs_price"] = p.price_cents == old["price_cents"]
    res = await db.products.update_one(product_query(pid), {"$set": data})
    if not res.matched_count:
        raise HTTPException(404, "Product not found")
    return await find_product(pid)


@admin.delete("/products/{pid}")
async def delete_product(pid: str):
    await db.products.update_one(product_query(pid), {"$set": {"status": "archived", "updated_at": now_iso()}})
    return {"ok": True}


def verify_image(data: bytes, ext: str) -> None:
    expected = {"jpg": "JPEG", "jpeg": "JPEG", "png": "PNG", "gif": "GIF", "webp": "WEBP"}.get(ext)
    try:
        with Image.open(io.BytesIO(data)) as image:
            if image.format != expected or image.width * image.height > 24_000_000:
                raise ValueError("Invalid image format or dimensions")
            image.verify()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError, SyntaxError):
        raise HTTPException(400, "Invalid image data or dimensions") from None


async def store_uploaded_image(file: UploadFile) -> str:
    """Validate and store one product image; returns its media path.

    External object storage is used when configured; when it is missing
    (no EMERGENT_STORAGE_KEY in production) or fails, the image is stored
    in MongoDB and served from GET /api/media/{id}.<ext> instead of 502ing.
    """
    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in (file.filename or "") else ""
    if ext not in MIME_TYPES:
        raise HTTPException(400, "Only JPG, PNG, GIF or WEBP images")
    limit = upload_limit()
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(413, f"File is too large (max {limit // (1024 * 1024)} MB)")
    if not data:
        raise HTTPException(400, "Empty file")
    await run_in_threadpool(verify_image, data, ext)
    if os.getenv("EMERGENT_STORAGE_KEY"):
        path = f"{APP_NAME}/products/{uuid.uuid4()}.{ext}"
        try:
            result = await run_in_threadpool(put_object, path, data, MIME_TYPES[ext])
            await db.files.insert_one({"id": str(uuid.uuid4()), "storage_path": result["path"], "content_type": MIME_TYPES[ext],
                                       "original_filename": (file.filename or "")[:255], "source": "upload", "is_deleted": False, "created_at": now_iso()})
            return result["path"]
        except Exception as exc:
            logger.warning("External image storage failed (%s); falling back to MongoDB media", type(exc).__name__)
    media_id = str(uuid.uuid4())
    try:
        await db.media.insert_one({"id": media_id, "content_type": MIME_TYPES[ext], "data": Binary(data),
                                   "size": len(data), "original_filename": (file.filename or "")[:255],
                                   "source": "upload", "created_at": now_iso()})
    except Exception as exc:
        logger.warning("MongoDB media storage failed (%s)", type(exc).__name__)
        raise HTTPException(502, "Could not store the image") from None
    return f"{media_id}.{ext}"


@admin.post("/upload")
async def upload(file: UploadFile = File(...)):
    return {"path": await store_uploaded_image(file)}


class CustomImagesUpdate(BaseModel):
    custom_images: list[str] = Field(default_factory=list, max_length=20)


@admin.put("/products/{pid}/custom-images")
async def set_custom_images(pid: str, body: CustomImagesUpdate):
    """Reorder/remove custom images (full replacement list, order preserved)."""
    cleaned = clean_image_list(body.custom_images)
    res = await db.products.update_one(product_query(pid), {"$set": {"custom_images": cleaned, "updated_at": now_iso()}})
    if not res.matched_count:
        raise HTTPException(404, "Product not found")
    return await find_product(pid)


@admin.post("/products/{pid}/custom-images")
async def upload_custom_image(pid: str, file: UploadFile = File(...)):
    """Upload one custom image and append it to the product's overrides."""
    product = await find_product(pid)
    if not product:
        raise HTTPException(404, "Product not found")
    current = clean_image_list(product.get("custom_images"))
    if len(current) >= 20:
        raise HTTPException(400, "Custom image limit reached (20)")
    path = await store_uploaded_image(file)
    if path not in current:
        current.append(path)
    await db.products.update_one(product_query(pid), {"$set": {"custom_images": current, "updated_at": now_iso()}})
    return {"path": path, "custom_images": current}


@admin.get("/orders")
async def orders(status: str | None = None):
    f = {"payment_status": "paid"} if status == "paid" else ({"status": status} if status else {})
    return await db.orders.find(f, {"_id": 0}).sort("created_at", -1).to_list(1000)


class OrderUpdate(BaseModel):
    status: str | None = None
    tracking_number: str | None = Field(None, max_length=150)
    notes: str | None = Field(None, max_length=5000)


@admin.patch("/orders/{oid}")
async def update_order(oid: str, u: OrderUpdate):
    changes = {k: v for k, v in u.model_dump().items() if v is not None}
    if changes.get("status") and changes["status"] not in ("paid", "processing", "fulfilled", "shipped", "delivered", "cancelled"):
        raise HTTPException(400, "Invalid status")
    changes["updated_at"] = now_iso()
    result = await db.orders.update_one({"id": oid}, {"$set": changes})
    if not result.matched_count:
        raise HTTPException(404, "Order not found")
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
    if not o:
        raise HTTPException(404, "Order not found")
    if not o.get(f"email_{kind}_sent"):
        raise HTTPException(502, "Email not sent. Check mail configuration and order details.")
    return {"ok": True}


# ---------- game leaderboard ----------
class ScoreIn(BaseModel):
    visitor: str
    name: str
    score: int


@api.post("/game/score")
async def submit_score(s: ScoreIn, request: Request):
    await rate_limit("score", request.client.host if request.client else "unknown", 20)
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
    if not 16 <= len(token) <= 128:
        raise HTTPException(404, "Order not found")
    o = await db.orders.find_one({"track_token": token, "payment_status": {"$ne": "pending"}}, {"_id": 0})
    if not o:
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
    order_ids: list[str] = Field(min_length=1, max_length=500)
    state: str = "sent"


@admin.post("/fulfilment/mark")
async def fulfilment_mark(m: FulfilMark):
    if m.supplier not in SUPPLIERS or m.state not in ("pending", "sent"):
        raise HTTPException(400, "Invalid request")
    await db.orders.update_many(
        {"id": {"$in": m.order_ids}, "payment_status": "paid", "items.supplier": m.supplier,
         "status": {"$nin": ["cancelled", "refund_requested"]}},
        {"$set": {f"supplier_status.{m.supplier}": m.state, "updated_at": now_iso()}},
    )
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
async def analytics(days: int = Query(14, ge=1, le=365)):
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
        "products": await db.products.count_documents({"status": {"$ne": "archived"}}), "active_products": await db.products.count_documents({"status": "active"}),
        "subscribers": await db.subscribers.count_documents({"status": "confirmed"}), "visitors": visitors,
        "funnel": [{"stage": "Page views", "value": views}, {"stage": "Product views", "value": pviews},
                   {"stage": "Add to cart", "value": carts}, {"stage": "Checkout", "value": checkouts},
                   {"stage": "Paid", "value": len(recent_paid)}],
        "conversion": round(len(recent_paid) / visitors * 100, 2) if visitors else 0,
        "series": list(series.values()),
        "top_products": sorted(top.values(), key=lambda x: -x["revenue"])[:5],
        "low_stock": await db.products.find({"status": {"$ne": "archived"}, "stock": {"$lte": (await get_settings())["commerce"]["low_stock_threshold"]}},
                                            {"_id": 0, "id": 1, "name": 1, "stock": 1}).to_list(20),
    }


@admin.get("/subscribers")
async def subscribers():
    docs = await db.subscribers.find({}, {"_id": 0, "confirm_token_hash": 0,
                                          "unsubscribe_token_hash": 0}).sort("at", -1).to_list(5000)
    for doc in docs:
        doc["status"] = embz_mail._status_of(doc)
    return docs


@admin.get("/activity")
async def activity():
    return await db.activity.find({}, {"_id": 0}).sort("at", -1).to_list(50)


app.include_router(api)
app.include_router(admin)
app.include_router(ai_agent.router)
app.include_router(ai_tools.router)
app.include_router(chat_files.router)
app.include_router(payments.router)
app.include_router(printful.admin)
app.include_router(mailchimp.admin)
app.include_router(embz_mail.public)
app.include_router(embz_mail.admin)
app.include_router(printful.public)
app.include_router(jobs.router)
app.include_router(pod_import.admin)
app.include_router(pod_import.public)
app.include_router(drops.admin)
app.include_router(drops.public)
app.include_router(rewards.router)
app.include_router(lookbooks.admin)
app.include_router(lookbooks.public)

cors_origins = [
    origin.rstrip("/")
    for raw in os.getenv("CORS_ORIGINS", "").split(",")
    if (origin := raw.strip()).startswith(("http://", "https://"))
]
app.add_middleware(
    CORSMiddleware, allow_credentials=False, allow_origins=cors_origins,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"], allow_headers=["Content-Type", "X-Admin-Token"],
)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--ensure-indexes", action="store_true", required=True)
    parser.parse_args()
    try:
        asyncio.run(ensure_indexes())
    except Exception as exc:
        logger.error("Index setup failed (%s). Check database configuration and inspect indexes.", type(exc).__name__)
        raise SystemExit(1) from None
    finally:
        db.close()
