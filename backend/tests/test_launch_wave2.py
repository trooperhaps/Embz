import asyncio
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import emailer
import rewards
from core import Product, publish_errors
from settings_store import DEFAULT_SETTINGS, public_view, validate_settings


def run(coro):
    return asyncio.run(coro)


def settings():
    return deepcopy(DEFAULT_SETTINGS)


@pytest.mark.parametrize("mutate", [
    lambda c: c.update(currency="xxx"),
    lambda c: c.update(currency=123),
    lambda c: c.update(shipping_flat_cents=-1),
    lambda c: c.update(shipping_flat_cents=True),
    lambda c: c.update(free_shipping_threshold_cents="100"),
    lambda c: c.update(max_qty_per_item=0),
    lambda c: c.update(max_qty_per_item=100),
    lambda c: c.update(shipping_countries=[]),
    lambda c: c.update(shipping_countries=["AU", "AU"]),
    lambda c: c.update(shipping_countries=["au"]),
    lambda c: c.update(shipping_countries=["Australia"]),
    lambda c: c.update(allow_backorder="yes"),
])
def test_commerce_settings_validation_rejects_bad_values(mutate):
    s = settings()
    mutate(s["commerce"])
    with pytest.raises(HTTPException) as raised:
        validate_settings(s)
    assert raised.value.status_code == 400


def test_commerce_settings_validation_accepts_aud_au_and_normalises_currency():
    s = settings()
    s["commerce"].update(currency="AUD", shipping_flat_cents=1000,
                         free_shipping_threshold_cents=10000, shipping_countries=["AU"])
    validate_settings(s)
    assert s["commerce"]["currency"] == "aud"


def test_public_view_exposes_support_email_and_shipping_countries():
    view = public_view(settings())
    assert "support_email" in view["brand"]
    assert view["commerce"]["shipping_countries"] == ["AU"]


def complete_product(**overrides):
    p = {"name": "Tee", "price_cents": 5000, "compare_at_cents": 6000,
         "images": ["img.jpg"], "description": "Heavyweight tee",
         "sizes": ["M"], "colors": [{"name": "White"}], "supplier": "yoycol",
         "variant_map": {"M|White": "sku-1"}, "status": "draft"}
    p.update(overrides)
    return p


def test_publish_gate_accepts_complete_product():
    assert publish_errors(complete_product()) == []
    assert publish_errors(complete_product(sizes=[], no_size=True, supplier="",
                                           variant_map={})) == []


@pytest.mark.parametrize("overrides", [
    {"name": " "}, {"price_cents": 49}, {"compare_at_cents": 4999},
    {"images": []}, {"description": ""}, {"sizes": []},
    {"variant_map": {}}, {"variant_map": {"S|White": "sku"}},
])
def test_publish_gate_blocks_incomplete_product(overrides):
    assert publish_errors(complete_product(**overrides))


def test_product_status_enum_and_compare_at_validation():
    with pytest.raises(ValidationError):
        Product(name="Tee", price_cents=5000, status="live")
    with pytest.raises(ValidationError):
        Product(name="Tee", price_cents=5000, compare_at_cents=4000)
    assert Product(name="Tee", price_cents=5000, status="active").status == "active"


def test_reward_claim_gate_default_denies_client_score(monkeypatch):
    monkeypatch.delenv("ALLOW_UNVERIFIED_REWARD_CLAIMS", raising=False)
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    with pytest.raises(HTTPException) as raised:
        rewards.require_verified_redemption_configuration()
    assert raised.value.status_code == 503
    # Even with the flag, preview/development can never mint from client score.
    monkeypatch.setenv("ALLOW_UNVERIFIED_REWARD_CLAIMS", "true")
    monkeypatch.setenv("VERCEL_ENV", "preview")
    with pytest.raises(HTTPException):
        rewards.require_verified_redemption_configuration()


def owner_alert_fixture(monkeypatch, *, order_email="owner@example.com"):
    s = settings()
    s["notifications"]["order_email"] = order_email
    order = {"id": "o1", "number": "ORD-TEST", "customer_email": "buyer@example.com",
             "currency": "aud", "shipping_cents": 1000, "total_cents": 6000,
             "items": [{"quantity": 1, "name": "Tee", "size": "M", "color": "White",
                        "unit_cents": 5000}]}
    orders = SimpleNamespace(
        update_one=AsyncMock(return_value=SimpleNamespace(modified_count=1)),
        find_one=AsyncMock(return_value=order))
    monkeypatch.setattr(emailer, "db", SimpleNamespace(orders=orders))
    monkeypatch.setattr(emailer, "get_settings", AsyncMock(return_value=s))
    send = AsyncMock(return_value="msg-1")
    monkeypatch.setattr(emailer, "send_email", send)
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    monkeypatch.setenv("EMERGENT_EMAIL_KEY", "fixture-not-a-credential")
    return orders, send


def test_owner_order_alert_sends_once_with_claim(monkeypatch):
    orders, send = owner_alert_fixture(monkeypatch)
    run(emailer.send_owner_order_alert("o1"))
    send.assert_awaited_once()
    assert send.await_args.kwargs["to"] == ["owner@example.com"]
    assert send.await_args.kwargs["idempotency_key"] == "order-owner-alert-o1"
    claim_filter = orders.update_one.await_args_list[0].args[0]
    assert claim_filter == {"id": "o1", "email_owner_alert_sent": {"$ne": True}}


def test_owner_order_alert_noops_without_order_email(monkeypatch):
    orders, send = owner_alert_fixture(monkeypatch, order_email="")
    run(emailer.send_owner_order_alert("o1"))
    send.assert_not_awaited()
    orders.update_one.assert_not_awaited()
