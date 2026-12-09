import asyncio
import hmac
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi import FastAPI, HTTPException, Request
from fastapi.testclient import TestClient
import pytest

import emailer
import mailchimp
import payments
import printful


def run(coroutine):
    return asyncio.run(coroutine)


def test_checkout_origin_rejects_untrusted_forwarding_and_non_origin(monkeypatch):
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    monkeypatch.setenv("CORS_ORIGINS", "http://localhost:3000")
    request = Request({
        "type": "http", "scheme": "https", "path": "/api/checkout",
        "headers": [(b"host", b"store.example"), (b"x-forwarded-host", b"untrusted.example")],
    })
    assert payments.checkout_origin("https://store.example/", request) == "https://store.example"
    assert payments.checkout_origin("http://localhost:3000", request) == "http://localhost:3000"
    for value in ("https://untrusted.example", "https://store.example/path",
                  "https://user@store.example", "javascript://store.example", "https://store.example:8443"):
        with pytest.raises(HTTPException) as raised:
            payments.checkout_origin(value, request)
        assert raised.value.status_code == 400


def test_preview_rejects_live_stripe_keys_and_outbound_calls(monkeypatch):
    monkeypatch.setenv("VERCEL_ENV", "preview")
    monkeypatch.setenv("STRIPE_SECRET_KEY", "sk_live_not_a_credential")
    for operation in (
        payments.stripe_ready,
        lambda: run(printful.pf("POST", "/orders")),
        lambda: run(mailchimp.mc("POST", "/3.0/campaigns/example/actions/send")),
        lambda: run(emailer.send_email(to=[], subject="test", html="test", from_name="test")),
    ):
        with pytest.raises(HTTPException) as raised:
            operation()
        assert raised.value.status_code == 503


def test_stripe_verified_webhook_rejects_tampering(monkeypatch):
    monkeypatch.setenv("VERCEL_ENV", "preview")
    monkeypatch.setenv("STRIPE_SECRET_KEY", "sk_test_not_a_credential")
    secret = "webhook-signing-test-fixture"
    monkeypatch.setenv("STRIPE_WEBHOOK_SECRET", secret)
    mark = AsyncMock()
    monkeypatch.setattr(payments, "mark_paid", mark)
    app = FastAPI()
    app.include_router(payments.router)
    body = (b'{"id":"evt_fixture","object":"event","livemode":false,'
            b'"type":"checkout.session.completed","data":{"object":{"id":"cs_fixture","payment_status":"paid"}}}')
    ts = str(int(time.time()))
    digest = hmac.digest(secret.encode(), ts.encode() + b"." + body, "sha256").hex()
    headers = {"stripe-signature": f"t={ts},v1={digest}"}
    with TestClient(app) as client:
        assert client.post("/api/stripe/webhook", content=body + b" ", headers=headers).status_code == 400
        assert mark.await_count == 0
        assert client.post("/api/stripe/webhook", content=body, headers=headers).status_code == 200
        assert mark.await_count == 1


def payment_fixture(monkeypatch, *, stock, total=1500):
    order = {"id": "one", "payment_status": "pending", "currency": "aud", "discount_codes": ["PROMO"],
             "subtotal_cents": 1000, "shipping_cents": 600, "discount_cents": 100,
             "items": [{"product_id": "prod", "size": "S", "quantity": 1}]}
    stores = SimpleNamespace(
        orders=SimpleNamespace(find_one=AsyncMock(return_value=order), update_one=AsyncMock()),
        products=SimpleNamespace(find_one=AsyncMock(return_value={"stock": stock, "size_stock": {"S": stock}}),
                                 update_one=AsyncMock()),
        discount_codes=SimpleNamespace(update_many=AsyncMock()),
        rate_limits=SimpleNamespace(find_one_and_update=AsyncMock(return_value={"attempts": 1})),
    )
    monkeypatch.setattr(payments, "db", stores)
    sess = {"id": "stripe-fixture", "currency": "aud", "amount_total": total, "amount_subtotal": 1000}
    return order, stores, sess


def test_paid_order_replay_does_not_decrement_twice(monkeypatch):
    order, stores, sess = payment_fixture(monkeypatch, stock=2)
    tx = object()
    for _ in range(2):
        assert run(payments.apply_paid_order(sess, tx))["payment_status"] == "paid"
    stores.products.update_one.assert_awaited_once_with(
        {"id": "prod"}, {"$set": {"stock": 1, "size_stock": {"S": 1}}}, session=tx
    )
    assert stores.discount_codes.update_many.await_count == 1
    assert order["stock_applied"] is True


