import hmac
import json
import logging
import os
from datetime import timedelta

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request

import emailer
from core import db, now, now_iso, require_admin
from settings_store import get_settings

logger = logging.getLogger(__name__)
PF = "https://api.printful.com"
admin = APIRouter(prefix="/api/admin/printful", dependencies=[Depends(require_admin)])
public = APIRouter(prefix="/api/printful")


def token() -> str | None:
    return os.environ.get("PRINTFUL_API_KEY")


def check_webhook_signature(raw: bytes, signature: str, secret_hex: str) -> bool:
    try:
        key = bytes.fromhex(secret_hex)
        received = bytes.fromhex(signature)
    except (TypeError, ValueError):
        return False
    return bool(key) and hmac.compare_digest(hmac.digest(key, raw, "sha256"), received)


def preview() -> bool:
    return os.environ.get("VERCEL_ENV") in {"preview", "development"}


async def pf(method: str, path: str, **kw):
    if method != "GET" and preview():
        raise HTTPException(503, "Printful writes disabled in this environment")
    if not token():
        raise HTTPException(400, "Printful is not connected yet — add your Printful token")
    headers = {"Authorization": f"Bearer {token()}"}
    if os.environ.get("PRINTFUL_STORE_ID"):
        headers["X-PF-Store-Id"] = os.environ["PRINTFUL_STORE_ID"]
    try:
        async with httpx.AsyncClient(base_url=PF, timeout=12, headers=headers) as c:
            r = await c.request(method, path, **kw)
        body = r.json() if r.headers.get("content-type", "").startswith("application/json") else {}
    except (httpx.HTTPError, ValueError):
        raise HTTPException(502, "Printful is unreachable or returned an invalid response") from None
    if not isinstance(body, dict):
        raise HTTPException(502, "Invalid Printful response")
    if r.status_code in (401, 403):
        raise HTTPException(400, "Printful rejected the token — check it has orders, sync products and webhooks access")
    if r.status_code == 429:
        raise HTTPException(429, "Printful is rate-limiting, try again in a minute")
    if r.status_code == 404:
        raise HTTPException(404, "Printful resource not found")
    if r.status_code >= 400:
        logger.warning("Printful rejected a request (status %d)", r.status_code)
        raise HTTPException(502, "Printful rejected the request")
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
    from payments import checkout_origin

    url = checkout_origin(f"https://{request.url.netloc}", request) + "/api/printful/webhook"
    config = await pf("POST", "/v2/webhooks", json={"default_url": url, "events": [
        {"type": kind} for kind in ("shipment_sent", "order_failed", "order_canceled")
    ]})
    if not isinstance(config, dict) or not config.get("public_key") or not config.get("secret_key"):
        raise HTTPException(502, "Printful did not return signing configuration")
    await db.settings.update_one(
        {"_id": "printful_webhook_v2"},
        {"$set": {"public_key": config["public_key"], "secret_key": config["secret_key"]}}, upsert=True)
    return {"ok": True, "url": url}


@admin.post("/send/{oid}")
async def send(oid: str):
    o = await db.orders.find_one({"id": oid}, {"_id": 0})
    if not o or o["payment_status"] != "paid" or o.get("status") == "stock_review":
        raise HTTPException(400, "Only paid orders can be sent to Printful")
    await fulfill(o, force=True)
    return await db.orders.find_one({"id": oid}, {"_id": 0, "printful_status": 1, "printful_error": 1, "printful_order_id": 1})


