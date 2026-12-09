import asyncio
import base64
import csv
import hashlib
import hmac
import io
import json
import logging
import os
import re
import secrets
import time
import uuid

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from urllib.parse import urlsplit

from pymongo.errors import DuplicateKeyError

import emailer
import printful
from core import Product, db, normalize_stock, now_iso, require_admin, variant_key
from settings_store import get_settings

logger = logging.getLogger(__name__)
admin = APIRouter(prefix="/api/admin/pod", dependencies=[Depends(require_admin)])
public = APIRouter(prefix="/api/pod")
YOY = "https://www.yoycol.com"
API_PROVIDERS = ("printful", "yoycol", "merchize")


def cents(v) -> int:
    try:
        return round(float(v) * 100)
    except (TypeError, ValueError):
        return 0


def connected(p: str) -> bool:
    return {"printful": bool(printful.token()),
            "yoycol": bool(os.environ.get("YOYCOL_ACCESS_KEY") and os.environ.get("YOYCOL_SECRET_KEY")),
            "merchize": bool(os.environ.get("MERCHIZE_BASE_URL") and os.environ.get("MERCHIZE_ACCESS_TOKEN"))}.get(p, False)


def fail(name: str, status: int, msg: str = ""):
    if status in (401, 403):
        raise HTTPException(400, f"{name} rejected the API key — check it in your {name} dashboard")
    if status == 429:
        raise HTTPException(429, f"{name} is rate-limiting, try again in a minute")
    raise HTTPException(502, f"{name} provider request failed ({status})")


# ---------- Yoycol (HMAC V4 signed) ----------
async def yoy(method: str, path: str, params: dict | None = None, body=None):
    if not connected("yoycol"):
        raise HTTPException(400, "Yoycol is not connected yet — add your Yoycol keys")
    ak, sk = os.environ["YOYCOL_ACCESS_KEY"], os.environ["YOYCOL_SECRET_KEY"]
    full = f"/api/2025/open/v4{path}"
    ts, nonce = str(int(time.time() * 1000)), secrets.token_hex(16)
    data = f"method={method}\npath={full}\ntimestamp={ts}\nnonce={nonce}\naccessKey={ak}\nalgorithm=HmacSHA256\nversion=4.0"
    if params:
        data += "\nparams=" + "&".join(f"{k}={params[k]}" for k in sorted(params))
    sig = base64.b64encode(hmac.new(sk.encode(), data.encode(), hashlib.sha256).digest()).decode()
    headers = {"X-API-Access-Key": ak, "X-API-Timestamp": ts, "X-API-Nonce": nonce, "X-API-Algorithm": "HmacSHA256",
               "X-API-Version": "4.0", "X-API-Signature": sig}
    async with httpx.AsyncClient(base_url=YOY, timeout=30) as c:
        r = await c.request(method, full, params=params, json=body, headers=headers)
    try:
        j = r.json()
    except ValueError:
        j = {}
    if r.status_code >= 400:
        fail("Yoycol", r.status_code, str(j.get("msg") or ""))
    if str(j.get("code")) != "100000":
        code = str(j.get("code") or "")
        fail("Yoycol", 401 if code.startswith(("3000", "3100")) else 502, str(j.get("msg") or code))
    return j.get("data")


# ---------- Merchize (store-scoped bearer token) ----------
async def mz(method: str, path: str, params: dict | None = None, body=None):
    if not connected("merchize"):
        raise HTTPException(400, "Merchize is not connected yet — add your Merchize API URL and token")
    base = os.environ["MERCHIZE_BASE_URL"].rstrip("/")
    target = urlsplit(base)
    if target.scheme != "https" or not target.hostname or target.username or target.password or target.query or target.fragment:
        raise HTTPException(503, "Configure a valid HTTPS Merchize API base URL")
    async with httpx.AsyncClient(timeout=30) as c:
        r = await c.request(method, base + path, params=params, json=body,
                            headers={"Authorization": f"Bearer {os.environ['MERCHIZE_ACCESS_TOKEN']}", "Accept": "application/json"})
    try:
        j = r.json()
    except ValueError:
        j = {}
    if r.status_code >= 400 or j.get("success") is False:
        fail("Merchize", r.status_code if r.status_code >= 400 else 502, str(j.get("message") or ""))
    return j.get("data")


