import hashlib
import hmac
import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Any

from dotenv import load_dotenv
from fastapi import Header, HTTPException
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

class DatabaseNotConfigured(RuntimeError):
    pass


class LazyDatabase:
    """Create one pooled MongoDB client per running app worker, on first use."""

    def __init__(self):
        self._client = None
        self._database = None

    def _get(self):
        if self._database is None:
            # Vercel Atlas creates a managed, non-exportable secret with this prefix.
            uri = next((value for key in ("MONGO_URL", "MONGO_MONGODB_URI")
                        if (value := os.getenv(key, "").strip())), "")
            name = os.getenv("DB_NAME", "").strip()
            if not uri or not name:
                raise DatabaseNotConfigured("MongoDB is not configured")
            self._client = AsyncIOMotorClient(
                uri, serverSelectionTimeoutMS=4000, connectTimeoutMS=4000, waitQueueTimeoutMS=4000,
                maxPoolSize=12, minPoolSize=0, connect=False,
                timeoutMS=8000,
            )
            self._database = self._client[name]
        return self._database

    def __getitem__(self, collection):
        return self._get()[collection]

    def __getattr__(self, collection):
        if collection.startswith("_"):
            raise AttributeError(collection)
        return self[collection]

    async def ping(self):
        return await self._get().command("ping")

    def close(self):
        if self._client is not None:
            self._client.close()
        self._client = self._database = None


db = LazyDatabase()

PyObjectId = Annotated[str, BeforeValidator(lambda v: str(v))]


def now() -> datetime:
    return datetime.now(timezone.utc)


def now_iso() -> str:
    return now().isoformat()


class BaseDocument(BaseModel):
    model_config = ConfigDict(extra="ignore", populate_by_name=True)

    @classmethod
    def from_mongo(cls, doc: dict | None):
        if not doc:
            return None
        doc = dict(doc)
        doc.pop("_id", None)
        return cls(**doc)

    def to_mongo(self) -> dict:
        return self.model_dump()


class Color(BaseModel):
    name: str
    hex: str = "#111111"


class Product(BaseDocument):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    description: str = ""
    price_cents: int = Field(ge=50)
    compare_at_cents: int | None = None
    images: list[str] = []
    sizes: list[str] = []
    colors: list[Color] = []
    tags: list[str] = []
    category: str = "apparel"
    stock: int = 0
    size_stock: dict[str, int] = {}
    supplier: str = ""
    variant_map: dict[str, str] = {}
    print_files: dict[str, str] = {}
    brand_check: dict = {}
    status: str = "draft"
    featured: bool = False
    drop_label: str = ""
    materials: str = ""
    fit_notes: str = ""
    created_by: str = "admin"
    created_at: str = Field(default_factory=now_iso)
    updated_at: str = Field(default_factory=now_iso)


def split_stock(total: int, sizes: list[str]) -> dict[str, int]:
    if not sizes:
        return {}
    base, extra = divmod(max(0, total), len(sizes))
    return {s: base + (1 if i < extra else 0) for i, s in enumerate(sizes)}


def normalize_stock(p: "Product") -> "Product":
    if p.sizes and not p.size_stock and p.stock > 0:
        p.size_stock = split_stock(p.stock, p.sizes)
    if p.size_stock:
        p.size_stock = {k: max(0, int(v)) for k, v in p.size_stock.items() if k in p.sizes}
        if p.size_stock:
            p.stock = sum(p.size_stock.values())
    return p


SUPPLIERS = ("printful", "printdoors", "yoycol", "merchize", "manual")


def variant_key(size: str, color: str) -> str:
    return f"{size or ''}|{color or ''}"


def lookup_variant(m: dict, size: str, color: str) -> str:
    return str(m.get(variant_key(size, color)) or "")


class OrderItem(BaseModel):
    product_id: str
    name: str
    size: str = ""
    color: str = ""
    quantity: int
    unit_cents: int
    image: str = ""
    supplier: str = ""
    supplier_sku: str = ""


class Order(BaseDocument):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    number: str = Field(default_factory=lambda: "ORD-" + secrets.token_hex(3).upper())
    session_id: str = ""
    checkout_key: str = ""
    checkout_fingerprint: str = ""
    checkout_url: str = ""
    items: list[OrderItem]
    subtotal_cents: int
    shipping_cents: int
    total_cents: int
    currency: str
    status: str = "pending_payment"
    payment_status: str = "pending"
    customer_email: str = ""
    customer_name: str = ""
    shipping_address: dict[str, Any] = {}
    tracking_number: str = ""
    track_token: str = Field(default_factory=lambda: secrets.token_urlsafe(16))
    track_url: str = ""
    supplier_status: dict[str, str] = {}
    discount_code: str = ""
    discount_codes: list[str] = []
    discount_cents: int = 0
    printful_status: str = ""
    printful_error: str = ""
    notes: str = ""
    created_at: str = Field(default_factory=now_iso)
    updated_at: str = Field(default_factory=now_iso)


# Use one atomic MongoDB counter per client in each fixed 10-minute window.
# Never use caller-provided forwarding headers as the counter key.
async def check_code(code: str, ip: str) -> None:
    expected = os.getenv("ADMIN_ACCESS_CODE")
    if not expected:
        raise HTTPException(503, "Admin access is not configured")
    bucket = int(now().timestamp()) // 600
    client_id = hashlib.sha256(ip.encode()).hexdigest()
    query = {"_id": client_id}
    update = [{"$set": {
        "attempts": {"$cond": [{"$eq": ["$bucket", bucket]},
                                {"$min": [9, {"$add": ["$attempts", 1]}]}, 1]},
        "bucket": bucket,
    }}]
    try:
        count = await db.admin_login_attempts.find_one_and_update(
            query, update, upsert=True, return_document=ReturnDocument.AFTER
        )
    except DuplicateKeyError:
        # Two first attempts can race to create the same counter.
        count = await db.admin_login_attempts.find_one_and_update(
            query, update, return_document=ReturnDocument.AFTER
        )
    if not count or count["attempts"] > 8:
        raise HTTPException(429, "Too many attempts. Try again in a few minutes.")
    if not hmac.compare_digest(code.encode(), expected.encode()):
        raise HTTPException(401, "Access denied")


def admin_token_queries(token: str) -> dict:
    # Keep unexpired legacy sessions usable during the seven-day transition.
    digest = "sha256:" + hashlib.sha256(token.encode()).hexdigest()
    return {"token": {"$in": [digest, token]}}


async def create_admin_session() -> str:
    token = secrets.token_urlsafe(32)
    digest, _ = admin_token_queries(token)["token"]["$in"]
    await db.admin_sessions.insert_one(
        {"token": digest, "expires_at": (now() + timedelta(days=7)).isoformat()}
    )
    return token


async def require_admin(x_admin_token: Annotated[str | None, Header()] = None) -> bool:
    if not x_admin_token or not 32 <= len(x_admin_token) <= 128 or x_admin_token.startswith("sha256:"):
        raise HTTPException(401, "Admin access required")
    s = await db.admin_sessions.find_one(admin_token_queries(x_admin_token))
    if not s or not isinstance(s.get("expires_at"), str) or s["expires_at"] <= now_iso():
        raise HTTPException(401, "Session expired")
    return True
