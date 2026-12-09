import asyncio
import copy
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

import pod_import
import server
from core import Product, clean_image_list, effective_images, publish_errors


def run(coro):
    return asyncio.run(coro)


class FakeCollection:
    def __init__(self, docs=None):
        self.docs = docs or []

    async def find_one(self, query, projection=None):
        for doc in self.docs:
            if all(doc.get(k) == v for k, v in query.items()):
                return copy.deepcopy(doc)
        return None

    async def update_one(self, query, update, upsert=False):
        for doc in self.docs:
            if all(doc.get(k) == v for k, v in query.items()):
                doc.update(copy.deepcopy(update.get("$set") or {}))
                return SimpleNamespace(matched_count=1, modified_count=1)
        return SimpleNamespace(matched_count=0, modified_count=0)


def test_clean_and_effective_images_dedupe_custom_first():
    assert clean_image_list([" a.jpg ", "", "a.jpg", None, "b.jpg"]) == ["a.jpg", "b.jpg"]
    assert clean_image_list("nope") == []
    p = {"custom_images": ["mine.jpg", "shared.jpg"], "images": ["shared.jpg", "supplier.jpg"]}
    assert effective_images(p) == ["mine.jpg", "shared.jpg", "supplier.jpg"]
    assert effective_images({}) == []


def test_product_model_cleans_custom_images():
    p = Product(name="Tee", price_cents=4995, custom_images=[" x.jpg", "x.jpg", ""])
    assert p.custom_images == ["x.jpg"]
    assert p.to_mongo()["custom_images"] == ["x.jpg"]


def test_public_product_custom_first():
    out = server.public_product({"id": "1", "images": ["s.jpg", "c.jpg"], "custom_images": ["c.jpg"]})
    assert out["images"] == ["c.jpg", "s.jpg"]
    assert out["custom_images"] == ["c.jpg"]


def test_publish_gate_accepts_custom_image_only():
    p = {"name": "Tee", "price_cents": 4995, "description": "d", "sizes": ["M"],
         "images": [], "custom_images": ["mine.jpg"]}
    assert publish_errors(p) == []


def test_set_custom_images_reorder_remove(monkeypatch):
    db = SimpleNamespace(products=FakeCollection([{"id": "p1", "custom_images": ["a", "b", "c"]}]))
    monkeypatch.setattr(server, "db", db)
    out = run(server.set_custom_images("p1", server.CustomImagesUpdate(custom_images=["c", "a"])))
    assert out["custom_images"] == ["c", "a"]
    with pytest.raises(HTTPException) as e:
        run(server.set_custom_images("missing", server.CustomImagesUpdate(custom_images=[])))
    assert e.value.status_code == 404


def test_upload_custom_image_appends(monkeypatch):
    db = SimpleNamespace(products=FakeCollection([{"id": "p1", "custom_images": ["a"]}]))
    monkeypatch.setattr(server, "db", db)
    monkeypatch.setattr(server, "store_uploaded_image", AsyncMock(return_value="embz/products/new.jpg"))
    out = run(server.upload_custom_image("p1", file=object()))
    assert out == {"path": "embz/products/new.jpg", "custom_images": ["a", "embz/products/new.jpg"]}
    assert db.products.docs[0]["custom_images"][-1] == "embz/products/new.jpg"
    with pytest.raises(HTTPException) as e:
        run(server.upload_custom_image("missing", file=object()))
    assert e.value.status_code == 404


def test_resync_never_overwrites_custom_images(monkeypatch):
    # Reuse pod_import fake shape: existing doc with custom override.
    from tests.test_pod_import import DETAIL, FakeCollection as PodFake

    db = SimpleNamespace(products=PodFake(), activity=PodFake())
    monkeypatch.setattr(pod_import, "db", db)
    monkeypatch.setattr(pod_import, "detail", AsyncMock(return_value=copy.deepcopy(DETAIL)))
    pid = run(pod_import.import_one("yoycol", "ext-1", 2.5))
    assert db.products.docs[0]["custom_images"] == []
    db.products.docs[0]["custom_images"] = ["mine.jpg"]
    d = copy.deepcopy(DETAIL)
    d["images"] = ["https://img.example/new-supplier.jpg"]
    monkeypatch.setattr(pod_import, "detail", AsyncMock(return_value=d))
    assert run(pod_import.import_one("yoycol", "ext-1", 2.5)) == pid
    doc = db.products.docs[0]
    assert doc["custom_images"] == ["mine.jpg"]  # untouched by resync
    assert doc["images"] == ["https://img.example/new-supplier.jpg"]
    assert effective_images(doc)[0] == "mine.jpg"
