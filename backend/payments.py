import hashlib
import json
import logging
import secrets
from datetime import datetime, timedelta, timezone
import os
from urllib.parse import urlparse

import stripe
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from starlette.concurrency import run_in_threadpool

from core import Order, OrderItem, db, effective_images, lookup_variant, now_iso, rate_limit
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
    # Preview credentials must never create or refund live payments.
    if os.environ.get("VERCEL_ENV") in {"preview", "development"} and not key.startswith(("sk_test_", "rk_test_")):
        raise HTTPException(503, "Preview payments require a Stripe test key")
    stripe.api_key = key


def create_session(kwargs: dict):
    if TAX_MODE != "diy":
        if stripe.tax.Settings.retrieve().status == "active":
            return stripe.checkout.Session.create(**kwargs, automatic_tax={"enabled": True})
        logger.warning("Stripe Tax is inactive; automatic tax is not charged")
    return stripe.checkout.Session.create(**kwargs)


def normalized_origin(value: str) -> str:
    try:
        u = urlparse(value)
        if (not u.hostname or u.username or u.password or u.path not in ("", "/") or
                u.query or u.fragment or any(ch.isspace() for ch in value) or "\\" in value):
            return ""
        if u.scheme != "https" and not (u.scheme == "http" and not os.environ.get("VERCEL_ENV") and
                                        u.hostname in {"localhost", "127.0.0.1", "::1"}):
            return ""
        host = f"[{u.hostname}]" if ":" in u.hostname else u.hostname
        port = u.port
        if port is None or (u.scheme, port) in {("http", 80), ("https", 443)}:
            return f"{u.scheme}://{host}"
        return f"{u.scheme}://{host}:{port}"
    except ValueError:
        return ""


def checkout_origin(value: str, request: Request) -> str:
    origin = normalized_origin(value)
    configured = {normalized_origin(v.strip()) for v in os.environ.get("CORS_ORIGINS", "").split(",")}
    direct = normalized_origin(f"{request.url.scheme}://{request.url.netloc}")
    # Vercel terminates TLS at ingress even if ASGI receives an HTTP scheme.
    if os.environ.get("VERCEL_ENV"):
        direct = normalized_origin(f"https://{request.url.netloc}")
    if not origin or origin not in configured | {direct}:
        raise HTTPException(400, "Invalid origin_url")
    return origin


class CartLine(BaseModel):
    model_config = ConfigDict(extra="forbid")
    product_id: str = Field(min_length=1, max_length=128)
    size: str = Field(default="", max_length=80)
    color: str = Field(default="", max_length=80)
    quantity: int = Field(1, ge=1, le=50)


class CheckoutRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[CartLine] = Field(min_length=1, max_length=50)
    origin_url: str = Field(max_length=512)
    email: EmailStr | None = None
    discount_code: str | None = Field(default=None, max_length=80)
    discount_codes: list[str] = Field(default_factory=list, max_length=5)
    # Client-generated per checkout attempt; reused only when retrying the
    # same attempt so a network retry cannot create a second order/session.
    checkout_key: str | None = Field(default=None, pattern=r"^[A-Za-z0-9_-]{16,128}$")


class ClaimReq(BaseModel):
    visitor: str = Field(min_length=6, max_length=64)


@router.post("/game/claim")
async def claim_reward(req: ClaimReq, request: Request):
    g = (await get_settings())["game"]
    if not g["reward_enabled"]:
        raise HTTPException(403, "Rewards are switched off")
    rewards.require_verified_redemption_configuration()
    existing = await db.discount_codes.find_one({"visitor": req.visitor}, {"_id": 0})
    if existing:
        return {"code": existing["code"], "percent": existing["percent"], "expires_at": existing["expires_at"], "used": existing["used"]}
    ip = request.client.host if request.client else "?"
    day_ago = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
    if await db.discount_codes.count_documents({"ip": ip, "created_at": {"$gt": day_ago}}) >= 3:
        raise HTTPException(429, "Reward limit reached on this network today")
    doc = {"code": "BOSS-" + secrets.token_hex(8).upper(), "percent": int(g["reward_percent"]), "visitor": req.visitor, "ip": ip, "used": False,
           "created_at": now_iso(), "expires_at": (datetime.now(timezone.utc) + timedelta(days=int(g["reward_days_valid"]))).isoformat()}
    await db.discount_codes.insert_one(doc.copy())
    return {k: doc[k] for k in ("code", "percent", "expires_at", "used")}


