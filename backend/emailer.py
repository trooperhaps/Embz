import logging
import os
import re
from html import escape

import httpx
from fastapi import HTTPException

from core import db, now_iso
from email_guard import _assert_safe_email
from settings_store import get_settings

logger = logging.getLogger(__name__)
EMAIL_BASE = (os.environ.get("INTEGRATION_PROXY_URL") or "").strip() or "https://integrations.emergentagent.com"
BILLING_CODES = ("insufficient_credits", "integration_disabled", "daily_limit_reached")


def money(c: int, cur: str) -> str:
    return f"{c / 100:,.2f} {cur.upper()}"


def _clean_name(name: str) -> str:
    return re.sub(r"[<>\r\n]", "", name or "")[:60].strip() or "Store"


def parse_from_address(raw: str | None, fallback_name: str = "Store") -> tuple[str, str] | None:
    """Parse EMBZ_EMAIL_FROM: 'EMBZ <hello@example.com>' or a bare address."""
    value = (raw or "").strip()
    if not value:
        return None
    match = re.fullmatch(r"(?:([^<>]+?)\s*)?<([^<>\s]+@[^<>\s]+\.[^<>\s]+)>", value)
    if match:
        return _clean_name(match.group(1) or fallback_name), match.group(2).lower()
    if re.fullmatch(r"[^<>\s]+@[^<>\s]+\.[^<>\s]+", value):
        return _clean_name(fallback_name), value.lower()
    return None


def email_provider() -> str | None:
    """First configured provider wins: Resend, then Brevo, then Emergent.

    Resend/Brevo also require a verified EMBZ_EMAIL_FROM sender; a key
    without one is *not* configured, so we never fake a send.
    """
    if os.environ.get("RESEND_API_KEY") and parse_from_address(os.environ.get("EMBZ_EMAIL_FROM")):
        return "resend"
    if os.environ.get("BREVO_API_KEY") and parse_from_address(os.environ.get("EMBZ_EMAIL_FROM")):
        return "brevo"
    if os.environ.get("EMERGENT_EMAIL_KEY"):
        return "emergent"
    return None


def email_configured() -> bool:
    return email_provider() is not None


def email_status() -> dict:
    provider = email_provider()
    return {
        "configured": provider is not None,
        "provider": provider,
        "from_configured": parse_from_address(os.environ.get("EMBZ_EMAIL_FROM")) is not None,
        "environment_blocked": os.environ.get("VERCEL_ENV") in {"preview", "development"},
    }


async def send_email(*, to: list[str], subject: str, html: str, from_name: str, reply_to: str | None = None,
                     idempotency_key: str | None = None, text: str | None = None,
                     headers: dict[str, str] | None = None) -> str:
    if os.environ.get("VERCEL_ENV") in {"preview", "development"}:
        raise HTTPException(503, "Outbound email disabled in this environment")
    _assert_safe_email(subject, html)
    provider = email_provider()
    if not provider:
        raise HTTPException(503, "Email is not configured yet — set RESEND_API_KEY or BREVO_API_KEY plus EMBZ_EMAIL_FROM")
    sender = parse_from_address(os.environ.get("EMBZ_EMAIL_FROM"), from_name)
    clean_headers = {str(k): str(v) for k, v in (headers or {}).items()
                     if re.fullmatch(r"[A-Za-z0-9-]+", str(k)) and "\r" not in str(v) and "\n" not in str(v)}
    if provider == "resend":
        url = "https://api.resend.com/emails"
        req_headers = {"Authorization": f"Bearer {os.environ['RESEND_API_KEY']}"}
        if idempotency_key:
            req_headers["Idempotency-Key"] = idempotency_key[:256]
        payload = {"from": f"{sender[0]} <{sender[1]}>", "to": to, "subject": subject, "html": html}
        if text:
            payload["text"] = text
        if reply_to:
            payload["reply_to"] = reply_to
        if clean_headers:
            payload["headers"] = clean_headers
    elif provider == "brevo":
        url = "https://api.brevo.com/v3/smtp/email"
        req_headers = {"api-key": os.environ["BREVO_API_KEY"], "accept": "application/json"}
        payload = {"sender": {"name": sender[0], "email": sender[1]},
                   "to": [{"email": addr} for addr in to], "subject": subject, "htmlContent": html}
        if text:
            payload["textContent"] = text
        if reply_to:
            payload["replyTo"] = {"email": reply_to}
        merged = dict(clean_headers)
        if idempotency_key:
            merged.setdefault("X-Idempotency-Key", idempotency_key[:256])
        if merged:
            payload["headers"] = merged
    else:  # emergent (legacy proxy; no custom headers / from address support)
        url = f"{EMAIL_BASE.rstrip('/')}/api/v1/email/send"
        req_headers = {"X-Email-Key": os.environ["EMERGENT_EMAIL_KEY"]}
        payload = {"to": to, "subject": subject, "html": html, "from_name": _clean_name(from_name)}
        if reply_to:
            payload["contact_email"] = reply_to
        if idempotency_key:
            payload["idempotency_key"] = idempotency_key
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            resp = await client.post(url, headers=req_headers, json=payload)
    except httpx.HTTPError:
        raise HTTPException(502, "Email provider unreachable") from None
    try:
        body = resp.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    if resp.status_code in (200, 201, 202):
        return str(body.get("id") or body.get("messageId") or "")
    if body.get("code") in BILLING_CODES:
        logger.warning("Outbound email temporarily paused by provider")
        raise HTTPException(503, "Email is temporarily unavailable")
    if resp.status_code in (400, 422):
        raise HTTPException(422, "This email could not be sent")
    if resp.status_code == 429:
        raise HTTPException(429, "Too many emails, try again in a few minutes")
    logger.error("Email provider %s failed (status %d)", provider, resp.status_code)
    raise HTTPException(502, "Failed to send email")


