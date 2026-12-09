import asyncio
import copy
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

import pod_import


def run(coro):
    return asyncio.run(coro)


def _matches(doc, query):
    for key, value in (query or {}).items():
        actual = doc
        for part in key.split("."):
            actual = actual.get(part) if isinstance(actual, dict) else None
        if isinstance(value, dict) and "$ne" in value:
            if actual == value["$ne"]:
                return False
        elif isinstance(value, dict) and "$in" in value:
            if actual not in value["$in"]:
                return False
        elif actual != value:
            return False
    return True


class FakeCollection:
    def __init__(self):
        self.docs = []

    async def find_one(self, query, projection=None):
        for doc in self.docs:
            if _matches(doc, query):
                return copy.deepcopy(doc)
        return None

    def find(self, query=None, projection=None):
        docs = [copy.deepcopy(d) for d in self.docs if _matches(d, query)]

        class Cursor:
            async def to_list(self, limit):
                return docs[:limit]
        return Cursor()

    async def insert_one(self, doc):
        self.docs.append(copy.deepcopy(doc))
        return SimpleNamespace(inserted_id=doc.get("id"))

    async def update_one(self, query, update, upsert=False):
        for doc in self.docs:
            if _matches(doc, query):
                doc.update(copy.deepcopy(update.get("$set") or {}))
                return SimpleNamespace(modified_count=1)
        return SimpleNamespace(modified_count=0)


DETAIL = {"name": "All-Over Print Unisex Drop-shoulder T-shirt|180GSM",
          "images": ["https://img.example/tee.jpg"],
          "variants": [{"id": "SKU-M|D1", "size": "M", "color": "White", "hex": "#fff",
                        "retail_cents": 0, "cost_cents": 749},
                       {"id": "SKU-L|D1", "size": "L", "color": "White", "hex": "#fff",
                        "retail_cents": 0, "cost_cents": 749}]}


@pytest.fixture
def fake_db(monkeypatch):
    db = SimpleNamespace(products=FakeCollection(), activity=FakeCollection())
    monkeypatch.setattr(pod_import, "db", db)
    monkeypatch.setattr(pod_import, "detail", AsyncMock(return_value=copy.deepcopy(DETAIL)))
    return db


def test_infer_category_and_tags():
    assert pod_import.infer_category("King Blanket") == "Home & Living"
    assert pod_import.infer_category("Oversized Hoodie") == "Hoodies"
    assert pod_import.infer_category("Graphic Tee") == "Tees"
    assert pod_import.infer_category("Snapback Cap") == "Headwear"
    assert pod_import.infer_category("Mystery Item") == "Accessories"
    tags = pod_import.infer_tags(DETAIL["name"])
    assert "yoycol" in tags and "all-over-print" in tags and "unisex" in tags


def test_new_yoycol_import_autofills_draft(fake_db):
    pid = run(pod_import.import_one("yoycol", "ext-1", 2.5))
    doc = fake_db.products.docs[0]
    assert doc["id"] == pid
    assert doc["status"] == "draft"
    assert doc["category"] == "Tees"
    assert "yoycol" in doc["tags"]
    assert "print-on-demand" in doc["tags"]
    assert "made to order" in doc["description"]
    assert "cotton" not in doc["description"].lower()  # no invented materials
    assert doc["price_cents"] == 4995  # owner tee price A$49.95, not cost markup
    assert doc["needs_price"] is False
    assert doc["sizes"] == ["M", "L"] and doc["size_stock"] == {"M": 999, "L": 999}


def test_category_pricing_rules():
    assert pod_import.category_price("Graphic T-Shirt") == ("Tees", 4995)
    assert pod_import.category_price("Plain Shirt") == ("Tees", 4995)
    assert pod_import.category_price("Oversized Hoodie") == ("Hoodies", 8995)
    assert pod_import.category_price("Crew Sweatshirt") == ("Hoodies", 8995)  # not tee "shirt"
    assert pod_import.category_price("King Blanket") == ("Home & Living", None)
    assert pod_import.category_price("Snapback Cap") == ("Headwear", None)
    assert pod_import.category_price("Mystery Item") == ("Accessories", None)


def test_hoodie_import_price_and_unknown_needs_review(fake_db, monkeypatch):
    d = copy.deepcopy(DETAIL)
    d["name"] = "EMBZ Oversized Hoodie"
    monkeypatch.setattr(pod_import, "detail", AsyncMock(return_value=d))
    run(pod_import.import_one("yoycol", "ext-h", 2.5))
    doc = fake_db.products.docs[0]
    assert doc["price_cents"] == 8995 and doc["category"] == "Hoodies"
    assert doc["needs_price"] is False and doc["status"] == "draft"

    d = copy.deepcopy(DETAIL)
    d["name"] = "EMBZ King Blanket"
    monkeypatch.setattr(pod_import, "detail", AsyncMock(return_value=d))
    run(pod_import.import_one("yoycol", "ext-b", 2.5))
    doc = fake_db.products.docs[1]
    assert doc["category"] == "Home & Living"
    assert doc["price_cents"] == round(749 * 2.5)  # markup price kept
    assert doc["needs_price"] is True  # flagged for operator price review
    assert doc["status"] == "draft"


def test_resync_updates_shape_not_operator_fields(fake_db, monkeypatch):
    pid = run(pod_import.import_one("yoycol", "ext-1", 2.5))
    doc = fake_db.products.docs[0]
    doc.update({"price_cents": 4995, "description": "Operator copy", "status": "active",
                "category": "Limited", "tags": ["mine"], "size_stock": {"M": 3, "L": 4}, "stock": 7})
    d = copy.deepcopy(DETAIL)
    d["variants"] = [{"id": "SKU-M|D1", "size": "M", "color": "Black", "hex": "#000",
                      "retail_cents": 0, "cost_cents": 749},
                     {"id": "SKU-XL|D1", "size": "XL", "color": "Black", "hex": "#000",
                      "retail_cents": 0, "cost_cents": 749}]
    d["images"] = ["https://img.example/new.jpg"]
    monkeypatch.setattr(pod_import, "detail", AsyncMock(return_value=d))
    assert run(pod_import.import_one("yoycol", "ext-1", 2.5)) == pid
    doc = fake_db.products.docs[0]
    assert doc["sizes"] == ["M", "XL"]
    assert [c["name"] for c in doc["colors"]] == ["Black"]
    assert doc["size_stock"] == {"M": 3, "XL": 999}  # kept operator stock, new size default
    assert doc["stock"] == 1002
    assert doc["images"] == ["https://img.example/new.jpg"]
    assert doc["price_cents"] == 4995
    assert doc["description"] == "Operator copy"
    assert doc["status"] == "active"
    assert doc["category"] == "Limited" and doc["tags"] == ["mine"]


def test_import_cap_200_and_dedupe(fake_db, monkeypatch):
    seen = []

    async def fake_import_one(prov, ext, markup):
        seen.append(ext)
        return ext

    monkeypatch.setattr(pod_import, "import_one", fake_import_one)
    monkeypatch.setattr(pod_import, "get_settings",
                        AsyncMock(return_value={"commerce": {"pod_markup": 2.5}}))
    ids = [str(i) for i in range(250)] + ["0", "1"]
    out = run(pod_import.import_products("yoycol", {"external_ids": ids}))
    assert out == {"imported": 200, "errors": [], "needs_price_review": 0}
    assert len(seen) == 200 and len(set(seen)) == 200
