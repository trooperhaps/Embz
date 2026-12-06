import asyncio
import json
import logging
import secrets
from datetime import datetime, timedelta, timezone
import os
from urllib.parse import urlparse

import stripe
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from core import Order, OrderItem, db, lookup_variant, now_iso
import emailer
import pod_import
import rewards
from settings_store import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api")
TAX_MODE = "calc_only"  # physical goods
PAID = ("paid", "no_payment_required")
OPEN = ["pending", "failed", "expired"]


def stripe_ready() -> None:
    key = os.environ.get("STRIPE_SECRET_KEY")
    if not key:
        raise HTTPException(503, "Payments are not configured yet")
    stripe.api_key = key


def create_session(kwargs: dict):
    if TAX_MODE != "diy":
        try:
            if stripe.tax.Settings.retrieve().status == "active":
                return stripe.checkout.Session.create(**kwargs, automatic_tax={"enabled": True})
        except stripe.StripeError as e:
            logger.warning("Stripe tax check failed: %s", e)
        logger.warning("Stripe Tax is not set up (head office address in Stripe Tax settings); no tax charged")
    return stripe.checkout.Session.create(**kwargs)


class CartLine(BaseModel):
    product_id: str
    size: str = ""
    color: str = ""
    quantity: int = Field(1, ge=1, le=50)


class CheckoutRequest(BaseModel):
    items: list[CartLine] = Field(min_length=1, max_length=50)
    origin_url: str
    email: str | None = None
    discount_code: str | None = None
    discount_codes: list[str] = Field(default_factory=list, max_length=5)


class ClaimReq(BaseModel):
    visitor: str = Field(min_length=6, max_length=64)


@router.post("/game/claim")
async def claim_reward(req: ClaimReq, request: Request):
    g = (await get_settings())["game"]
    if not g["reward_enabled"]:
        raise HTTPException(403, "Rewards are switched off")
    existing = await db.discount_codes.find_one({"visitor": req.visitor}, {"_id": 0})
    if existing:
        return {"code": existing["code"], "percent": existing["percent"], "expires_at": existing["expires_at"], "used": existing["used"]}
    ip = request.headers.get("x-forwarded-for", "").split(",")[0].strip() or (request.client.host if request.client else "?")
    day_ago = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    if await db.discount_codes.count_documents({"ip": ip, "created_at": {"$gt": day_ago}}) >= 3:
        raise HTTPException(429, "Reward limit reached on this network today")
    doc = {"code": "BOSS-" + secrets.token_hex(3).upper(), "percent": int(g["reward_percent"]), "visitor": req.visitor, "ip": ip, "used": False,
           "created_at": now_iso(), "expires_at": (datetime.now(timezone.utc) + timedelta(days=int(g["reward_days_valid"]))).isoformat()}
    await db.discount_codes.insert_one(doc.copy())
    return {k: doc[k] for k in ("code", "percent", "expires_at", "used")}


