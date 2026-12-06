import hashlib
import hmac
import logging
import os

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

import emailer
from core import db, now_iso, require_admin
from settings_store import get_settings

logger = logging.getLogger(__name__)
PF = "https://api.printful.com"
admin = APIRouter(prefix="/api/admin/printful", dependencies=[Depends(require_admin)])
public = APIRouter(prefix="/api/printful")


def token() -> str | None:
    return os.environ.get("PRINTFUL_API_KEY")


def hook_secret() -> str:
    return hashlib.sha256(("pf-hook:" + (token() or "")).encode()).hexdigest()[:32]


async def pf(method: str, path: str, **kw):
    if not token():
        raise HTTPException(400, "Printful is not connected yet — add your Printful token")
    headers = {"Authorization": f"Bearer {token()}"}
    if os.environ.get("PRINTFUL_STORE_ID"):
        headers["X-PF-Store-Id"] = os.environ["PRINTFUL_STORE_ID"]
    async with httpx.AsyncClient(base_url=PF, timeout=25, headers=headers) as c:
        r = await c.request(method, path, **kw)
    body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    if r.status_code in (401, 403):
        raise HTTPException(400, "Printful rejected the token — check it has orders, sync products and webhooks access")
    if r.status_code == 429:
        raise HTTPException(429, "Printful is rate-limiting, try again in a minute")
    if r.status_code >= 400:
        msg = (body.get("error") or {}).get("message") or body.get("result") or f"Printful error {r.status_code}"
        raise HTTPException(502, f"Printful: {str(msg)[:200]}")
    return body.get("result", body)


@admin.get("/status")
async def status():
    if not token():
        return {"connected": False}
    try:
        stores = await pf("GET", "/stores")
        return {"connected": True, "stores": [{"id": s["id"], "name": s["name"]} for s in (stores or [])]}
    except HTTPException as e:
        return {"connected": False, "error": e.detail}


@admin.get("/products")
async def products():
    return await pf("GET", "/sync/products", params={"limit": 100})


@admin.get("/products/{pid}")
async def product(pid: int):
    r = await pf("GET", f"/sync/products/{pid}")
    return {"sync_product": r["sync_product"],
            "sync_variants": [{"id": v["id"], "name": v["name"], "size": v.get("size"), "color": v.get("color")} for v in r["sync_variants"]]}


@admin.post("/webhook")
async def register_webhook(request: Request):
    host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "").split(",")[0].strip()
    url = f"https://{host}/api/printful/webhook/{hook_secret()}"
    await pf("POST", "/webhooks", json={"url": url, "types": ["package_shipped", "order_failed", "order_canceled"]})
    return {"ok": True, "url": url}


@admin.post("/send/{oid}")
async def send(oid: str):
    o = await db.orders.find_one({"id": oid}, {"_id": 0})
    if not o or o["payment_status"] != "paid":
        raise HTTPException(400, "Only paid orders can be sent to Printful")
    await fulfill(o, force=True)
    return await db.orders.find_one({"id": oid}, {"_id": 0, "printful_status": 1, "printful_error": 1, "printful_order_id": 1})


async def fulfill(order: dict, force: bool = False) -> None:
    s = await get_settings()
    cfg = s["pod"]["printful"]
    if not force and not (cfg.get("enabled") and token()):
        return
    if not force and not any(i.get("supplier") == "printful" for i in order["items"]):
        return
    blocked = ["submitted", "shipped"] if force else ["submitting", "submitted", "draft", "shipped"]
    claim = await db.orders.update_one({"id": order["id"], "printful_status": {"$nin": blocked}},
                                       {"$set": {"printful_status": "submitting", "printful_error": ""}})
    if not claim.modified_count:
        return
    order = await db.orders.find_one({"id": order["id"]}, {"_id": 0})
    try:
        if order.get("printful_order_id"):
            await pf("POST", f"/orders/{order['printful_order_id']}/confirm")
            await db.orders.update_one({"id": order["id"]}, {"$set": {"printful_status": "submitted", "status": "processing", "updated_at": now_iso()}})
            return
        items = []
        for i in order["items"]:
            if i.get("supplier") != "printful":
                continue
            vid = i.get("supplier_sku")
            if not vid:
                raise HTTPException(400, f"{i['name']} ({' / '.join(x for x in (i.get('size'), i.get('color')) if x) or 'one size'}) is not linked to a Printful variant")
            items.append({"sync_variant_id": int(vid), "quantity": i["quantity"]})
        if not items:
            await db.orders.update_one({"id": order["id"]}, {"$set": {"printful_status": ""}})
            return
        a = order.get("shipping_address") or {}
        recipient = {"name": order.get("customer_name") or "Customer", "address1": a.get("line1") or "", "address2": a.get("line2") or "",
                     "city": a.get("city") or "", "state_code": a.get("state") or "", "country_code": a.get("country") or "",
                     "zip": a.get("postal_code") or "", "email": order.get("customer_email") or ""}
        draft = await pf("POST", "/orders", json={"external_id": order["number"], "recipient": recipient, "items": items})
        await db.orders.update_one({"id": order["id"]}, {"$set": {"printful_order_id": draft["id"]}})
        state = "draft"
        if cfg.get("auto_confirm", True):
            await pf("POST", f"/orders/{draft['id']}/confirm")
            state = "submitted"
        await db.orders.update_one({"id": order["id"]}, {"$set": {"printful_order_id": draft["id"], "printful_status": state,
                                                                  "status": "processing", "updated_at": now_iso()}})
    except HTTPException as e:
        logger.warning("Printful fulfil failed for %s: %s", order["number"], e.detail)
        await db.orders.update_one({"id": order["id"]}, {"$set": {"printful_status": "failed", "printful_error": str(e.detail)}})
    except Exception as e:
        logger.error("Printful fulfil crashed for %s: %s", order["number"], e)
        await db.orders.update_one({"id": order["id"]}, {"$set": {"printful_status": "failed", "printful_error": "Unexpected error, retry"}})


@public.post("/webhook/{secret}")
async def webhook(secret: str, request: Request):
    if not token() or not hmac.compare_digest(secret, hook_secret()):
        raise HTTPException(404)
    ev = await request.json()
    data = ev.get("data") or {}
    ext = (data.get("order") or {}).get("external_id")
    if not ext:
        return {"received": True}
    if ev.get("type") == "package_shipped":
        sh = data.get("shipment") or {}
        await db.orders.update_one({"number": ext}, {"$set": {"status": "shipped", "printful_status": "shipped",
                                                             "tracking_number": sh.get("tracking_number") or "", "tracking_url": sh.get("tracking_url") or "",
                                                             "updated_at": now_iso()}})
        o = await db.orders.find_one({"number": ext}, {"_id": 0, "id": 1})
        if o:
            await emailer.send_order_email(o["id"], "shipped")
    elif ev.get("type") in ("order_failed", "order_canceled"):
        await db.orders.update_one({"number": ext}, {"$set": {"printful_status": ev["type"].split("_")[1], "printful_error": str(data.get("reason") or "")[:200]}})
    return {"received": True}
