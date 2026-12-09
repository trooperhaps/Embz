// Pure shop helpers: grouping, filtering, sorting, featured pick.
// No React/DOM imports so Jest can test them directly.

// Taxonomy mirrors backend/core.py: Heritage first, then categories, Collections.
export const SECTIONS = ["Heritage", "Collections"];
export const DEFAULT_SECTION = "Heritage";
export const CATEGORIES = ["Hoodies", "Singlets", "Tees", "Drinkware", "Bags",
  "Home & Living", "Footwear", "Headwear", "Accessories"];
export const RAIL_CATEGORIES = CATEGORIES;

const CATEGORY_ALIASES = {
  hoodie: "Hoodies", hoodies: "Hoodies", sweatshirt: "Hoodies",
  singlet: "Singlets", singlets: "Singlets", tank: "Singlets", "tank top": "Singlets",
  tee: "Tees", tees: "Tees", "t-shirt": "Tees", shirt: "Tees",
  drinkware: "Drinkware", mug: "Drinkware", cup: "Drinkware", bottle: "Drinkware",
  bag: "Bags", bags: "Bags", tote: "Bags", backpack: "Bags", duffel: "Bags",
  "home & living": "Home & Living", blanket: "Home & Living", blankets: "Home & Living",
  pillow: "Home & Living", cushion: "Home & Living", poster: "Home & Living",
  footwear: "Footwear", shoes: "Footwear", sneakers: "Footwear", socks: "Footwear",
  headwear: "Headwear", cap: "Headwear", hat: "Headwear", beanie: "Headwear",
  accessories: "Accessories",
};

export function sectionOf(p) {
  const raw = String(p?.section || "").trim().toLowerCase();
  return SECTIONS.find((s) => s.toLowerCase() === raw) || DEFAULT_SECTION;
}

export function categoryOf(p) {
  const raw = String(p?.category || "").trim().toLowerCase();
  if (CATEGORY_ALIASES[raw] && CATEGORY_ALIASES[raw] !== "Accessories") return CATEGORY_ALIASES[raw];
  const name = String(p?.name || "").toLowerCase();
  const rules = [["Singlets", /\b(singlet|tank)\b/], ["Hoodies", /\b(hoodie|sweatshirt)\b/],
    ["Drinkware", /\b(mug|bottle|cup)\b/], ["Bags", /\b(tote|backpack|duffel|bag)\b/],
    ["Home & Living", /\b(blanket|pillow|cushion|poster)\b/],
    ["Footwear", /\b(shoes|sneakers|socks)\b/], ["Headwear", /\b(cap|hat|beanie)\b/],
    ["Tees", /\b(tee|t-shirt|shirt)\b/]];
  return rules.find(([, re]) => re.test(name))?.[0] || "Accessories";
}

export function sectionsOf(products) {
  // Heritage first, always present so the tab order is stable.
  return SECTIONS.map((section) => ({
    section, count: (products || []).filter((p) => sectionOf(p) === section).length,
  }));
}

export function categoriesOf(products) {
  const present = new Set((products || []).map(categoryOf));
  return CATEGORIES.filter((c) => present.has(c));
}

export function categoryCounts(products) {
  return categoriesOf(products).map((category) => ({
    category, count: (products || []).filter((p) => categoryOf(p) === category).length,
  }));
}

export function groupByCategory(products, min = 2) {
  const groups = new Map();
  for (const p of products || []) {
    const category = categoryOf(p);
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category).push(p);
  }
  const order = (c) => {
    const i = RAIL_CATEGORIES.indexOf(c);
    return i === -1 ? RAIL_CATEGORIES.length : i;
  };
  return [...groups.entries()]
    .filter(([, items]) => items.length >= min)
    .sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]))
    .map(([category, items]) => ({ category, items }));
}

export function groupedProducts(products) {
  // Clean grouped display: taxonomy order, featured first then name A-Z.
  return categoryCounts(products).map(({ category, count }) => ({
    category, count,
    items: (products || []).filter((p) => categoryOf(p) === category)
      .sort((a, b) => Number(b.featured || false) - Number(a.featured || false)
        || String(a.name).localeCompare(String(b.name))),
  }));
}

export function filterProducts(products, { section = "all", category = "all", query = "" } = {}) {
  const needle = query.trim().toLowerCase();
  return (products || []).filter(
    (p) =>
      (section === "all" || sectionOf(p) === section) &&
      (category === "all" || categoryOf(p) === category) &&
      (!needle ||
        [p.name, categoryOf(p), sectionOf(p), ...(p.tags || [])].join(" ").toLowerCase().includes(needle))
  );
}

export function sortProducts(products, sort = "featured") {
  const by = {
    "price-asc": (a, b) => a.price_cents - b.price_cents,
    "price-desc": (a, b) => b.price_cents - a.price_cents,
    name: (a, b) => a.name.localeCompare(b.name),
    featured: (a, b) => Number(b.featured || false) - Number(a.featured || false),
  }[sort];
  return by ? [...(products || [])].sort(by) : [...(products || [])];
}

export function featuredProduct(products) {
  const list = products || [];
  return list.find((p) => p.featured && p.images?.[0]) || list.find((p) => p.images?.[0]) || list[0] || null;
}

export function isNew(p, now = Date.now(), days = 30) {
  const t = Date.parse(p?.created_at || "");
  return Number.isFinite(t) && now - t >= 0 && now - t <= days * 86400000;
}

export function relatedProducts(products, product, limit = 8) {
  if (!product) return [];
  return (products || [])
    .filter((p) => p.id !== product.id && categoryOf(p) === categoryOf(product))
    .slice(0, limit);
}