def _shell(brand: str, accent: str, title: str, inner: str) -> str:
    b = escape(brand)
    return (f'<table role="presentation" width="100%" style="background:#08080A"><tr><td align="center" style="padding:32px 12px">'
            f'<table role="presentation" width="560" style="max-width:560px;background:#111114;border:1px solid #262630;font-family:Arial,sans-serif;color:#F5F5F7">'
            f'<tr><td style="padding:24px 28px;border-bottom:3px solid {escape(accent)}"><span style="font-size:26px;font-weight:900;letter-spacing:1px">{b}</span></td></tr>'
            f'<tr><td style="padding:28px"><h1 style="margin:0 0 12px;font-size:28px;text-transform:uppercase">{escape(title)}</h1>{inner}</td></tr>'
            f'<tr><td style="padding:18px 28px;font-size:11px;color:#71717A;border-top:1px solid #262630">Sent by {b} about your order. '
            f'We never ask for your password or card details by email.</td></tr></table></td></tr></table>')


def _items_table(order: dict) -> str:
    cur = order["currency"]
    rows = "".join(
        f'<tr><td style="padding:8px 0;border-bottom:1px solid #262630">{i["quantity"]} × {escape(i["name"])}'
        f'<span style="color:#A1A1AA"> {escape(" / ".join(x for x in (i.get("size"), i.get("color")) if x))}</span></td>'
        f'<td align="right" style="padding:8px 0;border-bottom:1px solid #262630">{money(i["unit_cents"] * i["quantity"], cur)}</td></tr>'
        for i in order["items"])
    extra = f'<tr><td style="padding:6px 0;color:#FFB800">Code {escape(order["discount_code"])}</td><td align="right" style="color:#FFB800">−{money(order.get("discount_cents", 0), cur)}</td></tr>' if order.get("discount_code") else ""
    return (f'<table role="presentation" width="100%" style="font-size:14px;color:#F5F5F7">{rows}'
            f'<tr><td style="padding:6px 0;color:#A1A1AA">Shipping</td><td align="right" style="color:#A1A1AA">{money(order["shipping_cents"], cur)}</td></tr>{extra}'
            f'<tr><td style="padding:10px 0;font-weight:bold">Total paid</td><td align="right" style="font-weight:bold">{money(order["total_cents"], cur)}</td></tr></table>')


