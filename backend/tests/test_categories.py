import asyncio
import copy
from types import SimpleNamespace

import server
from core import (PRODUCT_CATEGORIES, PRODUCT_SECTIONS, PRODUCT_TAXONOMY, Product,
                  normalize_category, normalize_section)


def run(coro):
    return asyncio.run(coro)


def matches(doc, query):
    for k, v in query.items():
        if k == "$or":
            if not any(matches(doc, c) for c in v):
                return False
        elif k == "$and":
            if not all(matches(doc, c) for c in v):
                return False
        elif isinstance(v, dict) and "$ne" in v:
            if doc.get(k) == v["$ne"]:
                return False
        elif isinstance(v, dict) and "$exists" in v:
            if (k in doc) != v["$exists"]:
                return False
        elif isinstance(v, dict) and "$in" in v:
            if doc.get(k) not in v["$in"]:
                return False
        elif isinstance(v, dict) and "$regex" in v:
            if v["$regex"].lower() not in str(doc.get(k) or "").lower():
                return False
        elif doc.get(k) != v:
            return False
    return True


class FakeCursor:
    def __init__(self, docs):
        self.docs = docs

    def sort(self, *a):
        return self

    async def to_list(self, n):
        return copy.deepcopy(self.docs[:n])


class FakeCollection:
    def __init__(self, docs=None):
        self.docs = docs or []

    def find(self, query, projection=None):
        return FakeCursor([d for d in self.docs if matches(d, query)])

    async def update_one(self, query, update, upsert=False):
        for doc in self.docs:
            if matches(doc, query):
                doc.update(copy.deepcopy(update.get("$set") or {}))
                return SimpleNamespace(matched_count=1, modified_count=1)
        return SimpleNamespace(matched_count=0, modified_count=0)

    async def insert_one(self, doc):
        self.docs.append(copy.deepcopy(doc))
        return SimpleNamespace(inserted_id=doc.get("_id"))


def test_taxonomy_order_heritage_first_collections_last():
    assert PRODUCT_TAXONOMY == ("Heritage", "Hoodies", "Singlets", "Tees", "Drinkware",
                                "Bags", "Home & Living", "Footwear", "Headwear",
                                "Accessories", "Collections")
    assert PRODUCT_SECTIONS[0] == "Heritage"
    assert set(PRODUCT_CATEGORIES) == set(PRODUCT_TAXONOMY[1:-1])


def test_normalize_section_and_category_aliases():
    assert normalize_section(None) == "Heritage"
    assert normalize_section("collections") == "Collections"
    assert normalize_section("nonsense") == "Heritage"
    assert normalize_category("Blankets") == "Home & Living"
    assert normalize_category("tank tops") == "Singlets"
    assert normalize_category("mug") == "Drinkware"
    assert normalize_category("cap") == "Headwear"
    assert normalize_category("apparel", "EMBZ Legacy Singlet") == "Accessories"  # alias wins alone
    assert normalize_category("", "EMBZ Legacy Singlet") == "Singlets"
    assert normalize_category("whatever", "King Blanket") == "Home & Living"


def test_product_defaults_heritage_and_name_category():
    p = Product(name="EMBZ Legacy Singlet", price_cents=4995)
    assert p.section == "Heritage" and p.category == "Singlets"
    p = Product(name="Mystery", price_cents=4995, section="Collections", category="Bags")
    assert p.section == "Collections" and p.category == "Bags"
    p = Product(name="Old Tee", price_cents=4995, category="apparel")
    assert p.category == "Tees"


def test_public_product_backfills_legacy():
    out = server.public_product({"name": "Forest Hoodie", "category": "apparel", "images": []})
    assert out["section"] == "Heritage" and out["category"] == "Hoodies"
    out = server.public_product({"name": "King Blanket", "category": "Blankets",
                                 "section": "Collections", "images": []})
    assert out["section"] == "Collections" and out["category"] == "Home & Living"


