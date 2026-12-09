import hashlib
import re
import hmac
import os
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Any, Literal

from dotenv import load_dotenv
from fastapi import Header, HTTPException
from motor.motor_asyncio import AsyncIOMotorClient
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, field_validator, model_validator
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


MAX_CUSTOM_IMAGES = 20


def clean_image_list(value) -> list[str]:
    """Trim, drop blanks/non-strings, dedupe preserving order, cap length."""
    if not isinstance(value, list):
        return []
    out = []
    for item in value:
        if isinstance(item, str) and item.strip() and item.strip() not in out:
            out.append(item.strip())
    return out[:MAX_CUSTOM_IMAGES]


def effective_images(product: dict) -> list[str]:
    """Custom operator images first, then supplier images, deduped."""
    out = []
    for item in clean_image_list(product.get("custom_images")) + clean_image_list(product.get("images")):
        if item not in out:
            out.append(item)
    return out


# ---------- product taxonomy ----------
# Sections are the top-level shop tabs (Heritage first, the owner's current
# range); categories are the product-type filters inside a section.
PRODUCT_SECTIONS = ("Heritage", "Collections")
DEFAULT_SECTION = "Heritage"
PRODUCT_CATEGORIES = ("Hoodies", "Singlets", "Tees", "Drinkware", "Bags",
                      "Home & Living", "Footwear", "Headwear", "Accessories")
# Full taxonomy in display order: Heritage, categories..., Collections.
PRODUCT_TAXONOMY = (PRODUCT_SECTIONS[0], *PRODUCT_CATEGORIES, PRODUCT_SECTIONS[1])

_CATEGORY_ALIASES = {
    "hoodie": "Hoodies", "hoodies": "Hoodies", "sweatshirt": "Hoodies", "sweatshirts": "Hoodies",
    "singlet": "Singlets", "singlets": "Singlets", "tank": "Singlets", "tank top": "Singlets",
    "tank tops": "Singlets", "vest": "Singlets",
    "tee": "Tees", "tees": "Tees", "t-shirt": "Tees", "t-shirts": "Tees", "tshirt": "Tees",
    "shirt": "Tees", "shirts": "Tees", "top": "Tees", "tops": "Tees",
    "drinkware": "Drinkware", "mug": "Drinkware", "mugs": "Drinkware", "cup": "Drinkware",
    "cups": "Drinkware", "bottle": "Drinkware", "bottles": "Drinkware", "tumbler": "Drinkware",
    "bag": "Bags", "bags": "Bags", "tote": "Bags", "tote bag": "Bags", "backpack": "Bags",
    "duffel": "Bags", "duffel bag": "Bags",
    "home & living": "Home & Living", "home and living": "Home & Living", "home": "Home & Living",
    "blanket": "Home & Living", "blankets": "Home & Living", "throw": "Home & Living",
    "pillow": "Home & Living", "cushion": "Home & Living", "poster": "Home & Living",
    "canvas": "Home & Living", "wall art": "Home & Living", "towel": "Home & Living",
    "footwear": "Footwear", "shoe": "Footwear", "shoes": "Footwear", "sneakers": "Footwear",
    "canvas shoes": "Footwear", "socks": "Footwear",
    "headwear": "Headwear", "cap": "Headwear", "caps": "Headwear", "hat": "Headwear",
    "hats": "Headwear", "beanie": "Headwear", "beanies": "Headwear",
    "accessories": "Accessories", "accessory": "Accessories", "apparel": "Accessories",
    "clothing": "Accessories", "other": "Accessories",
}
# Name keywords used when a stored category is missing/unknown (legacy docs).
_CATEGORY_NAME_RULES = (
    ("Singlets", ("singlet", "tank top", "tank")),
    ("Hoodies", ("hoodie", "hooded", "sweatshirt", "crewneck", "pullover")),
    ("Drinkware", ("mug", "water bottle", "bottle", "tumbler", "cup")),
    ("Bags", ("tote bag", "tote", "backpack", "duffel", "bag")),
    ("Home & Living", ("blanket", "throw", "quilt", "duvet", "pillow", "cushion", "poster", "canvas print", "towel")),
    ("Footwear", ("canvas shoes", "shoes", "sneakers", "socks")),
    ("Headwear", ("cap", "hat", "beanie", "snapback")),
    ("Tees", ("t-shirt", "tshirt", "tee", "shirt")),
)


