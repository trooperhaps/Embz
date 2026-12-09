from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import drops
import pod_import
import payments
import rewards


@pytest.fixture
def drop_client():
    app = FastAPI()
    app.include_router(drops.public)
    return TestClient(app)


def test_cron_requires_secret_and_awaits_work(monkeypatch, drop_client):
    launch = AsyncMock()
    monkeypatch.setattr(drops, "launch_due", launch)
    monkeypatch.setenv("CRON_SECRET", "test-only")
    assert drop_client.get("/api/cron/drops").status_code == 401
    assert drop_client.get("/api/cron/drops", headers={"Authorization": "Bearer test-only"}).json() == {"ok": True}
    launch.assert_awaited_once()


def test_drop_never_calls_campaign_provider_in_preview(monkeypatch):
    monkeypatch.setenv("VERCEL_ENV", "preview")
    make = AsyncMock(side_effect=AssertionError("Must not create a campaign"))
    send = AsyncMock(side_effect=AssertionError("Must not send a campaign"))
    monkeypatch.setattr(drops, "make_campaign", make)
    monkeypatch.setattr(drops, "send_campaign", send)
    import asyncio

    assert asyncio.run(drops.email_step({"email_mode": "send"}, {})) == "suppressed in preview"
    make.assert_not_called()
    send.assert_not_called()


def test_pod_submission_disabled_in_preview(monkeypatch):
    monkeypatch.setenv("VERCEL_ENV", "preview")
    app = FastAPI()
    app.dependency_overrides[pod_import.require_admin] = lambda: None
    app.include_router(pod_import.admin)
    assert TestClient(app).post("/api/admin/pod/send/yoycol/example").status_code == 403


def test_pod_submission_disabled_in_development(monkeypatch):
    monkeypatch.setenv("VERCEL_ENV", "development")
    app = FastAPI()
    app.dependency_overrides[pod_import.require_admin] = lambda: None
    app.include_router(pod_import.admin)
    assert TestClient(app).post("/api/admin/pod/send/yoycol/example").status_code == 403


def test_pod_auto_dispatch_is_default_off_even_when_connected(monkeypatch):
    import asyncio
    from types import SimpleNamespace

    monkeypatch.delenv("VERCEL_ENV", raising=False)
    monkeypatch.setattr(pod_import, "connected", lambda prov: True)
    monkeypatch.setattr(pod_import, "get_settings", AsyncMock(
        return_value={"pod": {"yoycol": {"enabled": False}, "merchize": {"enabled": False}}}))
    sender = AsyncMock(side_effect=AssertionError("Must not dispatch to supplier"))
    monkeypatch.setitem(pod_import.SENDERS, "yoycol", sender)
    claim = AsyncMock()
    monkeypatch.setattr(pod_import, "db", SimpleNamespace(orders=SimpleNamespace(update_one=claim)))
    order = {"id": "fixture", "items": [{"supplier": "yoycol", "supplier_sku": "sku|design"}]}
    asyncio.run(pod_import.send(order, "yoycol"))
    sender.assert_not_called()
    claim.assert_not_called()


def test_pod_auto_dispatch_blocked_in_development_even_when_enabled(monkeypatch):
    import asyncio

    monkeypatch.setenv("VERCEL_ENV", "development")
    monkeypatch.setattr(pod_import, "connected", lambda prov: True)
    sender = AsyncMock(side_effect=AssertionError("Must not dispatch to supplier"))
    monkeypatch.setitem(pod_import.SENDERS, "yoycol", sender)
    order = {"id": "fixture", "items": [{"supplier": "yoycol", "supplier_sku": "sku|design"}]}
    asyncio.run(pod_import.send(order, "yoycol"))
    sender.assert_not_called()


def test_reward_rejects_client_score_by_default(monkeypatch):
    monkeypatch.delenv("ALLOW_UNVERIFIED_REWARD_CLAIMS", raising=False)
    monkeypatch.setattr(rewards, "get_settings", AsyncMock(return_value={"rewards": {"enabled": True}}))
    app = FastAPI()
    app.include_router(rewards.router)
    response = TestClient(app).post("/api/rewards/claim", json={
        "tier_id": "test",
        "score": 100,
        "visitor": "test-only",
        "email": "shopper@example.com",
    })
    assert response.status_code == 503



def test_legacy_boss_codes_are_also_gated(monkeypatch):
    monkeypatch.delenv("ALLOW_UNVERIFIED_REWARD_CLAIMS", raising=False)
    monkeypatch.setattr(payments, "get_settings", AsyncMock(return_value={"game": {"reward_enabled": True}}))
    app = FastAPI()
    app.include_router(payments.router)
    assert TestClient(app).post("/api/game/claim", json={"visitor": "test-only"}).status_code == 503



def test_discount_response_does_not_expose_stored_email(monkeypatch):
    monkeypatch.setattr(rewards, "load_codes", AsyncMock(return_value=[{
        "code": "TEST", "email": "shopper@example.com", "kind": "credit", "amount_cents": 100,
    }]))
    app = FastAPI()
    app.include_router(rewards.router)
    response = TestClient(app).get("/api/discounts/TEST")
    assert response.json()["requires_email"] is True
    assert "shopper@" not in response.text