def test_paid_order_without_stock_is_flagged_for_manual_review(monkeypatch):
    _, stores, sess = payment_fixture(monkeypatch, stock=0)
    order = run(payments.apply_paid_order(sess, object()))
    assert (order["payment_status"], order["status"], order["stock_applied"]) == ("paid", "stock_review", False)
    assert stores.products.update_one.await_count == 0


def test_stripe_totals_must_reconcile_before_updating_order(monkeypatch):
    _, stores, sess = payment_fixture(monkeypatch, stock=3, total=100)
    with pytest.raises(HTTPException) as raised:
        run(payments.apply_paid_order(sess, object()))
    assert raised.value.status_code == 409
    assert stores.products.update_one.await_count == stores.orders.update_one.await_count == 0


def test_printful_signing_uses_raw_body_and_hex_decoded_key():
    secret_hex = "0123456789abcdef" * 4
    body = b'{"type":"shipment_sent"}'
    sig = hmac.digest(bytes.fromhex(secret_hex), body, "sha256").hex()
    assert printful.check_webhook_signature(body, sig, secret_hex)
    assert not printful.check_webhook_signature(body + b" ", sig, secret_hex)
    assert not printful.check_webhook_signature(body, "", secret_hex)
    assert not printful.check_webhook_signature(body, "malformed", secret_hex)


def test_checkout_builds_provider_amounts_from_catalog_and_settings(monkeypatch):
    from copy import deepcopy
    from settings_store import DEFAULT_SETTINGS

    monkeypatch.setenv("VERCEL_ENV", "preview")
    monkeypatch.setenv("STRIPE_SECRET_KEY", "sk_test_not_a_credential")
    settings = deepcopy(DEFAULT_SETTINGS)
    settings["commerce"].update(currency="aud", shipping_flat_cents=800, free_shipping_threshold_cents=10000)
    monkeypatch.setattr(payments, "get_settings", AsyncMock(return_value=settings))
    monkeypatch.setattr(payments.rewards, "load_codes", AsyncMock(return_value=[{"code": "FIXTURE", "percent": 10}]))
    monkeypatch.setattr(payments.rewards, "reserve_codes", AsyncMock())
    store = SimpleNamespace(
        orders=SimpleNamespace(insert_one=AsyncMock(), update_one=AsyncMock()),
        products=SimpleNamespace(find_one=AsyncMock(return_value={
            "id": "prod", "name": "Sample", "price_cents": 2500, "stock": 5,
            "sizes": ["M"], "size_stock": {"M": 5}, "colors": [{"name": "Black"}],
        })),
        events=SimpleNamespace(insert_one=AsyncMock()),
        discount_codes=SimpleNamespace(update_many=AsyncMock()),
        rate_limits=SimpleNamespace(find_one_and_update=AsyncMock(return_value={"attempts": 1})),
    )
    monkeypatch.setattr(payments, "db", store)
    calls = []

    async def fake_provider(func, *args, **kwargs):
        calls.append((func, args, kwargs))
        if func == payments.stripe.Coupon.create:
            return SimpleNamespace(id="coupon-fixture")
        return SimpleNamespace(id="cs_fixture", url="https://checkout.stripe.com/fixture")

    monkeypatch.setattr(payments, "run_in_threadpool", fake_provider)
    request = Request({
        "type": "http", "scheme": "https", "path": "/api/checkout",
        "headers": [(b"host", b"store.example")],
    })
    cart = payments.CheckoutRequest(items=[{"product_id": "prod", "size": "M", "color": "Black", "quantity": 2}],
                                   origin_url="https://store.example", discount_codes=["FIXTURE"])
    assert run(payments.checkout(cart, request))["session_id"] == "cs_fixture"
    row = store.orders.insert_one.await_args.args[0]
    assert (row["subtotal_cents"], row["shipping_cents"], row["discount_cents"], row["total_cents"]) == (5000, 800, 500, 5300)
    assert calls[0][2]["amount_off"] == 500
    opts = calls[1][1][0]
    assert opts["line_items"][0]["price_data"]["unit_amount"] == 2500
    assert opts["shipping_options"][0]["shipping_rate_data"]["fixed_amount"]["amount"] == 800
    assert opts["discounts"] == [{"coupon": "coupon-fixture"}]
    assert opts["metadata"]["order_id"] == row["id"]


