import asyncio
import copy
import io
from types import SimpleNamespace

import pytest
from bson.objectid import ObjectId
from fastapi import HTTPException
from PIL import Image

import server


def run(coro):
    return asyncio.run(coro)


def matches(doc, query):
    for k, v in query.items():
        if k == "$or":
            if not any(matches(doc, c) for c in v):
                return False
        elif doc.get(k) != v:
            return False
    return True


class FakeCollection:
    def __init__(self, docs=None):
        self.docs = docs or []

    async def find_one(self, query, projection=None):
        for doc in self.docs:
            if matches(doc, query):
                return copy.deepcopy(doc)
        return None

    async def insert_one(self, doc):
        self.docs.append(copy.deepcopy(doc))
        return SimpleNamespace(inserted_id=doc.get("_id"))

    async def update_one(self, query, update, upsert=False):
        for doc in self.docs:
            if matches(doc, query):
                doc.update(copy.deepcopy(update.get("$set") or {}))
                return SimpleNamespace(matched_count=1, modified_count=1)
        return SimpleNamespace(matched_count=0, modified_count=0)


class FakeUpload:
    def __init__(self, filename, data):
        self.filename = filename
        self._data = data

    async def read(self, limit=-1):
        return self._data[:limit] if limit and limit > 0 else self._data


def png_bytes():
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), "red").save(buf, "PNG")
    return buf.getvalue()


def fake_db(products=None):
    return SimpleNamespace(products=FakeCollection(products), media=FakeCollection(), files=FakeCollection())


def test_create_manual_product_draft_and_active(monkeypatch):
    db = fake_db()
    monkeypatch.setattr(server, "db", db)
    out = run(server.create_product(server.ProductCreate(
        name="Legacy Mug", category="mugs", price=24.95, description="Wrap print",
        no_size=True, status="draft", custom_images=[" a.png ", "a.png"])))
    assert out["id"] and out["price_cents"] == 2495 and out["status"] == "draft"
    assert out["custom_images"] == ["a.png"] and out["source"] == {"provider": "manual"}
    assert db.products.docs[0]["name"] == "Legacy Mug"
    live = run(server.create_product(server.ProductCreate(
        name="Forest Blanket", category="blankets", price_cents=7995, description="d",
        no_size=True, status="active", custom_images=["b.png"])))
    assert live["status"] == "active"


def test_create_manual_product_validation(monkeypatch):
    monkeypatch.setattr(server, "db", fake_db())
    with pytest.raises(HTTPException):  # no price
        run(server.create_product(server.ProductCreate(name="X")))
    with pytest.raises(HTTPException) as e:  # publish gate: no image/description/sizes
        run(server.create_product(server.ProductCreate(name="X", price_cents=1000, status="active")))
    assert "Cannot publish" in e.value.detail
    with pytest.raises(HTTPException):
        run(server.create_product(server.ProductCreate(name="X", price_cents=1000, status="bogus")))


def test_store_image_falls_back_to_mongo_when_storage_unconfigured(monkeypatch):
    db = fake_db()
    monkeypatch.setattr(server, "db", db)
    monkeypatch.delenv("EMERGENT_STORAGE_KEY", raising=False)
    data = png_bytes()
    path = run(server.store_uploaded_image(FakeUpload("mug.png", data)))
    assert path.endswith(".png") and "/" not in path
    assert len(db.media.docs) == 1 and bytes(db.media.docs[0]["data"]) == data
    resp = run(server.media(path))
    assert resp.body == data and resp.media_type == "image/png"
    assert "immutable" in resp.headers["cache-control"]


def test_store_image_falls_back_when_external_storage_fails(monkeypatch):
    db = fake_db()
    monkeypatch.setattr(server, "db", db)
    monkeypatch.setenv("EMERGENT_STORAGE_KEY", "test-key")
    def boom(*a, **k):
        raise RuntimeError("storage down")
    monkeypatch.setattr(server, "put_object", boom)
    path = run(server.store_uploaded_image(FakeUpload("mug.png", png_bytes())))
    assert db.media.docs and path.endswith(".png")


def test_store_image_rejects_bad_type_and_oversize(monkeypatch):
    monkeypatch.setattr(server, "db", fake_db())
    monkeypatch.delenv("EMERGENT_STORAGE_KEY", raising=False)
    with pytest.raises(HTTPException) as e:
        run(server.store_uploaded_image(FakeUpload("evil.svg", b"<svg/>")))
    assert e.value.status_code == 400
    with pytest.raises(HTTPException) as e:
        run(server.store_uploaded_image(FakeUpload("fake.png", b"not an image")))
    assert e.value.status_code == 400
    monkeypatch.setattr(server, "upload_limit", lambda: 10)
    with pytest.raises(HTTPException) as e:
        run(server.store_uploaded_image(FakeUpload("big.png", png_bytes())))
    assert e.value.status_code == 413


def test_legacy_product_without_id_found_by_objectid(monkeypatch):
    oid = ObjectId()
    db = fake_db([{"_id": oid, "name": "Old singlet", "custom_images": []}])
    monkeypatch.setattr(server, "db", db)
    monkeypatch.delenv("EMERGENT_STORAGE_KEY", raising=False)
    out = run(server.upload_custom_image(str(oid), file=FakeUpload("new.png", png_bytes())))
    assert out["custom_images"] == [out["path"]]
    assert db.products.docs[0]["id"] == str(oid)  # backfilled
    assert db.products.docs[0]["custom_images"] == [out["path"]]
    assert server.with_product_id({"_id": oid, "name": "x"})["id"] == str(oid)
    with pytest.raises(HTTPException) as e:
        run(server.upload_custom_image("missing", file=FakeUpload("n.png", png_bytes())))
    assert e.value.status_code == 404