def normalize_section(value) -> str:
    """Canonical section; anything missing/unknown is Heritage (current range)."""
    if isinstance(value, str):
        for section in PRODUCT_SECTIONS:
            if value.strip().lower() == section.lower():
                return section
    return DEFAULT_SECTION


def normalize_category(value, name: str = "") -> str:
    """Canonical category from a stored value, falling back to the name."""
    if isinstance(value, str) and value.strip().lower() in _CATEGORY_ALIASES:
        return _CATEGORY_ALIASES[value.strip().lower()]
    low = (name or "").lower()
    for category, words in _CATEGORY_NAME_RULES:
        if any(re.search(rf"\b{re.escape(w)}\b", low) for w in words):
            return category
    return "Accessories"


def product_taxonomy(name: str = "", section=None, category=None) -> tuple[str, str]:
    """(section, category) for any stored/legacy product.

    A specific category implied by the name (Mug, Singlet, Blanket...) wins
    over generic buckets (apparel/Accessories/blank) so products are properly
    categorised, never dumped in Accessories. An explicit specific category
    chosen by the operator is always kept."""
    raw = str(category or "").strip().lower()
    canonical = _CATEGORY_ALIASES.get(raw)
    if canonical and canonical != "Accessories":
        return normalize_section(section), canonical
    return normalize_section(section), normalize_category("", name)


def category_aliases(category: str) -> list[str]:
    """Stored values that should match a canonical category filter."""
    canonical = normalize_category(category)
    return sorted({canonical, *(a for a, c in _CATEGORY_ALIASES.items() if c == canonical)})



class Product(BaseDocument):
    id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    description: str = ""
    price_cents: int = Field(ge=50)
    compare_at_cents: int | None = None
    images: list[str] = []
    custom_images: list[str] = []
    sizes: list[str] = []
    no_size: bool = False
    colors: list[Color] = []
    tags: list[str] = []
    section: str = DEFAULT_SECTION
    category: str = "Accessories"
    stock: int = Field(default=0, ge=0)
    size_stock: dict[str, int] = {}
    supplier: str = ""
    variant_map: dict[str, str] = {}
    print_files: dict[str, str] = {}
    brand_check: dict = {}
    status: Literal["draft", "active", "archived"] = "draft"
    featured: bool = False
    drop_label: str = ""
    materials: str = ""
    fit_notes: str = ""
    created_by: str = "admin"
    created_at: str = Field(default_factory=now_iso)
    updated_at: str = Field(default_factory=now_iso)

    @field_validator("section", mode="before")
    @classmethod
    def clean_section(cls, value):
        return normalize_section(value)

    @field_validator("category", mode="before")
    @classmethod
    def clean_category(cls, value):
        return normalize_category(value)

    @field_validator("custom_images", mode="before")
    @classmethod
    def clean_custom_images(cls, value):
        return clean_image_list(value)

    @model_validator(mode="before")
    @classmethod
    def taxonomy_from_name(cls, data):
        # Legacy/unknown category (e.g. "apparel") falls back to the name,
        # so "... Singlet" becomes Singlets; explicit categories are kept.
        if isinstance(data, dict):
            _, category = product_taxonomy(str(data.get("name") or ""), data.get("section"), data.get("category"))
            data = {**data, "category": category}
        return data

    @model_validator(mode="after")
    def compare_at_not_below_price(self):
        if self.compare_at_cents is not None and self.compare_at_cents < self.price_cents:
            raise ValueError("Compare-at price must not be below the price")
        return self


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

def publish_errors(p: dict) -> list[str]:
    """Completeness gate for making a product live. Empty list = publishable."""
    errors = []
    if not str(p.get("name") or "").strip():
        errors.append("name is required")
    price = p.get("price_cents")
    if not isinstance(price, int) or isinstance(price, bool) or price < 50:
        errors.append("price must be at least 50 cents")
    compare = p.get("compare_at_cents")
    if compare is not None and (not isinstance(compare, int) or isinstance(compare, bool)
                                 or (isinstance(price, int) and compare < price)):
        errors.append("compare-at price must be blank or at least the price")
    if not effective_images(p):
        errors.append("at least one image is required")
    if not str(p.get("description") or "").strip():
        errors.append("description is required")
    sizes = [x for x in (p.get("sizes") or []) if isinstance(x, str) and x.strip()]
    if not sizes and not p.get("no_size"):
        errors.append("sizes are required (or mark the product as no-size)")
    if p.get("supplier"):
        colors = [c.get("name") if isinstance(c, dict) else getattr(c, "name", "") for c in (p.get("colors") or [])]
        colors = [c for c in colors if c] or [""]
        variant_map = p.get("variant_map") or {}
        missing = [f"{size or 'no size'}/{color or 'no colour'}"
                   for size in (sizes or [""]) for color in colors
                   if not lookup_variant(variant_map, size, color)]
        if missing:
            errors.append("supplier variant mapping is incomplete: " + ", ".join(missing[:8]))
    return errors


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