def test_printful_webhook_rejects_invalid_signature_without_updating_order(monkeypatch):
    monkeypatch.delenv("VERCEL_ENV", raising=False)
    monkeypatch.setenv("PRINTFUL_API_KEY", "not_a_credential")
    secret = "0123456789abcdef" * 4
    store = SimpleNamespace(
        settings=SimpleNamespace(find_one=AsyncMock(return_value={"public_key": "public-fixture", "secret_key": secret})),
        orders=SimpleNamespace(update_one=AsyncMock(), find_one=AsyncMock(return_value=None)),
    )
    monkeypatch.setattr(printful, "db", store)
    app = FastAPI()
    app.include_router(printful.public)
    body = (b'{"type":"shipment_sent","occurred_at":"2026-12-07T00:00:00Z","data":'
            b'{"order":{"id":7,"external_id":"ORDER-fixture"},"shipment":{"tracking_number":"fixture"}}}')
    digest = hmac.digest(bytes.fromhex(secret), body, "sha256").hex()
    headers = {"x-pf-webhook-signature": digest, "x-pf-webhook-public-key": "public-fixture"}
    with TestClient(app) as client:
        assert client.post("/api/printful/webhook", content=body + b" ", headers=headers).status_code == 401
        assert store.orders.update_one.await_count == 0
        assert client.post("/api/printful/webhook", content=body, headers=headers).status_code == 200
        assert store.orders.update_one.await_count == 1
        assert store.orders.update_one.await_args.args[0]["printful_order_id"] == 7


def test_mark_paid_uses_collection_client_transaction_without_test_side_effects(monkeypatch):
    _, stores, sess = payment_fixture(monkeypatch, stock=2)
    effects = AsyncMock()
    monkeypatch.setattr(payments.emailer, "send_order_email", effects)
    monkeypatch.setattr(payments.rewards, "issue_cashback", effects)
    monkeypatch.setattr(payments.pod_import, "fulfill_all", effects)

    class Transaction:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def with_transaction(self, work):
            return await work(self)

    start = AsyncMock(return_value=Transaction())
    stores.orders.database = SimpleNamespace(client=SimpleNamespace(start_session=start))
    run(payments.mark_paid(sess))
    start.assert_awaited_once()
    assert stores.products.update_one.await_count == 1
    assert not effects.await_count


def signed_webhook_client(monkeypatch, body: bytes):
    monkeypatch.setenv("VERCEL_ENV", "preview")
    monkeypatch.setenv("STRIPE_SECRET_KEY", "sk_test_not_a_credential")
    secret = "webhook-signing-test-fixture"
    monkeypatch.setenv("STRIPE_WEBHOOK_SECRET", secret)
    ts = str(int(time.time()))
    digest = hmac.digest(secret.encode(), ts.encode() + b"." + body, "sha256").hex()
    app = FastAPI()
    app.include_router(payments.router)
    return TestClient(app), {"stripe-signature": f"t={ts},v1={digest}"}


def checkout_harness(monkeypatch, *, currency="aud", product=None):
    from copy import deepcopy
    from settings_store import DEFAULT_SETTINGS

    monkeypatch.setenv("VERCEL_ENV", "preview")
    monkeypatch.setenv("STRIPE_SECRET_KEY", "sk_test_not_a_credential")
    settings = deepcopy(DEFAULT_SETTINGS)
    settings["commerce"].update(currency=currency, shipping_flat_cents=800, free_shipping_threshold_cents=10000)
    monkeypatch.setattr(payments, "get_settings", AsyncMock(return_value=settings))
    monkeypatch.setattr(payments.rewards, "load_codes", AsyncMock(return_value=[]))
    store = SimpleNamespace(
        orders=SimpleNamespace(insert_one=AsyncMock(), update_one=AsyncMock(), find_one=AsyncMock(return_value=None)),
        products=SimpleNamespace(find_one=AsyncMock(return_value=product if product is not None else {
            "id": "prod", "name": "Synthetic fixture", "price_cents": 2500, "stock": 5,
            "sizes": ["M"], "size_stock": {"M": 5}, "colors": [{"name": "Black"}],
        })),
        events=SimpleNamespace(insert_one=AsyncMock()),
        discount_codes=SimpleNamespace(update_many=AsyncMock()),
        rate_limits=SimpleNamespace(find_one_and_update=AsyncMock(return_value={"attempts": 1})),
    )
    monkeypatch.setattr(payments, "db", store)
    calls = []

    async def fake_provider(func, *args, **kwargs):
        calls.append((func, args, kwargs))
        return SimpleNamespace(id="cs_fixture", url="https://checkout.stripe.com/fixture")

    monkeypatch.setattr(payments, "run_in_threadpool", fake_provider)
    request = Request({"type": "http", "scheme": "https", "path": "/api/checkout",
                       "headers": [(b"host", b"store.example")]})
    return store, calls, request