def _is_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def validated_commerce(c: dict) -> str:
    """Fail closed on unconfigured commerce settings instead of charging a
    guessed currency/amount. EMBZ settles in AUD; prices and shipping in the
    catalog/settings are integer AUD cents once currency is set to aud."""
    cur = str(c.get("currency") or "").strip().lower()
    if cur != "aud":
        raise HTTPException(503, "Checkout is not configured for AUD payments yet")
    if not _is_int(c.get("shipping_flat_cents")) or c["shipping_flat_cents"] <= 0:
        raise HTTPException(503, "Checkout shipping is not configured yet")
    if not _is_int(c.get("free_shipping_threshold_cents")) or c["free_shipping_threshold_cents"] < 0:
        raise HTTPException(503, "Checkout shipping is not configured yet")
    if not _is_int(c.get("max_qty_per_item")) or c["max_qty_per_item"] < 1:
        raise HTTPException(503, "Checkout quantity limits are not configured yet")
    countries = c.get("shipping_countries")
    if (not isinstance(countries, list) or not countries or
            any(not isinstance(x, str) or len(x) != 2 or not x.isalpha() or x != x.upper() for x in countries)):
        raise HTTPException(503, "Checkout shipping countries are not configured yet")
    if not isinstance(c.get("allow_backorder"), bool):
        raise HTTPException(503, "Checkout stock settings are not configured yet")
    return cur


def checkout_fingerprint(req: CheckoutRequest, origin: str) -> str:
    payload = {
        "items": [line.model_dump() for line in req.items],
        "origin": origin,
        "email": (req.email or "").casefold(),
        "codes": sorted({code.strip().upper() for code in [*req.discount_codes, req.discount_code or ""] if code.strip()}),
    }
    return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()


async def existing_checkout(req: CheckoutRequest, fingerprint: str) -> dict | None:
    """Return the already-created session for a retried checkout attempt."""
    if not req.checkout_key:
        return None
    prior = await db.orders.find_one({"checkout_key": req.checkout_key}, {"_id": 0})
    if not prior:
        return None
    if prior.get("checkout_fingerprint") != fingerprint:
        raise HTTPException(409, "This checkout attempt was already used for a different cart")
    if prior.get("payment_status") in ("failed", "expired"):
        # Release the key so the buyer can start a fresh attempt.
        await db.orders.update_one({"id": prior["id"], "checkout_key": req.checkout_key},
                                   {"$set": {"checkout_key": f"{req.checkout_key}:{prior['id']}"}})
        return None
    if prior.get("session_id") and prior.get("checkout_url"):
        return {"checkout_url": prior["checkout_url"], "session_id": prior["session_id"]}
    raise HTTPException(409, "Checkout is already in progress, please wait a moment and retry")


