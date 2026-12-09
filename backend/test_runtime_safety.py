import asyncio
import io
from types import SimpleNamespace
from unittest.mock import AsyncMock

from fastapi.testclient import TestClient
from PIL import Image
from pytest import raises

import core
import jobs
import server
import settings_store
import storage


def test_import_health_and_auth_are_safe_without_environment(monkeypatch):
    monkeypatch.delenv("MONGO_URL", raising=False)
    monkeypatch.delenv("DB_NAME", raising=False)
    monkeypatch.delenv("ADMIN_ACCESS_CODE", raising=False)
    with TestClient(server.app) as api:
        alive = api.get("/api/health")
        assert alive.status_code == 200 and alive.json() == {"ok": True}
        assert alive.headers["cache-control"] == "no-store"
        assert alive.headers["x-content-type-options"] == "nosniff"
        assert api.get("/api/health/ready").status_code == 503
        assert api.get("/api/admin/me").status_code == 401
        assert api.post("/api/admin/login", json={"code": "valid shape"}).status_code == 503
        invalid = api.post("/api/admin/login", json={"code": {"sensitive": "pretend input"}})
        assert invalid.status_code == 422 and "pretend input" not in invalid.text
        assert "Access-Control-Allow-Origin" not in api.get(
            "/api/health", headers={"Origin": "https://unauthorized.example"}
        ).headers


def test_readiness_and_unhandled_exception_redaction(monkeypatch, caplog):
    monkeypatch.setattr(server.db, "ping", AsyncMock(return_value={"ok": 1}))
    with TestClient(server.app) as api:
        assert api.get("/api/health/ready").status_code == 200
        monkeypatch.setattr(server.db, "ping", AsyncMock(side_effect=ValueError("pretend secret")))
        response = api.get("/api/health/ready")
        assert response.status_code == 500
        assert "pretend secret" not in response.text and "pretend secret" not in caplog.text


def test_admin_gate_blocks_attempts_and_stores_hashed_sessions(monkeypatch):
    counts = iter([1, 1, 9])  # client failure, global failure, client locked
    attempts = AsyncMock(side_effect=lambda *a, **k: {"attempts": next(counts)})
    sessions = SimpleNamespace(insert_one=AsyncMock(), find_one=AsyncMock(
        return_value={"expires_at": "9999-01-01T00:00:00+00:00"}))
    monkeypatch.setenv("ADMIN_ACCESS_CODE", "local-test-only")
    monkeypatch.setattr(core, "db", SimpleNamespace(
        admin_login_attempts=SimpleNamespace(find_one_and_update=attempts, delete_one=AsyncMock()),
        admin_sessions=sessions,
    ))
    with raises(server.HTTPException) as invalid:
        asyncio.run(core.check_code("wrong", "127.0.0.1"))
    assert invalid.value.status_code == 401
    with raises(server.HTTPException) as limited:
        asyncio.run(core.check_code("local-test-only", "127.0.0.1"))
    assert limited.value.status_code == 429
    token = asyncio.run(core.create_admin_session())
    stored = sessions.insert_one.call_args.args[0]["token"]
    assert stored.startswith("sha256:") and token not in stored
    assert asyncio.run(core.require_admin(token))
    with raises(server.HTTPException):
        asyncio.run(core.require_admin(stored))


def test_file_validation_and_storage_path(monkeypatch):
    image = io.BytesIO()
    Image.new("RGB", (4, 4)).save(image, "PNG")
    server.verify_image(image.getvalue(), "png")
    for raw, extension in ((image.getvalue(), "jpg"), (b"not an image", "png")):
        with raises(server.HTTPException):
            server.verify_image(raw, extension)
    monkeypatch.setenv("VERCEL", "1")
    assert storage.upload_limit() == 4 * 1024 * 1024
    with raises(ValueError):
        storage.object_url(f"{storage.APP_NAME}/products/../other.png")
    assert storage.object_url(f"{storage.APP_NAME}/products/image.png").endswith("/products/image.png")


def test_serverless_job_awaits_result_before_returning(monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    collection = SimpleNamespace(insert_one=AsyncMock(), update_one=AsyncMock())
    monkeypatch.setattr(jobs, "db", SimpleNamespace(ai_jobs=collection))
    work = AsyncMock(return_value={"created": True})
    job = asyncio.run(jobs.start_job("smoke-test", work))
    assert work.call_args.args == (job,)
    collection.update_one.assert_awaited_once()
    assert collection.update_one.call_args.args[1]["$set"]["status"] == "done"


def test_settings_views_redact_provider_keys():
    settings = settings_store.merge(settings_store.DEFAULT_SETTINGS, {
        "ai": {"custom_api_key": "test-secret-key"},
        "pod": {"printify": {"api_key": "test-pod-key"}},
        "brand": {"unknown_internal_field": "non-public metadata"},
    })
    public = settings_store.public_view(settings)
    admin = settings_store.admin_view(settings)
    assert "ai" not in public and "pod" not in public and "unknown_internal_field" not in public["brand"]
    assert admin["ai"]["custom_api_key"] == "••••"
    assert admin["pod"]["printify"]["api_key"] == "••••"


def test_admin_login_success_resets_counter(monkeypatch):
    attempts = AsyncMock(return_value={"attempts": 3})
    delete = AsyncMock()
    monkeypatch.setenv("ADMIN_ACCESS_CODE", "local-test-only")
    monkeypatch.setattr(core, "db", SimpleNamespace(
        admin_login_attempts=SimpleNamespace(find_one_and_update=attempts, delete_one=delete)))
    asyncio.run(core.check_code("local-test-only", "127.0.0.1"))
    delete.assert_awaited_once()
    assert delete.call_args.args[0]["_id"] != "global"


def test_rate_limit_blocks_over_limit(monkeypatch):
    counts = iter([1, 2, 3])
    bump = AsyncMock(side_effect=lambda *a, **k: {"attempts": next(counts)})
    monkeypatch.setattr(core, "db", SimpleNamespace(
        rate_limits=SimpleNamespace(find_one_and_update=bump)))
    asyncio.run(core.rate_limit("track", "127.0.0.1", 2))
    asyncio.run(core.rate_limit("track", "127.0.0.1", 2))
    with raises(server.HTTPException) as limited:
        asyncio.run(core.rate_limit("track", "127.0.0.1", 2))
    assert limited.value.status_code == 429