async def _bump_counter(collection, key: str, bucket: int, cap: int, window_seconds: int) -> int:
    """Atomically increment a fixed-window counter; returns the new count."""
    update = [{"$set": {
        "attempts": {"$cond": [{"$eq": ["$bucket", bucket]},
                                {"$min": [cap, {"$add": ["$attempts", 1]}]}, 1]},
        "bucket": bucket,
        "expires_at": now() + timedelta(seconds=window_seconds),
    }}]
    try:
        count = await collection.find_one_and_update(
            {"_id": key}, update, upsert=True, return_document=ReturnDocument.AFTER)
    except DuplicateKeyError:
        count = await collection.find_one_and_update(
            {"_id": key}, update, return_document=ReturnDocument.AFTER)
    return int(count["attempts"]) if count else cap


async def rate_limit(scope: str, ip: str, limit: int, window_seconds: int = 600, database=None) -> None:
    """Conservative fixed-window limit per client IP for public writes.
    Never use caller-provided forwarding headers as the counter key."""
    bucket = int(now().timestamp()) // window_seconds
    key = hashlib.sha256(f"{scope}:{ip}".encode()).hexdigest()
    attempts = await _bump_counter((database or db).rate_limits, key, bucket, limit + 1, window_seconds)
    if attempts > limit:
        raise HTTPException(429, "Too many requests. Try again in a few minutes.")


# Use one atomic MongoDB counter per client in each fixed 10-minute window.
# Never use caller-provided forwarding headers as the counter key.
async def check_code(code: str, ip: str) -> None:
    expected = os.getenv("ADMIN_ACCESS_CODE")
    if not expected:
        raise HTTPException(503, "Admin access is not configured")
    bucket = int(now().timestamp()) // 600
    client_id = hashlib.sha256(ip.encode()).hexdigest()
    attempts = await _bump_counter(db.admin_login_attempts, client_id, bucket, 9, 600)
    if attempts > 8:
        raise HTTPException(429, "Too many attempts. Try again in a few minutes.")
    if not hmac.compare_digest(code.encode(), expected.encode()):
        # Global failure backoff: distributed guessing trips a shared ceiling
        # even when each source stays under its own limit.
        failures = await _bump_counter(db.admin_login_attempts, "global", bucket, 201, 600)
        if failures > 200:
            raise HTTPException(429, "Too many attempts. Try again in a few minutes.")
        raise HTTPException(401, "Access denied")
    # Success clears this client's counter so a legitimate operator is not
    # locked out by earlier typos.
    await db.admin_login_attempts.delete_one({"_id": client_id})


def admin_token_queries(token: str) -> dict:
    # Keep unexpired legacy sessions usable during the seven-day transition.
    digest = "sha256:" + hashlib.sha256(token.encode()).hexdigest()
    return {"token": {"$in": [digest, token]}}


async def create_admin_session() -> str:
    token = secrets.token_urlsafe(32)
    digest, _ = admin_token_queries(token)["token"]["$in"]
    expiry = now() + timedelta(days=7)
    await db.admin_sessions.insert_one(
        {"token": digest, "expires_at": expiry.isoformat(), "expires_at_dt": expiry}
    )
    return token


async def require_admin(x_admin_token: Annotated[str | None, Header()] = None) -> bool:
    if not x_admin_token or not 32 <= len(x_admin_token) <= 128 or x_admin_token.startswith("sha256:"):
        raise HTTPException(401, "Admin access required")
    s = await db.admin_sessions.find_one(admin_token_queries(x_admin_token))
    if not s or not isinstance(s.get("expires_at"), str) or s["expires_at"] <= now_iso():
        raise HTTPException(401, "Session expired")
    return True