def _button(url: str, label: str, accent: str) -> str:
    return (f'<p style="margin:24px 0 0"><a href="{escape(url)}" style="display:inline-block;background:{escape(accent)};color:#08080A;'
            f'padding:14px 22px;font-weight:900;text-decoration:none;text-transform:uppercase;letter-spacing:1px">{escape(label)}</a></p>')


async def send_order_email(order_id: str, kind: str) -> None:
    """kind: 'confirmation' | 'shipped'. Sends at most once per order and kind."""
    if kind not in {"confirmation", "shipped"}:
        raise ValueError("Unknown order email")
    flag = f"email_{kind}_sent"
    o = await db.orders.find_one({"id": order_id}, {"_id": 0})
    if not o or not o.get("customer_email") or o.get(flag) or not o.get("track_url", "").startswith("https://"):
        return
    s = await get_settings()
    if not s["notifications"].get(f"customer_{kind}_email", True):
        return
    brand, accent = s["brand"]["name"], s["theme"]["accent"]
    name = escape((o.get("customer_name") or "there").split(" ")[0])
    if kind == "confirmation":
        subject = f"Your {brand} order {o['number']} is confirmed"
        inner = (f'<p style="font-size:15px;color:#D4D4D8">Hi {name}, it\'s yours. Order <strong>{escape(o["number"])}</strong> is locked in and being prepared.</p>'
                 f'{_items_table(o)}{_button(o["track_url"], "Track your order", accent)}')
        title = "Order confirmed"
    else:
        subject = f"Your {brand} order {o['number']} has shipped"
        tn = f'<p style="color:#D4D4D8">Tracking number: <strong>{escape(o.get("tracking_number") or "")}</strong></p>' if o.get("tracking_number") else ""
        inner = (f'<p style="font-size:15px;color:#D4D4D8">Hi {name}, your order <strong>{escape(o["number"])}</strong> is on the move.</p>{tn}'
                 f'{_button(o["track_url"], "Track your package", accent)}')
        title = "It's on the way"
    try:
        await send_email(to=[o["customer_email"]], subject=subject, html=_shell(brand, accent, title, inner), from_name=brand,
                         reply_to=s["brand"].get("support_email") or None, idempotency_key=f"order-{kind}-{o['id']}")
        await db.orders.update_one({"id": order_id}, {"$set": {flag: True, f"{flag}_at": now_iso()}})
    except (HTTPException, ValueError) as e:
        logger.warning("Order %s email for %s failed", kind, o["number"])
        await db.orders.update_one({"id": order_id}, {"$set": {f"email_{kind}_error": str(getattr(e, "detail", e))[:200]}})


async def send_owner_order_alert(order_id: str) -> None:
    """Email the store owner once per paid order, if configured.

    No-ops when notifications.order_email is unset or email is not
    configured. The claim flag is set atomically before sending; on
    failure it is cleared (with the error recorded) so a later verified
    webhook redelivery can retry.
    """
    if os.environ.get("VERCEL_ENV") in {"preview", "development"} or not email_configured():
        return
    s = await get_settings()
    to = str((s.get("notifications") or {}).get("order_email") or "").strip()
    if not to:
        return
    claim = await db.orders.update_one(
        {"id": order_id, "email_owner_alert_sent": {"$ne": True}},
        {"$set": {"email_owner_alert_sent": True, "email_owner_alert_sent_at": now_iso()}})
    if not claim.modified_count:
        return
    o = await db.orders.find_one({"id": order_id}, {"_id": 0})
    if not o:
        return
    brand, accent = s["brand"]["name"], s["theme"]["accent"]
    inner = (f'<p style="font-size:15px;color:#D4D4D8">New paid order <strong>{escape(o["number"])}</strong>'
             f' from {escape(o.get("customer_email") or "a customer")}.</p>{_items_table(o)}')
    try:
        await send_email(to=[to], subject=f"New {brand} order {o['number']}", from_name=brand,
                         html=_shell(brand, accent, "New order", inner),
                         idempotency_key=f"order-owner-alert-{o['id']}")
    except (HTTPException, ValueError) as e:
        logger.warning("Owner order alert for %s failed", o["number"])
        await db.orders.update_one({"id": order_id}, {"$set": {
            "email_owner_alert_sent": False,
            "email_owner_alert_error": str(getattr(e, "detail", e))[:200]}})