@router.post("/checkout")
async def checkout(req: CheckoutRequest, request: Request):
    origin = checkout_origin(req.origin_url, request)
    if any(len(code) > 80 for code in req.discount_codes):
        raise HTTPException(400, "Invalid discount code")
    fingerprint = checkout_fingerprint(req, origin)
    if (prior := await existing_checkout(req, fingerprint)) is not None:
        return prior
    await rate_limit("checkout", request.client.host if request.client else "unknown", 20, database=db)
    stripe_ready()
    s = await get_settings()
    c = s["commerce"]
    cur = validated_commerce(c)
    max_stack = s["rewards"].get("max_stack_percent", 50)
    if not _is_int(max_stack) or not 0 <= max_stack <= 100:
        raise HTTPException(503, "Checkout discounts are not configured yet")
    items, line_items, wanted, wanted_size, wanted_variant = [], [], {}, {}, {}
    for line in req.items:
        q = line.quantity
        variant = (line.product_id, line.size, line.color)
        wanted_variant[variant] = wanted_variant.get(variant, 0) + q
        if wanted_variant[variant] > c["max_qty_per_item"]:
            raise HTTPException(400, "Quantity exceeds the limit for an item")
        wanted[line.product_id] = wanted.get(line.product_id, 0) + q
        wanted_size[(line.product_id, line.size)] = wanted_size.get((line.product_id, line.size), 0) + q
    for line in req.items:
        p = await db.products.find_one({"id": line.product_id, "status": "active"}, {"_id": 0})
        if not p:
            raise HTTPException(400, "A product in your cart is no longer available")
        if not _is_int(p.get("price_cents")) or p["price_cents"] < 50 or not _is_int(p.get("stock")) or p["stock"] < 0:
            raise HTTPException(503, "A product in your cart is not configured for checkout yet")
        qty = line.quantity
        sizes = p.get("sizes") or []
        colors = {v["name"] for v in p.get("colors") or []}
        if (sizes and line.size not in sizes) or (colors and line.color not in colors):
            raise HTTPException(400, "A product option in your cart is no longer available")
        if not c["allow_backorder"] and p["stock"] < wanted[p["id"]]:
            raise HTTPException(400, f"Only {p['stock']} left of {p['name']}")
        ss = p.get("size_stock") or {}
        if not c["allow_backorder"] and line.size in ss and ss[line.size] < wanted_size[(p["id"], line.size)]:
            raise HTTPException(400, f"Only {ss[line.size]} left of {p['name']} in size {line.size}")
        sku = lookup_variant(p.get("variant_map") or {}, line.size, line.color)
        if p.get("supplier") and not sku:
            raise HTTPException(400, f"{p['name']} isn't available in {' / '.join(x for x in (line.size, line.color) if x) or 'that option'}")
        items.append(OrderItem(product_id=p["id"], name=p["name"], size=line.size, color=line.color,
                               quantity=qty, unit_cents=p["price_cents"], image=(effective_images(p) or [""])[0],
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
    for code in codes:
        if code.get("email") and (not req.email or code["email"].casefold() != req.email.casefold()):
            raise HTTPException(400, "A discount is not valid for this email")
    pct, credit, shipping = rewards.price_codes(codes, subtotal, shipping, max_stack)
    discount = min(max(0, subtotal - 50), round(subtotal * pct / 100) + credit)
    order = Order(items=items, subtotal_cents=subtotal, shipping_cents=shipping, total_cents=subtotal + shipping - discount, currency=cur,
                  discount_code=" + ".join(d["code"] for d in codes), discount_codes=[d["code"] for d in codes], discount_cents=discount)
    order.track_url = f"{origin}/track/{order.track_token}"
    order.checkout_key = req.checkout_key or ""
    order.checkout_fingerprint = fingerprint if req.checkout_key else ""
    kwargs = dict(
        mode="payment", line_items=line_items,
        success_url=f"{origin}/payment/success?session_id={{CHECKOUT_SESSION_ID}}",
        cancel_url=f"{origin}/payment/cancel",
        shipping_address_collection={"allowed_countries": c["shipping_countries"]},
        shipping_options=[{"shipping_rate_data": {"type": "fixed_amount", "display_name": "Free shipping" if not shipping else "Standard shipping",
                                                  "fixed_amount": {"amount": shipping, "currency": cur}}}],
        metadata={"order_id": order.id}, idempotency_key=f"checkout-{order.id}")
    if codes:
        kwargs["expires_at"] = int((datetime.now(timezone.utc) + timedelta(minutes=31)).timestamp())
    if c.get("collect_phone"):
        kwargs["phone_number_collection"] = {"enabled": True}
    if req.email:
        kwargs["customer_email"] = req.email
    # Store the order first so a webhook can recover a session if the request
    # stops after Stripe accepted it but before linking its session ID.
    try:
        await db.orders.insert_one({**order.to_mongo(), "allow_backorder": c["allow_backorder"]})
    except Exception as exc:
        # Unique checkout_key index: a concurrent retry of the same attempt
        # resolves to the first order/session instead of a duplicate.
        if req.checkout_key and type(exc).__name__ == "DuplicateKeyError":
            if (prior := await existing_checkout(req, fingerprint)) is not None:
                return prior
        raise
    session_started = False
    expires_at = kwargs.get("expires_at")
    try:
        if codes:
            await rewards.reserve_codes(codes, order.id)
            hold = datetime.fromtimestamp(expires_at, timezone.utc) + timedelta(minutes=5)
            await db.discount_codes.update_many({"reserved_order": order.id, "used": False},
                                               {"$set": {"reserved_until": hold.isoformat()}})
        if discount:
            coupon = await run_in_threadpool(stripe.Coupon.create, amount_off=discount, currency=cur, duration="once", max_redemptions=1,
                                             name="EMBZ checkout reward", redeem_by=expires_at,
                                             idempotency_key=f"coupon-{order.id}")
            kwargs["discounts"] = [{"coupon": coupon.id}]
        session_started = True
        session = await run_in_threadpool(create_session, kwargs)
    except (HTTPException, stripe.StripeError) as exc:
        # A network failure during Session.create is ambiguous; do not release
        # reservations or invalidate the order until its session could expire.
        if not session_started:
            await db.discount_codes.update_many({"reserved_order": order.id, "used": False},
                                               {"$unset": {"reserved_order": "", "reserved_until": ""}})
            await db.orders.update_one({"id": order.id, "payment_status": "pending"},
                                       {"$set": {"payment_status": "failed", "status": "failed"}})
        if isinstance(exc, HTTPException):
            raise
        logger.warning("Stripe checkout failed (%s)", type(exc).__name__)
        raise HTTPException(502, "Payment provider unavailable, please try again")
    await db.orders.update_one({"id": order.id}, {"$set": {"session_id": session.id, "checkout_url": session.url}})
    try:
        await db.events.insert_one({"type": "checkout_start", "order_id": order.id, "at": now_iso()})
    except Exception:
        logger.warning("Could not record checkout analytics")
    return {"checkout_url": session.url, "session_id": session.id}


def payment_order_filter(sess: dict) -> dict:
    session_id = sess["id"]
    order_id = (sess.get("metadata") or {}).get("order_id")
    if not order_id:
        return {"session_id": session_id}
    return {"$or": [{"session_id": session_id}, {"id": order_id, "session_id": ""}]}


async def apply_paid_order(sess: dict, txn) -> dict | None:
    order = await db.orders.find_one(payment_order_filter(sess), {"_id": 0}, session=txn)
    if not order or order["payment_status"] not in OPEN:
        return order
    tax = (sess.get("total_details") or {}).get("amount_tax", 0) or 0
    total = sess.get("amount_total")
    expected = order["subtotal_cents"] + order["shipping_cents"] - order.get("discount_cents", 0)
    subtotal = sess.get("amount_subtotal")
    if (sess.get("currency") != order["currency"] or subtotal != order["subtotal_cents"] or
            not isinstance(total, int) or total not in (expected, expected + tax)):
        logger.error("Stripe totals did not reconcile for order %s", order["id"])
        raise HTTPException(409, "Paid session needs manual reconciliation")
    product_qty, size_qty = {}, {}
    for item in order["items"]:
        pid, size, qty = item["product_id"], item.get("size"), item["quantity"]
        product_qty[pid] = product_qty.get(pid, 0) + qty
        if size:
            size_qty.setdefault(pid, {})
            size_qty[pid][size] = size_qty[pid].get(size, 0) + qty
    allocations = []
    for pid, quantity in product_qty.items():
        p = await db.products.find_one({"id": pid}, {"stock": 1, "size_stock": 1}, session=txn)
        if not p:
            allocations = None
            break
        sizes = p.get("size_stock") or {}
        used = {size: qty for size, qty in size_qty.get(pid, {}).items() if size in sizes}
        if not order.get("allow_backorder") and (p.get("stock", 0) < quantity or any(sizes[size] < qty for size, qty in used.items())):
            allocations = None
            break
        updates = {"stock": max(0, p.get("stock", 0) - quantity)}
        if used:
            updates["size_stock"] = {size: max(0, count - used.get(size, 0)) for size, count in sizes.items()}
        allocations.append((pid, updates))
    for pid, updates in allocations or []:
        await db.products.update_one({"id": pid}, {"$set": updates}, session=txn)
    cd = sess.get("customer_details") or {}
    ship = (sess.get("collected_information") or {}).get("shipping_details") or sess.get("shipping_details") or {}
    address = dict(ship.get("address") or cd.get("address") or {})
    if cd.get("phone"):
        address["phone"] = cd["phone"]
    paid_fields = {
        "session_id": sess["id"], "status": "paid" if allocations is not None else "stock_review",
        "payment_status": "paid", "customer_email": cd.get("email") or "",
        "customer_name": cd.get("name") or ship.get("name") or "", "shipping_address": address,
        "stripe_payment_intent_id": sess.get("payment_intent"), "stock_applied": allocations is not None,
        "total_cents": total, "tax_cents": tax, "payment_effects_complete": allocations is None, "updated_at": now_iso(),
    }
    await db.orders.update_one({"id": order["id"]}, {"$set": paid_fields}, session=txn)
    order.update(paid_fields)
    codes = order.get("discount_codes") or ([order["discount_code"]] if order.get("discount_code") else [])
    if codes:
        await db.discount_codes.update_many(
            {"code": {"$in": codes}, "used": False, "reserved_order": order["id"]},
            {"$set": {"used": True, "used_at": now_iso(), "order_id": order["id"]}}, session=txn)
    return order


async def mark_paid(sess: dict) -> None:
    # MongoDB retries transient conflicts. The paid state, stock and reward
    # consumption commit atomically, even if Stripe repeats the event.
    async with await db.orders.database.client.start_session() as txn:
        order = await txn.with_transaction(lambda tx: apply_paid_order(sess, tx))
    if not order:
        # Verified event for an order we do not know: acknowledge so Stripe
        # stops retrying, but leave a reconcilable trace (session ID only).
        logger.error("Stripe paid session has no matching order (session %s)", sess.get("id"))
        return
    if order["payment_status"] != "paid" or not order.get("stock_applied"):
        return
    # Old completed rows have no effects flag: don't re-dispatch historical
    # fulfillment. New rows can retry from another verified Stripe delivery.
    if order.get("payment_effects_complete") is not False:
        return
    # No integration side effects in previews or from a test-mode payment.
    if sess.get("livemode") is True and os.environ.get("VERCEL_ENV") not in {"preview", "development"}:
        await rewards.issue_cashback(order)
        await pod_import.fulfill_all(order)
        await emailer.send_order_email(order["id"], "confirmation")
        await emailer.send_owner_order_alert(order["id"])
    await db.orders.update_one({"id": order["id"]}, {"$set": {"payment_effects_complete": True}})


@router.get("/payments/status/{session_id}")
async def payment_status(session_id: str):
    o = await db.orders.find_one({"session_id": session_id}, {"_id": 0})
    if not o:
        raise HTTPException(404, "Payment not found")
    # Read-only polling for the success page: visiting the return URL never
    # settles an order. Only a signature-verified Stripe webhook (mark_paid)
    # can move an order to paid, so an unpaid/cancelled session stays pending
    # here until Stripe reports otherwise through the webhook.
    return {"session_id": session_id, "status": o["status"], "payment_status": o["payment_status"], "number": o["number"],
            "track_token": o.get("track_token") if o["payment_status"] == "paid" else None,
            "total_cents": o["total_cents"], "currency": o["currency"],
            "items": [{k: i[k] for k in ("name", "size", "color", "quantity", "unit_cents")} for i in o["items"]]}


@router.post("/stripe/webhook")
async def stripe_webhook(request: Request):
    stripe_ready()
    payload = await request.body()
    if len(payload) > 1024 * 1024:
        raise HTTPException(413, "Webhook body too large")
    secret = os.environ.get("STRIPE_WEBHOOK_SECRET")
    if not secret:
        logger.error("Stripe webhook secret is not configured")
        raise HTTPException(503, "Webhook verification is not configured")
    try:
        event = stripe.Webhook.construct_event(payload, request.headers.get("stripe-signature", ""), secret)
    except (ValueError, KeyError, TypeError, stripe.SignatureVerificationError):
        raise HTTPException(400, "Invalid event")
    event = dict(event)
    obj, t = event["data"]["object"], event["type"]
    if bool(event.get("livemode")) != stripe.api_key.startswith(("sk_live_", "rk_live_")):
        raise HTTPException(400, "Webhook payment mode does not match this environment")
    if t in ("checkout.session.completed", "checkout.session.async_payment_succeeded"):
        if obj.get("payment_status") in PAID:
            await mark_paid(obj)
    elif t in ("checkout.session.async_payment_failed", "checkout.session.expired"):
        state = "failed" if t.endswith("failed") else "expired"
        # A late expiration/failure must not overwrite paid/refunded states.
        order = await db.orders.find_one_and_update(
            {**payment_order_filter(obj), "payment_status": "pending"},
            {"$set": {"status": state, "payment_status": state, "updated_at": now_iso()}})
        if not order:
            logger.warning("Stripe %s event has no matching pending order (session %s)", t, obj.get("id"))
        if order and state == "expired":
            await db.discount_codes.update_many({"reserved_order": order["id"], "used": False},
                                               {"$unset": {"reserved_order": "", "reserved_until": ""}})
    elif t == "charge.refunded" and obj.get("payment_intent"):
        state = "refunded" if obj.get("refunded") else "partially_refunded"
        await db.orders.update_one({"stripe_payment_intent_id": obj["payment_intent"],
                                    "payment_status": {"$in": ["paid", "partially_refunded"]}},
                                   {"$set": {"status": state, "payment_status": state, "updated_at": now_iso()}})
    return {"received": True}


async def refund_order(order: dict) -> None:
    stripe_ready()
    if order.get("payment_status") not in {"paid", "partially_refunded"} or not order.get("stripe_payment_intent_id"):
        raise HTTPException(400, "Order has no captured payment")
    try:
        await run_in_threadpool(stripe.Refund.create, payment_intent=order["stripe_payment_intent_id"],
                                idempotency_key=f"refund-{order['id']}")
    except stripe.StripeError as exc:
        logger.warning("Stripe refund failed (%s)", type(exc).__name__)
        raise HTTPException(502, "Stripe did not confirm the refund") from None