DOCS = [
    {"_id": 1, "id": "1", "name": "Legacy Hoodie", "status": "active", "category": "Hoodies",
     "section": "Heritage", "images": [], "created_at": "2026-12-01"},
    {"_id": 2, "id": "2", "name": "Forest Singlet", "status": "active", "category": "Singlets",
     "images": [], "created_at": "2026-12-02"},  # legacy: no section
    {"_id": 3, "id": "3", "name": "King Blanket", "status": "active", "category": "Blankets",
     "section": "Collections", "images": [], "created_at": "2026-12-03"},
    {"_id": 4, "id": "4", "name": "Draft Tee", "status": "draft", "category": "Tees",
     "images": [], "created_at": "2026-12-04"},
]


def fake(monkeypatch):
    db = SimpleNamespace(products=FakeCollection(copy.deepcopy(DOCS)))
    monkeypatch.setattr(server, "db", db)
    return db


def test_public_filter_section_includes_legacy_heritage(monkeypatch):
    fake(monkeypatch)
    rows = run(server.list_products(category=None, q=None, section="Heritage"))
    assert [r["id"] for r in rows] == ["1", "2"]
    assert all(r["section"] == "Heritage" for r in rows)
    rows = run(server.list_products(category=None, q=None, section="Collections"))
    assert [r["id"] for r in rows] == ["3"]


def test_public_filter_category_aliases(monkeypatch):
    fake(monkeypatch)
    rows = run(server.list_products(section=None, q=None, category="Home & Living"))
    assert [r["id"] for r in rows] == ["3"] and rows[0]["category"] == "Home & Living"
    rows = run(server.list_products(q=None, section="Heritage", category="singlets"))
    assert [r["id"] for r in rows] == ["2"]


def test_taxonomy_endpoint(monkeypatch):
    out = run(server.taxonomy_view())
    assert out["sections"] == ["Heritage", "Collections"]
    assert out["categories"][0] == "Hoodies" and out["default_section"] == "Heritage"


def test_assign_all_to_heritage_bulk(monkeypatch):
    db = fake(monkeypatch)
    out = run(server.assign_all_to_heritage())
    assert out == {"ok": True, "section": "Heritage", "matched": 4, "updated": 3}
    docs = {d["id"]: d for d in db.products.docs}
    assert all(d["section"] == "Heritage" for d in docs.values())
    assert docs["3"]["category"] == "Home & Living"  # canonicalised
    assert docs["4"]["section"] == "Heritage"  # drafts included, archived excluded by query
    out = run(server.assign_all_to_heritage())  # idempotent
    assert out["updated"] == 0


def test_generic_category_never_dumps_named_products():
    from core import product_taxonomy
    cases = {"EMBZ Legacy Mug": "Drinkware", "EMBZ Forest Water Bottle": "Drinkware",
             "EMBZ Red Mask Tote Bag": "Bags", "EMBZ Legacy Blanket": "Home & Living",
             "EMBZ Forest Canvas Shoes": "Footwear", "EMBZ Legacy Cap": "Headwear",
             "EMBZ Legacy Hoodie": "Hoodies", "EMBZ Forest Singlet": "Singlets",
             "EMBZ Legacy Tee": "Tees", "EMBZ Phone Case": "Accessories"}
    for name, want in cases.items():
        assert product_taxonomy(name, None, "Accessories") == ("Heritage", want), name
        assert Product(name=name, price_cents=4995, category="Accessories").category == want, name
    # explicit specific category kept even if name suggests another
    assert product_taxonomy("Legacy Mug", "Collections", "Bags") == ("Collections", "Bags")


def test_manual_create_section_category(monkeypatch):
    db = fake(monkeypatch)
    body = server.ProductCreate(name="EMBZ Legacy Mug", price=29.95, category="Drinkware",
                                description="Mug", no_size=True, status="draft")
    doc = run(server.create_product(body))
    assert doc["section"] == "Heritage" and doc["category"] == "Drinkware"
    assert db.products.docs[-1]["section"] == "Heritage"
