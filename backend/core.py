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

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

client = AsyncIOMotorClient(os.environ["MONGO_URL"])
db = client[os.environ["DB_NAME"]]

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


# Admin access: code lives in env, sessions in Mongo
_failed: dict[str, list[datetime]] = {}


def check_code(code: str, ip: str) -> None:
    recent = [t for t in _failed.get(ip, []) if t > now() - timedelta(minutes=10)]
    if len(recent) >= 8:
        raise HTTPException(429, "Too many attempts. Wait 10 minutes.")
    if not hmac.compare_digest(code.encode(), os.environ["ADMIN_ACCESS_CODE"].encode()):
        _failed[ip] = recent + [now()]
        raise HTTPException(401, "Access denied")
    _failed.pop(ip, None)


async def create_admin_session() -> str:
    token = secrets.token_urlsafe(32)
    await db.admin_sessions.insert_one({"token": token, "expires_at": (now() + timedelta(days=7)).isoformat()})
    return token


async def require_admin(x_admin_token: str = Header(None)) -> bool:
    if not x_admin_token:
        raise HTTPException(401, "Admin access required")
    s = await db.admin_sessions.find_one({"token": x_admin_token})
    if not s or s["expires_at"] < now_iso():
        raise HTTPException(401, "Session expired")
    return True