async def fulfill(order: dict, force: bool = False) -> None:
    if preview() or order.get("status") == "stock_review":
        if force:
            raise HTTPException(403, "Printful fulfilment is unavailable for this order")
        return
    s = await get_settings()
    cfg = s["pod"]["printful"]
    if not force and not (cfg.get("enabled") and token()):
        return
    if not force and not any(i.get("supplier") == "printful" for i in order["items"]):
        return
    blocked = ["submitting", "submitted", "shipped"] if force else ["submitting", "submitted", "draft", "shipped"]
    selector = {"id": order["id"], "payment_status": "paid", "status": {"$ne": "stock_review"},
                "$or": [{"printful_status": {"$nin": blocked}}]}
    if force:
        # Only a deliberate admin action can retry an abandoned submission.
        selector["$or"].append({"printful_status": "submitting", "$or": [
            {"printful_claimed_at": {"$exists": False}},
            {"printful_claimed_at": {"$lt": (now() - timedelta(minutes=5)).isoformat()}},
        ]})
    claim = await db.orders.update_one(
        selector, {"$set": {"printful_status": "submitting", "printful_error": "", "printful_claimed_at": now_iso()}})

    if not claim.modified_count:
        return
    order = await db.orders.find_one({"id": order["id"]}, {"_id": 0})
    try:
        if order.get("printful_order_id"):
            provider = await pf("GET", f"/orders/{order['printful_order_id']}")
            if provider.get("status") in {"draft", "failed"}:
                await pf("POST", f"/orders/{order['printful_order_id']}/confirm")
            elif provider.get("status") not in {"pending", "inprocess", "fulfilled", "partial", "onhold"}:
                raise HTTPException(409, "Check the order state in Printful before retrying")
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
        # Reconcile a previous timeout before attempting another submission.
        try:
            draft = await pf("GET", f"/orders/@{order['number']}")
        except HTTPException as exc:
            if exc.status_code != 404:
                raise
            draft = await pf("POST", "/orders", json={"external_id": order["number"], "recipient": recipient, "items": items})
        await db.orders.update_one({"id": order["id"]}, {"$set": {"printful_order_id": draft["id"]}})
        state = "draft"
        provider_state = draft.get("status")
        if provider_state in {"pending", "inprocess", "fulfilled", "partial", "onhold"}:
            state = "submitted"
        elif provider_state not in {"draft", "failed"}:
            raise HTTPException(409, "Check the order state in Printful before retrying")
        elif force or cfg.get("auto_confirm", True):
            await pf("POST", f"/orders/{draft['id']}/confirm")
            state = "submitted"
        await db.orders.update_one({"id": order["id"]}, {"$set": {"printful_order_id": draft["id"], "printful_status": state,
                                                                  "status": "processing", "updated_at": now_iso()}})
    except HTTPException as e:
        logger.warning("Printful fulfil failed for %s: %s", order["number"], e.detail)
        await db.orders.update_one({"id": order["id"]}, {"$set": {"printful_status": "failed", "printful_error": str(e.detail)}})
    except Exception:
        logger.error("Printful fulfil crashed for %s", order["number"])
        await db.orders.update_one({"id": order["id"]}, {"$set": {"printful_status": "failed", "printful_error": "Unexpected error, retry"}})


@public.post("/webhook")
async def webhook(request: Request):
    if preview() or not token():
        raise HTTPException(404)
    config = await db.settings.find_one({"_id": "printful_webhook_v2"}) or {}
    key = config.get("public_key", "")
    secret = config.get("secret_key", "")
    raw = await request.body()
    if len(raw) > 1024 * 1024:
        raise HTTPException(413, "Webhook body too large")
    if (not key or not secret or request.headers.get("x-pf-webhook-public-key") != key
            or not check_webhook_signature(raw, request.headers.get("x-pf-webhook-signature", ""), secret)):
        raise HTTPException(401, "Invalid webhook signature")
    try:
        ev = json.loads(raw)
        data = ev.get("data") or {}
        provider_order = data.get("order") or {}
        ext, provider_id = provider_order.get("external_id"), provider_order.get("id")
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(400, "Invalid webhook event") from None
    store_id = os.getenv("PRINTFUL_STORE_ID")
    if store_id and str(ev.get("store_id")) != store_id:
        raise HTTPException(400, "Unexpected Printful store")
    if not ext or not provider_id:
        return {"received": True}
    # Require the matching provider order and a paid store order. Replays only
    # repeat an idempotent update; older events cannot roll back tracking state.
    lookup = {"number": ext, "printful_order_id": provider_id, "payment_status": "paid"}
    occurred_at = ev.get("occurred_at", "")
    latest = {**lookup, "$or": [
        {"printful_webhook_at": {"$exists": False}},
        {"printful_webhook_at": {"$lt": occurred_at}},
    ]}
    if ev.get("type") == "shipment_sent":
        sh = data.get("shipment") or {}
        await db.orders.update_one({**latest, "status": {"$ne": "delivered"}},
                                   {"$set": {"status": "shipped", "printful_status": "shipped",
                                             "tracking_number": sh.get("tracking_number") or "",
                                             "tracking_url": sh.get("tracking_url") or "",
                                             "printful_webhook_at": occurred_at, "updated_at": now_iso()}})
        o = await db.orders.find_one({**lookup, "printful_status": "shipped"}, {"_id": 0, "id": 1})
        if o:
            await emailer.send_order_email(o["id"], "shipped")
    elif ev.get("type") in ("order_failed", "order_canceled"):
        await db.orders.update_one({**latest, "status": {"$nin": ["shipped", "delivered"]}},
                                   {"$set": {"printful_status": ev["type"].split("_")[1],
                                             "printful_webhook_at": occurred_at, "printful_error": "See Printful order details"}})
    return {"received": True}


@public.post("/webhook/{legacy_secret}")
async def legacy_webhook(legacy_secret: str):
    # V1 cannot authenticate its JSON payload. Fail closed until the owner
    # re-registers the signed V2 endpoint from the admin integration card.
    raise HTTPException(410, "Register the signed Printful webhook")