def test_checkout_rejects_non_aud_currency_before_creating_order(monkeypatch):
    store, calls, request = checkout_harness(monkeypatch, currency="usd")
    cart = payments.CheckoutRequest(items=[{"product_id": "prod", "size": "M", "color": "Black", "quantity": 1}],
                                    origin_url="https://store.example")
    with pytest.raises(HTTPException) as raised:
        run(payments.checkout(cart, request))
    assert raised.value.status_code == 503
    store.orders.insert_one.assert_not_called()
    assert calls == []


def test_checkout_retry_with_same_key_returns_same_session(monkeypatch):
    store, calls, request = checkout_harness(monkeypatch)
    cart = payments.CheckoutRequest(items=[{"product_id": "prod", "size": "M", "color": "Black", "quantity": 1}],
                                    origin_url="https://store.example", checkout_key="attempt-fixture-0001")
    first = run(payments.checkout(cart, request))
    stored = {"id": "order-fixture", "payment_status": "pending", "session_id": "cs_fixture",
              "checkout_url": "https://checkout.stripe.com/fixture",
              "checkout_fingerprint": payments.checkout_fingerprint(cart, "https://store.example")}
    store.orders.find_one = AsyncMock(return_value=stored)
    assert run(payments.checkout(cart, request)) == first
    store.orders.insert_one.assert_awaited_once()
    assert len(calls) == 1
    opts = calls[0][1][0]
    assert opts["line_items"][0]["price_data"]["currency"] == "aud"
    assert opts["success_url"] == "https://store.example/payment/success?session_id={CHECKOUT_SESSION_ID}"
    assert opts["cancel_url"] == "https://store.example/payment/cancel"
    assert opts["idempotency_key"].startswith("checkout-")
    assert opts["metadata"]["order_id"]


def test_checkout_same_key_different_cart_conflicts(monkeypatch):
    store, calls, request = checkout_harness(monkeypatch)
    cart = payments.CheckoutRequest(items=[{"product_id": "prod", "size": "M", "color": "Black", "quantity": 2}],
                                    origin_url="https://store.example", checkout_key="attempt-fixture-0001")
    store.orders.find_one = AsyncMock(return_value={
        "id": "order-fixture", "payment_status": "pending", "session_id": "cs_fixture",
        "checkout_url": "https://checkout.stripe.com/fixture", "checkout_fingerprint": "different"})
    with pytest.raises(HTTPException) as raised:
        run(payments.checkout(cart, request))
    assert raised.value.status_code == 409
    store.orders.insert_one.assert_not_called()
    assert calls == []


def test_private_product_cannot_be_checked_out(monkeypatch):
    # A draft/private listing never matches the active-only catalog query.
    store, calls, request = checkout_harness(monkeypatch, product={})
    store.products.find_one = AsyncMock(return_value=None)
    cart = payments.CheckoutRequest(items=[{"product_id": "private-fixture", "quantity": 1}],
                                    origin_url="https://store.example")
    with pytest.raises(HTTPException) as raised:
        run(payments.checkout(cart, request))
    assert raised.value.status_code == 400
    assert store.products.find_one.await_args.args[0] == {"id": "private-fixture", "status": "active"}
    store.orders.insert_one.assert_not_called()
    assert calls == []


def test_payment_status_is_read_only_for_unpaid_session(monkeypatch):
    # Visiting the success URL without a verified webhook must not settle.
    order = {"id": "one", "status": "pending_payment", "payment_status": "pending", "number": "ORD-FIXTURE",
             "track_token": "fixture", "total_cents": 3300, "currency": "aud",
             "items": [{"name": "Synthetic", "size": "M", "color": "Black", "quantity": 1, "unit_cents": 2500}]}
    monkeypatch.setattr(payments, "db", SimpleNamespace(
        orders=SimpleNamespace(find_one=AsyncMock(return_value=order))))
    mark = AsyncMock(side_effect=AssertionError("Status polling must not settle payment"))
    monkeypatch.setattr(payments, "mark_paid", mark)
    result = run(payments.payment_status("cs_fixture"))
    assert result["payment_status"] == "pending"
    assert result["track_token"] is None
    mark.assert_not_called()