# ---------- listing + normalised detail ----------
async def list_remote(p: str) -> list[dict]:
    if p == "printful":
        rows = await printful.pf("GET", "/sync/products", params={"limit": 100})
        return [{"external_id": str(r["id"]), "name": r["name"], "image": r.get("thumbnail_url") or "", "variants": r.get("variants", 0)} for r in rows or []]
    if p == "yoycol":
        out, page = [], 1
        while page <= 10:
            d = await yoy("GET", "/product_templates", {"page": page, "size": 50}) or {}
            out += [{"external_id": str(r["id"]), "name": r.get("designName") or r.get("productName") or r.get("designCode"),
                     "image": r.get("previewImage") or "", "variants": None} for r in d.get("records") or []]
            if page >= (d.get("pages") or 1):
                break
            page += 1
        return out
    d = await mz("GET", "/product/catalog", {"page": 1, "limit": 50}) or {}
    return [{"external_id": str(r["_id"]), "name": r.get("title", ""), "image": "", "variants": len(r.get("variants") or [])} for r in d.get("products") or []]


async def detail(p: str, ext: str) -> dict:
    if p == "printful":
        r = await printful.pf("GET", f"/sync/products/{ext}")
        sp, vs = r["sync_product"], r["sync_variants"]
        imgs = [sp.get("thumbnail_url")] + [f.get("preview_url") for v in vs for f in v.get("files") or [] if f.get("type") == "preview"]
        return {"name": sp["name"], "images": imgs, "variants": [
            {"id": str(v["id"]), "size": v.get("size") or "", "color": v.get("color") or "", "hex": "", "retail_cents": cents(v.get("retail_price")),
             "cost_cents": 0} for v in vs]}
    if p == "yoycol":
        d = await yoy("GET", f"/product_templates/{ext}")
        vs = d.get("variants") or []
        imgs = [m.get("url") for v in vs for m in v.get("mockupImage") or []]
        hexes = lambda v: next((a.get("valueRgb") for a in v.get("attributes") or [] if a.get("valueRgb")), "")  # noqa: E731
        return {"name": (d.get("product") or {}).get("name") or d.get("designCode"), "images": imgs, "variants": [
            {"id": f"{v.get('skuCode')}|{d.get('designCode')}", "size": v.get("size") or "", "color": v.get("color") or "", "hex": hexes(v),
             "retail_cents": 0, "cost_cents": cents(v.get("price"))} for v in vs]}
    vs = await mz("GET", f"/product/products/{ext}/all-variants") or []
    cat = await mz("GET", "/product/catalog", {"page": 1, "limit": 50}) or {}
    title = next((r.get("title") for r in cat.get("products") or [] if str(r.get("_id")) == ext), "") or (vs[0].get("title", "") if vs else "")
    opt = lambda v, n: next((str(o.get("value")) for o in v.get("options") or [] if n in str((o.get("attribute") or {}).get("name", "")).lower()), "")  # noqa: E731
    return {"name": title, "images": [u for v in vs for u in (v.get("image_uris") or [v.get("image")]) if u], "variants": [
        {"id": v.get("sku"), "size": opt(v, "size"), "color": opt(v, "colo"), "hex": "", "retail_cents": cents(v.get("retail_price")),
         "cost_cents": 0} for v in vs if v.get("sku")]}


CATEGORY_RULES = (
    ("Singlets", ("singlet", "tank top", "tank")),
    ("Hoodies", ("hoodie", "hooded", "sweatshirt", "crewneck", "pullover")),
    ("Drinkware", ("mug", "water bottle", "bottle", "tumbler", "cup")),
    ("Bags", ("tote bag", "tote", "backpack", "duffel", "bag")),
    ("Home & Living", ("blanket", "throw", "quilt", "duvet", "pillow", "cushion", "poster", "canvas print", "towel")),
    ("Footwear", ("canvas shoes", "shoes", "sneakers", "socks")),
    ("Headwear", ("snapback", "cap", "hat", "beanie")),
    ("Tees", ("t-shirt", "tshirt", "tee", "shirt", "crop top")),
)
TAG_KEYWORDS = ("all-over print", "oversized", "drop-shoulder", "unisex", "graphic", "vintage",
                "streetwear", "hoodie", "blanket", "t-shirt", "tee", "cap", "tote", "mug")


def infer_category(name: str) -> str:
    low = (name or "").lower()
    for category, words in CATEGORY_RULES:
        if any(re.search(rf"\b{re.escape(w)}\b", low) for w in words):
            return category
    return "Accessories"


