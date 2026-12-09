import { categoriesOf, categoryCounts, categoryOf, featuredProduct, filterProducts, groupByCategory, groupedProducts, isNew, relatedProducts, sectionOf, sectionsOf, sortProducts } from "./shop";

const P = [
  { id: "1", name: "Memorial Tee", category: "Tees", price_cents: 4995, tags: ["yoycol"], images: ["a.jpg"], created_at: "2026-12-01T00:00:00Z" },
  { id: "2", name: "City Tee", category: "Tees", price_cents: 3995, tags: [], images: [], featured: true },
  { id: "3", name: "Vault Hoodie", category: "Hoodies", price_cents: 8995, tags: ["heavy"], images: ["h.jpg"] },
  { id: "4", name: "Solo Blanket", category: "Blankets", price_cents: 12995, tags: [], images: ["b.jpg"] },
];

describe("shop helpers", () => {
  test("categories and rails need at least two per category, ordered", () => {
    expect(categoriesOf(P)).toEqual(["Hoodies", "Tees", "Home & Living"]);
    const rails = groupByCategory(P);
    expect(rails.map((r) => r.category)).toEqual(["Tees"]);
    expect(rails[0].items).toHaveLength(2);
  });
  test("filter by category and query across name/tags", () => {
    expect(filterProducts(P, { category: "Tees" }).map((p) => p.id)).toEqual(["1", "2"]);
    expect(filterProducts(P, { query: "heavy" }).map((p) => p.id)).toEqual(["3"]);
    expect(filterProducts(P, { query: " tee " })).toHaveLength(2);
  });
  test("sort featured/price/name without mutating input", () => {
    expect(sortProducts(P, "featured")[0].id).toBe("2");
    expect(sortProducts(P, "price-asc").map((p) => p.id)).toEqual(["2", "1", "3", "4"]);
    expect(sortProducts(P, "name")[0].name).toBe("City Tee");
    expect(P[0].id).toBe("1");
  });
  test("featured prefers featured with image, falls back gracefully", () => {
    expect(featuredProduct(P).id).toBe("1"); // featured #2 has no image
    expect(featuredProduct([{ id: "x", featured: true, images: ["i"] }]).id).toBe("x");
    expect(featuredProduct([])).toBeNull();
  });
  test("isNew within 30 days only", () => {
    const now = Date.parse("2026-12-09T00:00:00Z");
    expect(isNew(P[0], now)).toBe(true);
    expect(isNew({ created_at: "2026-01-01T00:00:00Z" }, now)).toBe(false);
    expect(isNew({}, now)).toBe(false);
  });
  test("sections Heritage first, legacy defaults, counts", () => {
    const rows = [...P, { id: "5", name: "Future Mug", category: "Drinkware", section: "Collections", price_cents: 2995, tags: [], images: [] }];
    expect(sectionOf(P[0])).toBe("Heritage");
    expect(sectionsOf(rows)).toEqual([{ section: "Heritage", count: 4 }, { section: "Collections", count: 1 }]);
    expect(filterProducts(rows, { section: "Heritage" })).toHaveLength(4);
    expect(filterProducts(rows, { section: "Collections", category: "Drinkware" }).map((p) => p.id)).toEqual(["5"]);
    expect(categoryOf(P[3])).toBe("Home & Living"); // legacy Blankets
    expect(categoryCounts(rows)).toContainEqual({ category: "Tees", count: 2 });
  });
  test("grouped display taxonomy order, no Accessories dump", () => {
    const rows = [
      { id: "m", name: "Legacy Mug", category: "Accessories", price_cents: 2995, tags: [], images: [] },
      { id: "h", name: "Legacy Hoodie", category: "apparel", price_cents: 8995, tags: [], images: [] },
      { id: "s", name: "Forest Singlet", category: "apparel", price_cents: 4995, tags: [], images: [] },
    ];
    expect(groupedProducts(rows).map((g) => g.category)).toEqual(["Hoodies", "Singlets", "Drinkware"]);
  });
  test("related is same category excluding self", () => {
    expect(relatedProducts(P, P[0]).map((p) => p.id)).toEqual(["2"]);
    expect(relatedProducts(P, null)).toEqual([]);
  });
});