@router.post("/checkout")
async def checkout(req: CheckoutRequest, request: Request):
    host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or "").split(",")[0].split(":")[0].strip()
    if urlparse(req.origin_url).hostname not in (host, request.url.hostname):
        raise HTTPException(400, "Invalid origin_url")
    s = await get_settings()
    c = s["commerce"]
    cur = c["currency"]
    items, line_items, wanted, wanted_size = [], [], {}, {}
    for line in req.items:
        q = min(line.quantity, c["max_qty_per_item"])
        wanted[line.product_id] = wanted.get(line.product_id, 0) + q
        wanted_size[(line.product_id, line.size)] = wanted_size.get((line.product_id, line.size), 0) + q
    for line in req.items:
        p = await db.products.find_one({"id": line.product_id, "status": "active"}, {"_id": 0})
        if not p:
            raise HTTPException(400, "A product in your cart is no longer available")
        qty = min(line.quantity, c["max_qty_per_item"])
        if not c["allow_backorder"] and p["stock"] < wanted[p["id"]]:
            raise HTTPException(400, f"Only {p['stock']} left of {p['name']}")
        ss = p.get("size_stock") or {}
        if not c["allow_backorder"] and line.size in ss and ss[line.size] < wanted_size[(p["id"], line.size)]:
            raise HTTPException(400, f"Only {ss[line.size]} left of {p['name']} in size {line.size}")
        sku = lookup_variant(p.get("variant_map") or {}, line.size, line.color)
        if p.get("supplier") and not sku:
            raise HTTPException(400, f"{p['name']} isn't available in {' / '.join(x for x in (line.size, line.color) if x) or 'that option'}")
        items.append(OrderItem(product_id=p["id"], name=p["name"], size=line.size, color=line.color,
                               quantity=qty, unit_cents=p["price_cents"], image=(p.get("images") or [""])[0],
                               supplier=p.get("supplier") or "", supplier_sku=sku))
        desc = " / ".join(x for x in (line.size, line.color) if x) or None
        pd = {"name": p["name"], "tax_code": "txcd_99999999", "metadata": {"product_id": p["id"]}}
        if desc:
            pd["description"] = desc
        line_items.append({"price_data": {"currency": cur, "unit_amount": p["price_cents"], "product_data": pd}, "quantity": qty})
    subtotal = sum(i.unit_cents * i.quantity for i in items)
    free = c["free_shipping_threshold_cents"] and subtotal >= c["free_shipping_threshold_cents"]
    shipping = 0 if free else c["shipping_flat_cents"]
    codes = await rewards.load_codes([*req.discount_codes, req.discount_code or ""])
    pct, credit, shipping = rewards.price_codes(codes, subtotal, shipping, (await get_settings())["rewards"].get("max_stack_percent", 50))
    discount = round(subtotal * pct / 100) + credit
    order = Order(items=items, subtotal_cents=subtotal, shipping_cents=shipping, total_cents=subtotal + shipping - discount, currency=cur,
                  discount_code=" + ".join(d["code"] for d in codes), discount_codes=[d["code"] for d in codes], discount_cents=discount)
    order.track_url = f"{req.origin_url.rstrip('/')}/track/{order.track_token}"
    if codes:
        await rewards.reserve_codes(codes, order.id)
    stripe_ready()
    kwargs = dict(
        mode="payment", line_items=line_items,
        success_url=f"{req.origin_url}/payment/success?session_id={{CHECKOUT_SESSION_ID}}",
        cancel_url=f"{req.origin_url}/payment/cancel",
        shipping_address_collection={"allowed_countries": c["shipping_countries"]},
        shipping_options=[{"shipping_rate_data": {"type": "fixed_amount", "display_name": "Free shipping" if not shipping else "Standard shipping",
                                                  "fixed_amount": {"amount": shipping, "currency": cur}}}],
        metadata={"order_id": order.id})
    if codes:
        kwargs["expires_at"] = int((datetime.now(timezone.utc) + timedelta(minutes=30)).timestamp())
    if c.get("collect_phone"):
        kwargs["phone_number_collection"] = {"enabled": True}
    if req.email:
        kwargs["customer_email"] = req.email
    try:
        if discount:
            coupon = await run_in_threadpool(stripe.Coupon.create, amount_off=discount, currency=cur, duration="once", max_redemptions=1,
                                             name=f"Rewards {order.discount_code}"[:40])
            kwargs["discounts"] = [{"coupon": coupon.id}]
        session = await run_in_threadpool(create_session, kwargs)
    except stripe.StripeError as e:
        raise HTTPException(502, f"Payment provider error: {e.user_message or str(e)[:150]}")
    order.session_id = session.id
    await db.orders.insert_one(order.to_mongo())
    await db.events.insert_one({"type": "checkout_start", "order_id": order.id, "at": now_iso()})
    return {"checkout_url": session.url, "session_id": session.id}