def infer_tags(name: str) -> list[str]:
    low = (name or "").lower()
    tags = [w.replace(" ", "-") for w in TAG_KEYWORDS if w in low]
    return list(dict.fromkeys([*tags, "yoycol", "print-on-demand"]))


def generic_description(name: str) -> str:
    # Honest placeholder copy: no invented materials, fit or care claims.
    # Operator edits before publishing (publish gate still applies).
    return (f"{name} — an EMBZ print-on-demand piece, made to order when you buy it. "
            "Check the size and colour options on this page before ordering; "
            "production and delivery times are confirmed at checkout.")


# Owner pricing decision (2026-12-09): tees A$49.95, hoodies A$89.95.
# Other categories keep the markup-derived price but are flagged
# needs_price so the operator reviews them before publishing.
CATEGORY_PRICE_CENTS = {"Tees": 4995, "Singlets": 4995, "Hoodies": 8995}


def category_price(name: str) -> tuple[str, int | None]:
    category = infer_category(name)
    return category, CATEGORY_PRICE_CENTS.get(category)


def shape(prov: str, ext: str, d: dict, markup: float) -> dict:
    vs = d["variants"]
    sizes = list(dict.fromkeys(v["size"] for v in vs if v["size"]))
    colors = list({v["color"]: {"name": v["color"], "hex": v["hex"] or "#111111"} for v in vs if v["color"]}.values())
    retail = max([v["retail_cents"] for v in vs] or [0]) or round(max([v["cost_cents"] for v in vs] or [0]) * markup)
    needs_price = retail < 50
    if prov == "yoycol":
        _, fixed = category_price(d.get("name") or "")
        if fixed:
            retail, needs_price = fixed, False
        else:
            needs_price = True  # unknown category: markup price needs operator review
    return {"needs_price": needs_price, "images": list(dict.fromkeys(i for i in d["images"] if i))[:10], "sizes": sizes, "colors": colors, "price_cents": max(50, retail),
            "variant_map": {variant_key(v["size"], v["color"]): v["id"] for v in vs},
            "pod_variants": [{"id": v["id"], "size": v["size"], "color": v["color"], "cost_cents": v["cost_cents"]} for v in vs],
            "source": {"provider": prov, "external_id": ext, "synced_at": now_iso()}}


async def import_one(prov: str, ext: str, markup: float) -> str:
    d = await detail(prov, ext)
    s = shape(prov, ext, d, markup)
    existing = await db.products.find_one({"source.provider": prov, "source.external_id": ext, "status": {"$ne": "archived"}}, {"_id": 0})
    if existing:
        # Resync refreshes supplier shape (images/variants/sizes/colours/stock
        # shape) but never overwrites operator price, description, category,
        # tags, status, section or custom_images (operator overrides).
        old_stock = existing.get("size_stock") or {}
        size_stock = {z: int(old_stock.get(z, 999)) for z in s["sizes"]}
        stock = sum(size_stock.values()) if size_stock else int(existing.get("stock") or 999)
        await db.products.update_one({"id": existing["id"]}, {"$set": {k: s[k] for k in ("images", "variant_map", "pod_variants", "source", "sizes", "colors")} |
                                     {"size_stock": size_stock, "stock": stock, "updated_at": now_iso()}})
        return existing["id"]
    name = d["name"] or "Untitled"
    auto = {"description": generic_description(name), "category": infer_category(name), "tags": infer_tags(name)} if prov == "yoycol" else {}
    p = Product(name=name, price_cents=s["price_cents"], images=s["images"], sizes=s["sizes"], colors=s["colors"], supplier=prov,
                variant_map=s["variant_map"], status="draft", stock=999 if not s["sizes"] else 0,
                size_stock={z: 999 for z in s["sizes"]}, **auto)
    p.id, p.created_at, p.updated_at = str(uuid.uuid4()), now_iso(), now_iso()
    normalize_stock(p)
    await db.products.insert_one(p.to_mongo() | {"pod_variants": s["pod_variants"], "source": s["source"], "needs_price": s["needs_price"]})
    # Importing never enables a supplier: pod.<supplier>.enabled stays an
    # explicit operator decision in admin settings.
    return p.id


@admin.get("/status")
async def status():
    return {p: connected(p) for p in API_PROVIDERS} | {"printdoors": "spreadsheet"}


