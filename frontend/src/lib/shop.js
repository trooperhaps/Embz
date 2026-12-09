// Pure shop helpers: grouping, filtering, sorting, featured pick.
// No React/DOM imports so Jest can test them directly.

export const RAIL_CATEGORIES = ["Tees", "Hoodies", "Blankets", "Accessories"];

export function categoriesOf(products) {
  return [...new Set((products || []).map((p) => p.category).filter(Boolean))];
}

export function groupByCategory(products, min = 2) {
  const groups = new Map();
  for (const p of products || []) {
    if (!p.category) continue;
    if (!groups.has(p.category)) groups.set(p.category, []);
    groups.get(p.category).push(p);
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

export function filterProducts(products, { category = "all", query = "" } = {}) {
  const needle = query.trim().toLowerCase();
  return (products || []).filter(
    (p) =>
      (category === "all" || p.category === category) &&
      (!needle ||
        [p.name, p.category, ...(p.tags || [])].join(" ").toLowerCase().includes(needle))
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
    .filter((p) => p.id !== product.id && p.category && p.category === product.category)
    .slice(0, limit);
}
