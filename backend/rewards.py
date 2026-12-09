import logging
import os
import secrets
from datetime import timedelta
from html import escape

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field

import emailer
from core import db, now, now_iso
from emailer import money
from settings_store import get_settings

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api")


class RewardClaim(BaseModel):
    tier_id: str
    email: EmailStr
    visitor: str = Field(min_length=8, max_length=64)
    score: int = Field(ge=0)


def require_verified_redemption_configuration() -> None:
    # Gameplay tracks progress locally; it is not proof of an earned discount.
    if (os.getenv("ALLOW_UNVERIFIED_REWARD_CLAIMS") != "true"
            or os.getenv("VERCEL_ENV") in {"preview", "development"}):
        raise HTTPException(503, "Rewards redemption is temporarily unavailable")


@router.post("/rewards/claim")
async def claim(req: RewardClaim, request: Request):
    s = await get_settings()
    r = s["rewards"]
    if not r.get("enabled"):
        raise HTTPException(400, "The rewards shop is closed right now")
    require_verified_redemption_configuration()
    tier = next((t for t in r["tiers"] if t["id"] == req.tier_id), None)
    if not tier:
        raise HTTPException(404, "Unknown reward")
    if req.score < tier["xp"]:
        raise HTTPException(400, f"You need {tier['xp']} XP for this reward")
    email = req.email.lower()
    if await db.discount_codes.find_one({"email": email, "tier_id": tier["id"]}):
        raise HTTPException(400, "This email already claimed that reward")
    ip = request.client.host if request.client else ""
    day_ago = (now() - timedelta(days=1)).isoformat()
    if await db.discount_codes.count_documents({"ip": ip, "tier_id": {"$exists": True}, "created_at": {"$gt": day_ago}}) >= 5:
        raise HTTPException(429, "Too many rewards claimed from this network today")
    code = "XP-" + secrets.token_hex(8).upper()
    doc = {"code": code, "kind": tier["kind"], "percent": tier["value"] if tier["kind"] == "percent" else 0, "tier_id": tier["id"],
           "email": email, "visitor": req.visitor, "ip": ip, "used": False, "created_at": now_iso(),
           "expires_at": (now() + timedelta(days=int(r.get("days_valid", 30)))).isoformat()}
    await db.discount_codes.insert_one(doc.copy())
    brand = s["brand"]["name"]
    inner = (f'<p style="color:#A1A1AA">You traded {tier["xp"]:,} XP for <b style="color:#FFB800">{escape(tier["label"])}</b>.</p>'
             f'<p style="font-size:30px;font-weight:900;letter-spacing:4px;color:#FFB800">{code}</p>'
             f'<p style="color:#A1A1AA">Add it in your bag at checkout. It stacks with other codes up to {r["max_stack_percent"]}% off. '
             f'Valid until {doc["expires_at"][:10]}.</p>')
    try:
        await emailer.send_email(to=[email], subject=f"Your {brand} reward: {tier['label']}", from_name=brand,
                                 html=emailer._shell(brand, s["theme"]["accent"], "Reward unlocked", inner), idempotency_key=f"reward-{code}")
    except HTTPException as e:
        await db.discount_codes.update_one({"code": code}, {"$set": {"used": True, "void": True, "tier_id": None, "email": None}})
        raise HTTPException(e.status_code, f"Couldn't email your code: {e.detail}")
    return {"sent": True, "email": email, "tier": tier["id"], "xp": tier["xp"]}


async def load_codes(codes: list[str]) -> list[dict]:
    out = []
    for c in dict.fromkeys(x.strip().upper() for x in codes if x and x.strip()):
        d = await db.discount_codes.find_one({"code": c, "used": False, "expires_at": {"$gt": now_iso()}}, {"_id": 0})
        if not d:
            raise HTTPException(400, f"Code {c} is invalid, used or expired")
        out.append(d)
    return out


async def reserve_codes(docs: list[dict], order_id: str) -> None:
    t = now_iso()
    until = (now() + timedelta(minutes=31)).isoformat()
    for d in docs:
        ok = await db.discount_codes.update_one(
            {"code": d["code"], "used": False, "$or": [{"reserved_until": {"$exists": False}}, {"reserved_until": {"$lt": t}}, {"reserved_order": order_id}]},
            {"$set": {"reserved_order": order_id, "reserved_until": until}})
        if not ok.modified_count:
            raise HTTPException(409, f"Code {d['code']} is already being used in another checkout")


def price_codes(docs: list[dict], subtotal: int, shipping: int, max_pct: int) -> tuple[int, int, int]:
    """Returns (percent applied, credit applied, shipping) for stacked codes."""
    pct = max(0, min(max_pct, sum(max(0, d.get("percent", 0)) for d in docs if d.get("kind", "percent") == "percent")))
    if any(d.get("kind") == "free_shipping" for d in docs):
        shipping = 0
    after = subtotal - round(subtotal * pct / 100)
    credit = max(0, min(sum(max(0, d.get("amount_cents", 0)) for d in docs if d.get("kind") == "credit"), max(0, after - 50)))
    return pct, credit, shipping


@router.get("/discounts/{code}")
async def check_discount(code: str):
    try:
        docs = await load_codes([code])
    except HTTPException as exc:
        if exc.status_code != 400:
            raise
        docs = []
    if not docs:
        raise HTTPException(404, "Discount not available")
    d = docs[0]
    return {"code": d["code"], "kind": d.get("kind", "percent"), "percent": d.get("percent", 0),
            "amount_cents": d.get("amount_cents", 0), "requires_email": bool(d.get("email"))}


async def issue_cashback(order: dict) -> None:
    s = await get_settings()
    pct = s["rewards"].get("cashback_percent", 0)
    email = order.get("customer_email")
    if not s["rewards"].get("enabled") or pct <= 0 or not email:
        return
    amount = round((order["total_cents"] - order.get("shipping_cents", 0) - order.get("tax_cents", 0)) * pct / 100)
    if amount < 50:
        return
    code = "CASH-" + secrets.token_hex(8).upper()
    claim = await db.orders.update_one({"id": order["id"], "cashback_code": {"$exists": False}}, {"$set": {"cashback_code": code}})
    if not claim.modified_count:
        return
    await db.discount_codes.insert_one({"code": code, "kind": "credit", "percent": 0, "amount_cents": amount, "email": email.lower(),
                                        "order_id": order["id"], "used": False, "created_at": now_iso(),
                                        "expires_at": (now() + timedelta(days=90)).isoformat()})
    brand = s["brand"]["name"]
    inner = (f'<p style="color:#A1A1AA">Thanks for order {escape(order["number"])}. Here is {pct}% back as store credit for your next drop:</p>'
             f'<p style="font-size:30px;font-weight:900;letter-spacing:4px;color:#FFB800">{code}</p>'
             f'<p style="color:#A1A1AA">Worth {money(amount, order["currency"])}. Add it in your bag at checkout — valid 90 days.</p>')
    try:
        await emailer.send_email(to=[email], subject=f"{money(amount, order['currency'])} cashback from {brand}", from_name=brand,
                                 html=emailer._shell(brand, s["theme"]["accent"], "Cashback unlocked", inner), idempotency_key=f"cashback-{order['id']}")
    except HTTPException as e:
        logger.warning("cashback email failed for %s: %s", order["number"], e.detail)