@admin.get("/{prov}/products")
async def remote_products(prov: str):
    if prov not in API_PROVIDERS:
        raise HTTPException(400, "Unknown print store")
    rows = await list_remote(prov)
    have = {p["source"]["external_id"]: p["id"] for p in await db.products.find(
        {"source.provider": prov, "status": {"$ne": "archived"}}, {"_id": 0, "id": 1, "source": 1}).to_list(1000)}
    return [r | {"imported_id": have.get(r["external_id"])} for r in rows]


@admin.post("/{prov}/import")
async def import_products(prov: str, body: dict):
    if prov not in API_PROVIDERS:
        raise HTTPException(400, "Unknown print store")
    ids = list(dict.fromkeys(str(x) for x in body.get("external_ids") or []))[:200]
    markup = (await get_settings())["commerce"].get("pod_markup", 2.5)
    sem = asyncio.Semaphore(4)

    async def one(ext):
        async with sem:
            try:
                return await import_one(prov, ext, markup)
            except HTTPException as e:
                return {"error": f"{ext}: {e.detail}"}
    res = await asyncio.gather(*[one(x) for x in ids])
    errors = [r["error"] for r in res if isinstance(r, dict)]
    imported_ids = [r for r in res if isinstance(r, str)]
    needs_price_review = 0
    if imported_ids:
        docs = await db.products.find({"id": {"$in": imported_ids}, "needs_price": True}, {"_id": 0, "id": 1}).to_list(200)
        needs_price_review = len(docs)
    await db.activity.insert_one({"id": str(uuid.uuid4()), "actor": "admin", "at": now_iso(), "action": f"Imported {len(ids) - len(errors)} product(s) from {prov}"})
    return {"imported": len(ids) - len(errors), "errors": errors, "needs_price_review": needs_price_review}


@admin.post("/resync/{pid}")
async def resync(pid: str):
    p = await db.products.find_one({"id": pid}, {"_id": 0, "source": 1})
    src = (p or {}).get("source") or {}
    if src.get("provider") not in API_PROVIDERS:
        raise HTTPException(400, "This product isn't linked to a print store API")
    await import_one(src["provider"], src["external_id"], 2.5)
    return await db.products.find_one({"id": pid}, {"_id": 0})


@admin.post("/printdoors/csv")
async def printdoors_csv(file: UploadFile = File(...)):
    raw = await file.read(2_000_001)
    if len(raw) > 2_000_000:
        raise HTTPException(413, "CSV must be at most 2 MB")
    try:
        rows = list(csv.DictReader(io.StringIO(raw.decode("utf-8-sig")), strict=True))
    except (UnicodeDecodeError, csv.Error):
        raise HTTPException(400, "CSV must be valid UTF-8") from None
    if len(rows) > 5_000:
        raise HTTPException(413, "CSV must have at most 5,000 rows")
    need = {"product_name", "variant_id"}
    if not rows or not need <= {k.strip().lower() for k in rows[0]}:
        raise HTTPException(400, "CSV needs columns: product_name, variant_id, size, color, image_url, price")
    groups: dict[str, list[dict]] = {}
    for r in rows:
        r = {k.strip().lower(): (v or "").strip() for k, v in r.items() if k}
        if r.get("product_name") and r.get("variant_id"):
            groups.setdefault(r["product_name"], []).append(r)
    made = 0
    for name, vs in groups.items():
        d = {"name": name, "images": [v.get("image_url") for v in vs if v.get("image_url", "").startswith("https://")], "variants": [
            {"id": v["variant_id"], "size": v.get("size", ""), "color": v.get("color", ""), "hex": "", "retail_cents": cents(v.get("price")), "cost_cents": 0} for v in vs]}
        ext = hashlib.sha1(name.lower().encode()).hexdigest()[:16]
        s = shape("printdoors", ext, d, 2.5)
        if await db.products.find_one({"source.provider": "printdoors", "source.external_id": ext, "status": {"$ne": "archived"}}):
            await db.products.update_one({"source.provider": "printdoors", "source.external_id": ext, "status": {"$ne": "archived"}},
                                         {"$set": {k: s[k] for k in ("images", "variant_map", "pod_variants", "source")}})
        else:
            p = Product(name=name, price_cents=s["price_cents"], images=s["images"], sizes=s["sizes"], colors=s["colors"], supplier="printdoors",
                        variant_map=s["variant_map"], status="draft", size_stock={z: 999 for z in s["sizes"]}, stock=999)
            p.id, p.created_at, p.updated_at = str(uuid.uuid4()), now_iso(), now_iso()
            normalize_stock(p)
            await db.products.insert_one(p.to_mongo() | {"pod_variants": s["pod_variants"], "source": s["source"], "needs_price": s["needs_price"]})
        made += 1
    return {"imported": made}


