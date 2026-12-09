import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import { useStore } from "@/context/StoreContext";
import { api, mediaUrl, money } from "@/lib/api";
import { DEFAULT_SECTION, categoryCounts, featuredProduct, groupedProducts, filterProducts, sectionsOf, sortProducts } from "@/lib/shop";
import { ProductCard } from "@/components/store/ProductCard";
import { Stage } from "@/components/game/Stage";
import { LevelHead } from "@/components/game/LevelHead";

export function useProducts(enabled = true) {
  const [products, setProducts] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    const load = () => api.get("/products").then((r) => setProducts(r.data)).catch(() => setProducts([]));
    load();
    window.addEventListener("embz:catalog", load);
    return () => window.removeEventListener("embz:catalog", load);
  }, [enabled]);
  return products;
}

export function ShopSection({ products: productsProp }) {
  const { settings } = useStore();
  const loaded = useProducts(productsProp === undefined);
  const products = productsProp !== undefined ? productsProp : loaded;
  const [section, setSection] = useState(DEFAULT_SECTION);
  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("featured");
  const sections = useMemo(() => sectionsOf(products), [products]);
  const inSection = useMemo(() => filterProducts(products, { section }), [products, section]);
  const cats = useMemo(() => [{ category: "all", count: inSection.length }, ...categoryCounts(inSection)], [inSection]);
  const featured = useMemo(() => featuredProduct(inSection), [inSection]);
  const shown = useMemo(() => sortProducts(filterProducts(products, { section, category: cat, query: q }), sort), [products, section, cat, q, sort]);
  const grouped = cat === "all" && !q.trim() && sort === "featured";
  const groups = useMemo(() => (grouped ? groupedProducts(shown) : []), [grouped, shown]);
  const filtered = cat !== "all" || q.trim() !== "" || sort !== "featured";
  const clearFilters = () => { setCat("all"); setQ(""); setSort("featured"); };
  const pickSection = (next) => { setSection(next); setCat("all"); };
  return (
    <Stage id="shop" testid="shop-section">
      <div className="mb-10 flex flex-col gap-6">
        <LevelHead title="Shop" sub="Clothing and pieces, made to order. Search, filter, bag one to clear the stage." />
        {products?.length > 0 && (
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Shop sections" data-testid="shop-section-tabs">
            {[...sections, { section: "all", count: products.length }].map(({ section: name, count }) => (
              <button key={name} role="tab" aria-selected={section === name} onClick={() => pickSection(name)}
                data-testid={`section-tab-${name.toLowerCase().replace(/\s+/g, "-")}`}
                className={`border px-5 py-2.5 font-heading text-sm font-black uppercase tracking-widest transition-colors ${section === name ? "border-[var(--accent)] bg-accent text-[#08080A]" : "border-[var(--line)] hover:border-white"}`}>
                {name === "all" ? "All" : name} <span className="font-mono text-[11px] font-normal">({count})</span>
              </button>
            ))}
          </div>
        )}
        {featured && (
          <section aria-label="Featured drop" data-testid="featured-drop" className="relative overflow-hidden border border-[var(--line)] bg-[var(--card)]">
            <div className="grid lg:grid-cols-2">
              <div className="relative aspect-[4/3] lg:aspect-auto lg:min-h-[420px]">
                {featured.images?.[0] ? <img src={mediaUrl(featured.images[0])} alt={featured.name} fetchpriority="high" decoding="async" className="absolute inset-0 h-full w-full object-cover" /> : <div className="grid-lines absolute inset-0" />}
              </div>
              <div className="flex flex-col justify-center gap-4 p-6 sm:p-10">
                <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-accent">// Featured drop{featured.category ? ` — ${featured.category}` : ""}</p>
                <h2 className="font-display text-4xl uppercase leading-[0.95] sm:text-6xl">{featured.name}</h2>
                <p className="font-mono text-xl" data-testid="featured-price">{money(featured.price_cents, settings?.commerce?.currency)}</p>
                <div className="flex flex-wrap gap-3">
                  <Link to={`/product/${featured.id}`} data-testid="featured-cta" className="bg-accent px-6 py-3 font-heading text-sm font-black uppercase tracking-widest text-[#08080A] transition-opacity hover:opacity-85">Shop this piece</Link>
                  <a href="#all-products" data-testid="featured-shop-all" className="border border-[var(--line)] px-6 py-3 font-mono text-[11px] font-bold uppercase tracking-widest transition-colors hover:border-white">Shop all</a>
                </div>
              </div>
            </div>
          </section>
        )}
        {products !== null && products.length === 0 && (
          <section aria-label="Drop alerts" data-testid="featured-empty" className="border border-dashed border-[var(--line)] p-6 text-center sm:p-10">
            <h2 className="font-display text-3xl uppercase sm:text-5xl">The next drop is loading</h2>
            <p className="mx-auto mt-3 max-w-md font-mono text-xs leading-relaxed text-[var(--muted-ink)]">No pieces are live yet. Join drop alerts below and we will email you when the shop opens — no spam, unsubscribe any time.</p>
            <a href="#drop-alert" className="mt-5 inline-block bg-accent px-6 py-3 font-heading text-sm font-black uppercase tracking-widest text-[#08080A]">Get drop alerts</a>
          </section>
        )}
        {products?.length > 0 && (
          <div className="flex flex-col gap-4" data-testid="shop-controls">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex min-w-[220px] flex-1 items-center border border-[var(--line)] px-3 focus-within:border-[var(--accent)] sm:max-w-sm">
                <Search size={14} className="shrink-0 text-[var(--muted-ink)]" aria-hidden="true" />
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tees, hoodies, blankets…"
                  aria-label="Search products" className="w-full bg-transparent px-2 py-2.5 font-mono text-xs outline-none" data-testid="product-search-input" />
              </div>
              <label className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-[var(--muted-ink)]">
                Sort
                <select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort products"
                  className="border border-[var(--line)] bg-[#0B0B0E] px-3 py-2.5 font-mono text-[11px] uppercase tracking-widest text-white" data-testid="product-sort-select">
                  <option value="featured">Featured</option>
                  <option value="price-asc">Price: low to high</option>
                  <option value="price-desc">Price: high to low</option>
                  <option value="name">Name A–Z</option>
                </select>
              </label>
              {filtered && (
                <button onClick={clearFilters} data-testid="clear-filters-button"
                  className="border border-[var(--line)] px-4 py-2.5 font-mono text-[11px] uppercase tracking-widest transition-colors hover:border-white">Clear filters</button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter by category">
              {cats.map(({ category: c, count }) => (
                <button key={c} onClick={() => setCat(c)} data-testid={`category-filter-${c}`} aria-pressed={cat === c}
                  className={`border px-4 py-2 font-mono text-[11px] uppercase tracking-widest transition-colors ${cat === c ? "border-[var(--accent)] bg-accent text-[#08080A]" : "border-[var(--line)] hover:border-white"}`}>{c === "all" ? "All products" : c} ({count})</button>
              ))}
              <p className="ml-auto font-mono text-[11px] uppercase tracking-widest text-[var(--muted-ink)]" aria-live="polite" data-testid="shop-result-count">
                {shown.length} of {inSection.length} {inSection.length === 1 ? "piece" : "pieces"}{section !== "all" ? ` in ${section}` : ""}
              </p>
            </div>
          </div>
        )}
      </div>
      {products === null ? (
        <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="aspect-[3/4] animate-pulse bg-[var(--card)]" />)}</div>
      ) : products.length === 0 ? null : (
        grouped && shown.length ? (
          <div className="flex flex-col gap-12" data-testid="product-groups">
            {groups.map(({ category, count, items }) => (
              <section key={category} aria-label={category} data-testid={`product-group-${category}`}>
                <div className="mb-4 flex items-baseline justify-between gap-4 border-b border-[var(--line)] pb-2">
                  <h3 className="font-display text-2xl uppercase sm:text-3xl">{category}</h3>
                  <button onClick={() => setCat(category)} className="font-mono text-[11px] uppercase tracking-widest text-[var(--muted-ink)] hover:text-white" data-testid={`group-view-${category}`}>{count} {count === 1 ? "piece" : "pieces"} · View</button>
                </div>
                <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-12">
                  {items.map((p, i) => <ProductCard key={p.id} p={p} index={i} />)}
                </div>
              </section>
            ))}
          </div>
        ) : (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-12" data-testid="product-grid">
          {shown.map((p, i) => <ProductCard key={p.id} p={p} index={i} big={i === 0 && p.featured && shown.length > 2 && sort === "featured"} />)}
          {!shown.length && (
            <div className="border border-dashed border-[var(--line)] p-8 text-center lg:col-span-12" data-testid="shop-empty-state">
              <p className="font-heading text-xl font-black uppercase">{inSection.length === 0 ? `No pieces in ${section} yet` : "Nothing matches that search"}</p>
              <p className="mt-2 font-mono text-xs text-[var(--muted-ink)]">Try a different word or category — the full range is still here.</p>
              <button onClick={clearFilters} className="mt-4 border border-[var(--accent)] px-4 py-2 font-mono text-[11px] uppercase tracking-widest text-accent transition-colors hover:bg-accent hover:text-[#08080A]" data-testid="shop-empty-clear">Show all products</button>
            </div>
          )}
        </div>
        )
      )}
    </Stage>
  );
}