def test_signed_but_unpaid_completion_does_not_settle(monkeypatch):
    mark = AsyncMock()
    monkeypatch.setattr(payments, "mark_paid", mark)
    body = (b'{"id":"evt_fixture","object":"event","livemode":false,'
            b'"type":"checkout.session.completed","data":{"object":{"id":"cs_fixture","payment_status":"unpaid"}}}')
    client, headers = signed_webhook_client(monkeypatch, body)
    with client:
        assert client.post("/api/stripe/webhook", content=body, headers=headers).status_code == 200
    mark.assert_not_called()


def test_async_payment_failed_and_expired_never_mark_paid(monkeypatch):
    for event_type, state in (("checkout.session.async_payment_failed", "failed"),
                              ("checkout.session.expired", "expired")):
        mark = AsyncMock()
        monkeypatch.setattr(payments, "mark_paid", mark)
        orders = SimpleNamespace(find_one_and_update=AsyncMock(return_value={"id": "one"}))
        discounts = SimpleNamespace(update_many=AsyncMock())
        monkeypatch.setattr(payments, "db", SimpleNamespace(orders=orders, discount_codes=discounts))
        body = (f'{{"id":"evt_fixture","object":"event","livemode":false,"type":"{event_type}",'
                f'"data":{{"object":{{"id":"cs_fixture","payment_status":"unpaid",'
                f'"metadata":{{"order_id":"one"}}}}}}}}').encode()
        client, headers = signed_webhook_client(monkeypatch, body)
        with client:
            assert client.post("/api/stripe/webhook", content=body, headers=headers).status_code == 200
        mark.assert_not_called()
        update = orders.find_one_and_update.await_args.args[1]["$set"]
        assert update["payment_status"] == state
        assert discounts.update_many.await_count == (1 if state == "expired" else 0)


def test_currency_mismatch_must_reconcile_before_updating_order(monkeypatch):
    _, stores, sess = payment_fixture(monkeypatch, stock=3)
    sess["currency"] = "usd"
    with pytest.raises(HTTPException) as raised:
        run(payments.apply_paid_order(sess, object()))
    assert raised.value.status_code == 409
    assert stores.products.update_one.await_count == stores.orders.update_one.await_count == 0


class _Transaction:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *_):
        return False

    async def with_transaction(self, work):
        return await work(self)


def test_repeated_paid_event_does_not_repeat_effects(monkeypatch):
    _, stores, sess = payment_fixture(monkeypatch, stock=2)
    sess["livemode"] = False
    effects = AsyncMock()
    monkeypatch.setattr(payments.emailer, "send_order_email", effects)
    monkeypatch.setattr(payments.rewards, "issue_cashback", effects)
    monkeypatch.setattr(payments.pod_import, "fulfill_all", effects)
    stores.orders.database = SimpleNamespace(
        client=SimpleNamespace(start_session=AsyncMock(return_value=_Transaction())))
    run(payments.mark_paid(sess))
    run(payments.mark_paid(sess))
    stores.products.update_one.assert_awaited_once()
    effects.assert_not_called()


def test_paid_event_for_unknown_order_changes_nothing(monkeypatch):
    stores = SimpleNamespace(
        orders=SimpleNamespace(find_one=AsyncMock(return_value=None), update_one=AsyncMock()),
        products=SimpleNamespace(update_one=AsyncMock()),
        discount_codes=SimpleNamespace(update_many=AsyncMock()),
        rate_limits=SimpleNamespace(find_one_and_update=AsyncMock(return_value={"attempts": 1})),
    )
    stores.orders.database = SimpleNamespace(
        client=SimpleNamespace(start_session=AsyncMock(return_value=_Transaction())))
    monkeypatch.setattr(payments, "db", stores)
    run(payments.mark_paid({"id": "cs_unknown", "currency": "aud", "amount_total": 100,
                            "amount_subtotal": 100, "metadata": {"order_id": "missing"}}))
    stores.orders.update_one.assert_not_called()
    stores.products.update_one.assert_not_called()