# ---------- sending paid orders ----------
def lines_for(order: dict, prov: str) -> list[dict]:
    out = [i for i in order["items"] if i.get("supplier") == prov]
    for i in out:
        if not i.get("supplier_sku"):
            raise HTTPException(400, f"{i['name']} ({' / '.join(x for x in (i.get('size'), i.get('color')) if x) or 'one size'}) isn't linked to a {prov} variant")
    return out


async def send_yoycol(order: dict) -> str:
    a = order.get("shipping_address") or {}
    first, _, last = (order.get("customer_name") or "Customer").partition(" ")
    items = [{"thirdItemId": f"{order['number']}-{n}", "title": i["name"], "image": i.get("image") if str(i.get("image", "")).startswith("http") else None,
              "quantity": i["quantity"], "salesPrice": i["unit_cents"] / 100, "skuCode": i["supplier_sku"].split("|")[0],
              "designCode": (i["supplier_sku"].split("|") + [""])[1]} for n, i in enumerate(lines_for(order, "yoycol"))]
    r = await yoy("POST", "/orders", body={"storeOrderSn": order["number"], "currency": order["currency"].upper(), "items": items,
                                           "address": {"firstName": first, "lastName": last or first, "phone": a.get("phone") or "", "country": a.get("country") or "",
                                                       "province": a.get("state") or "", "city": a.get("city") or "", "address1": a.get("line1") or "",
                                                       "address2": a.get("line2") or "", "zip": a.get("postal_code") or "", "email": order.get("customer_email") or ""}})
    return str((r or {}).get("orderNo") or (r or {}).get("orderId") or "")


async def send_merchize(order: dict) -> str:
    a = order.get("shipping_address") or {}
    prods = {p["id"]: p for p in await db.products.find({"id": {"$in": [i["product_id"] for i in order["items"]]}}, {"_id": 0, "id": 1, "print_files": 1}).to_list(50)}
    items = []
    for i in lines_for(order, "merchize"):
        pf = prods.get(i["product_id"], {}).get("print_files") or {}
        if not pf.get("front") and not pf.get("back"):
            raise HTTPException(400, f"{i['name']} has no print file links — add them in the product editor")
        items.append({"name": i["name"], "sku": i["supplier_sku"], "merchize_sku": i["supplier_sku"], "quantity": i["quantity"],
                      "price": i["unit_cents"] / 100, "currency": order["currency"].upper(), "image": i.get("image") or pf.get("front") or "",
                      **({"design_front": pf["front"]} if pf.get("front") else {}), **({"design_back": pf["back"]} if pf.get("back") else {}),
                      "attributes": [x for x in ({"name": "Size", "option": i.get("size")}, {"name": "Color", "option": i.get("color")}) if x["option"]]})
    r = await mz("POST", "/order/external/orders", body={"order_id": order["number"], "identifier": "embz", "items": items, "shipping_info": {
        "full_name": order.get("customer_name") or "Customer", "address_1": a.get("line1") or "", "address_2": a.get("line2") or "", "city": a.get("city") or "",
        "state": a.get("state") or "", "postcode": a.get("postal_code") or "", "country": a.get("country") or "", "email": order.get("customer_email") or "",
        "phone": a.get("phone") or ""}})
    return str((r or {}).get("id") or "")


SENDERS = {"yoycol": send_yoycol, "merchize": send_merchize}