async def mark_paid(sess: dict) -> None:
    cd = sess.get("customer_details") or {}
    ship = (sess.get("collected_information") or {}).get("shipping_details") or sess.get("shipping_details") or {}
    res = await db.orders.update_one(
        {"session_id": sess["id"], "payment_status": {"$in": OPEN}},
        {"$set": {"status": "paid", "payment_status": "paid", "customer_email": cd.get("email") or "",
                  "customer_name": cd.get("name") or ship.get("name") or "", "shipping_address": ship.get("address") or cd.get("address") or {},
                  "stripe_payment_intent_id": sess.get("payment_intent"), "stock_applied": False, "updated_at": now_iso(),
                  **({"total_cents": sess["amount_total"], "tax_cents": (sess.get("total_details") or {}).get("amount_tax", 0)}
                     if sess.get("amount_total") is not None else {})}})
    if res.modified_count:
        order = await db.orders.find_one({"session_id": sess["id"]}, {"_id": 0})
        qty: dict = {}
        for i in order["items"]:
            qty[i["product_id"]] = qty.get(i["product_id"], 0) + i["quantity"]
        for pid, q in qty.items():
            await db.products.update_one({"id": pid}, [{"$set": {"stock": {"$max": [0, {"$subtract": ["$stock", q]}]}}}])
        for i in order["items"]:
            p = await db.products.find_one({"id": i["product_id"]}, {"_id": 0, "size_stock": 1}) or {}
            if i.get("size") and i["size"] in (p.get("size_stock") or {}):
                f = f"size_stock.{i['size']}"
                await db.products.update_one({"id": i["product_id"]}, [{"$set": {f: {"$max": [0, {"$subtract": [f"${f}", i["quantity"]]}]}}}])
        await db.orders.update_one({"session_id": sess["id"]}, {"$set": {"stock_applied": True}})
        codes = order.get("discount_codes") or ([order["discount_code"]] if order.get("discount_code") else [])
        if codes:
            await db.discount_codes.update_many({"code": {"$in": codes}}, {"$set": {"used": True, "used_at": now_iso(), "order_id": order["id"]}})
        asyncio.create_task(rewards.issue_cashback(order))
        asyncio.create_task(pod_import.fulfill_all(order))
        asyncio.create_task(emailer.send_order_email(order["id"], "confirmation"))


@router.get("/payments/status/{session_id}")
async def payment_status(session_id: str):
    o = await db.orders.find_one({"session_id": session_id}, {"_id": 0})
    if not o:
        raise HTTPException(404, "Payment not found")
    if o["payment_status"] in OPEN:
        stripe_ready()
        try:
            sess = await run_in_threadpool(stripe.checkout.Session.retrieve, session_id)
            if sess.payment_status in PAID:
                await mark_paid(sess.to_dict())
                o = await db.orders.find_one({"session_id": session_id}, {"_id": 0})
        except stripe.StripeError:
            pass
    if o["payment_status"] == "paid" and not o.get("email_confirmation_sent") and not o.get("email_confirmation_error"):
        asyncio.create_task(emailer.send_order_email(o["id"], "confirmation"))
    return {"session_id": session_id, "status": o["status"], "payment_status": o["payment_status"], "number": o["number"],
            "track_token": o.get("track_token") if o["payment_status"] == "paid" else None,
            "total_cents": o["total_cents"], "currency": o["currency"],
            "items": [{k: i[k] for k in ("name", "size", "color", "quantity", "unit_cents")} for i in o["items"]]}


@router.post("/stripe/webhook")
async def stripe_webhook(request: Request):
    stripe_ready()
    payload = await request.body()
    secret = os.environ.get("STRIPE_WEBHOOK_SECRET")
    if not secret:
        logger.error("Stripe webhook secret is not configured")
        raise HTTPException(503, "Webhook verification is not configured")
    try:
        event = stripe.Webhook.construct_event(payload, request.headers.get("stripe-signature", ""), secret)
    except (ValueError, KeyError, TypeError, stripe.SignatureVerificationError):
        raise HTTPException(400, "Invalid event")
    event = event.to_dict()
    obj, t = event["data"]["object"], event["type"]
    if t in ("checkout.session.completed", "checkout.session.async_payment_succeeded"):
        if obj.get("payment_status") in PAID:
            await mark_paid(obj)
    elif t in ("checkout.session.async_payment_failed", "checkout.session.expired"):
        state = "failed" if t.endswith("failed") else "expired"
        await db.orders.update_one({"session_id": obj["id"], "payment_status": {"$ne": "paid"}},
                                   {"$set": {"status": state, "payment_status": state, "updated_at": now_iso()}})
    elif t == "charge.refunded":
        state = "refunded" if obj.get("refunded") else "partially_refunded"
        await db.orders.update_one({"stripe_payment_intent_id": obj.get("payment_intent")},
                                   {"$set": {"status": state, "payment_status": state, "updated_at": now_iso()}})
    return {"received": True}


async def refund_order(order: dict) -> None:
    stripe_ready()
    if not order.get("stripe_payment_intent_id"):
        raise HTTPException(400, "Order has no captured payment")
    await run_in_threadpool(stripe.Refund.create, payment_intent=order["stripe_payment_intent_id"])