async def send(order: dict, prov: str, force: bool = False) -> None:
    # Hard guard, not just omitted credentials: never dispatch from a
    # non-production deployment or for a test-mode order.
    if os.getenv("VERCEL_ENV") in {"preview", "development"} or order.get("test_mode"):
        return
    if not any(i.get("supplier") == prov for i in order["items"]) or not connected(prov):
        return
    if not force:
        # Automatic fulfilment is default-off per supplier (settings default
        # enabled=False). Credentials alone must not start dispatch; only a
        # deliberate admin send (force=True) bypasses the toggle.
        cfg = (await get_settings())["pod"].get(prov) or {}
        if not cfg.get("enabled"):
            return
    blocked = ["submitting", "submitted", "needs_review"]
    claim = await db.orders.update_one({"id": order["id"], f"supplier_status.{prov}": {"$nin": blocked}},
                                       {"$set": {f"supplier_status.{prov}": "submitting", f"supplier_errors.{prov}": ""}})
    if not claim.modified_count:
        return
    try:
        ref = await SENDERS[prov](order)
        await db.orders.update_one({"id": order["id"]}, {"$set": {f"supplier_status.{prov}": "submitted", f"supplier_refs.{prov}": ref,
                                                                  "status": "processing", "updated_at": now_iso()}})
    except HTTPException as e:
        await db.orders.update_one({"id": order["id"]}, {"$set": {f"supplier_status.{prov}": "failed", f"supplier_errors.{prov}": str(e.detail)}})
    except Exception as e:
        logger.error("%s submission unconfirmed: %s", prov, type(e).__name__)
        await db.orders.update_one({"id": order["id"]}, {"$set": {f"supplier_status.{prov}": "needs_review", f"supplier_errors.{prov}": "Check the supplier before retrying"}})


async def fulfill_all(order: dict) -> None:
    await printful.fulfill(order)
    for prov in SENDERS:
        await send(order, prov)


@admin.post("/send/{prov}/{oid}")
async def send_now(prov: str, oid: str):
    if os.getenv("VERCEL_ENV") in {"preview", "development"}:
        raise HTTPException(403, "Supplier submission is disabled in this environment")
    if prov not in SENDERS:
        raise HTTPException(400, "Use the Printful button for Printful orders")
    o = await db.orders.find_one({"id": oid}, {"_id": 0})
    if not o or o["payment_status"] != "paid":
        raise HTTPException(400, "Only paid orders can be sent")
    if not connected(prov):
        raise HTTPException(400, f"{prov.title()} is not connected yet")
    await send(o, prov, force=True)
    return await db.orders.find_one({"id": oid}, {"_id": 0, "supplier_status": 1, "supplier_errors": 1, "supplier_refs": 1})


@public.post("/yoycol/webhook")
async def yoycol_webhook(request: Request):
    raw = await request.body()
    if len(raw) > 256_000:
        raise HTTPException(413, "Event too large")
    sk, ts = os.environ.get("YOYCOL_SECRET_KEY", ""), request.headers.get("x-yoycol-webhook-timestamp", "")
    sig = request.headers.get("x-yoycol-webhook-signature", "").removeprefix("sha256=")
    want = hmac.new(sk.encode(), ts.encode() + b"\n" + raw, hashlib.sha256).hexdigest() if sk else ""
    if not sk or not ts.isascii() or not ts.isdigit() or len(ts) > 12 or abs(time.time() - int(ts)) > 300 or not hmac.compare_digest(sig, want):
        raise HTTPException(401, "Invalid signature")
    try:
        ev = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(400, "Invalid event") from None
    if not isinstance(ev, dict) or not isinstance(ev.get("eventId"), (int, str)):
        raise HTTPException(400, "Missing event ID")
    event_id = str(ev["eventId"])
    d = ev.get("data")
    if not 1 <= len(event_id) <= 128 or not isinstance(d, dict):
        raise HTTPException(400, "Invalid event")
    key = "yoycol:" + hashlib.sha256(event_id.encode()).hexdigest()
    if await db.pod_events.find_one({"provider": "yoycol", "event_id": ev["eventId"]}):
        return {"received": True}
    try:
        await db.pod_events.insert_one({"_id": key, "event_id": ev["eventId"], "provider": "yoycol", "at": now_iso()})
    except DuplicateKeyError:
        return {"received": True}
    o = await db.orders.find_one({"supplier_refs.yoycol": str(d.get("orderNo") or "")}, {"_id": 0, "id": 1, "status": 1}) or \
        await db.orders.find_one({"number": str(d.get("orderNo") or "")}, {"_id": 0, "id": 1, "status": 1})
    if o and d.get("tailWaybillCode"):
        await db.orders.update_one({"id": o["id"]}, {"$set": {"tracking_number": d["tailWaybillCode"], "tracking_url": d.get("trackingUrl") or "",
                                                              "status": "delivered" if d.get("deliveryStatus") == 6 else "shipped", "updated_at": now_iso()}})
        if o["status"] not in ("shipped", "delivered"):
            await emailer.send_order_email(o["id"], "shipped")
    return {"received": True}
