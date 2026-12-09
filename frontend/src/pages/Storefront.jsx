import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Search } from "lucide-react";
import { useStore } from "@/context/StoreContext";
import { api } from "@/lib/api";
import { Header } from "@/components/store/Header";
import { Hero } from "@/components/store/Hero";
import { CartDrawer } from "@/components/store/CartDrawer";
import { ProductCard } from "@/components/store/ProductCard";
import { VaultEmpty } from "@/components/store/VaultEmpty";
import { Marquee } from "@/components/store/Marquee";
import { Footer } from "@/components/store/Footer";
import { DropAlert } from "@/components/store/DropAlert";
import { PressStart } from "@/components/game/PressStart";
import { ParticleField } from "@/components/game/ParticleField";
import { GameHUD } from "@/components/game/GameHUD";
import { LevelGate } from "@/components/game/LevelGate";
import { HallOfFame } from "@/components/game/HallOfFame";
import { Stage } from "@/components/game/Stage";
import { LevelHead } from "@/components/game/LevelHead";
import { awardXP } from "@/context/GameContext";
import { BeatLab } from "@/components/game/BeatLab";
import { ChromaLab } from "@/components/game/ChromaLab";
import { ReflexArcade } from "@/components/game/ReflexArcade";
import { LookbookLens } from "@/components/game/LookbookLens";
import { DropRadar } from "@/components/game/DropRadar";
import { SoundVault } from "@/components/game/SoundVault";
import { Blueprint } from "@/components/game/Blueprint";
import { LootDecryptor } from "@/components/game/LootDecryptor";

function Manifesto() {
  const { settings } = useStore();
  if (!settings) return null;
  return (
    <Stage id="manifesto" testid="manifesto-section" bleed>
      <div className="border-y border-[var(--line)] py-6">
        <Marquee items={[settings.brand.name, settings.brand.slogan]} speed={40} itemClass="font-display text-6xl uppercase sm:text-8xl text-outline" sep="●" />
        <Marquee items={["Street inspired", "Atelier finished", "Limited runs"]} speed={34} reverse itemClass="font-display text-6xl uppercase sm:text-8xl" sep="✕" />
      </div>
      <div className="grid gap-10 px-5 py-16 sm:px-10 lg:grid-cols-12">
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-accent lg:col-span-3">// Manifesto</p>
        <motion.p initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.8 }} transition={{ duration: 0.8 }}
          onViewportEnter={() => setTimeout(() => awardXP("code", 200, "Stage clear: you know the code"), 1500)}
          className="font-heading text-2xl font-black uppercase leading-tight tracking-tight sm:text-4xl lg:col-span-9">
          {settings.brand.manifesto}
        </motion.p>
      </div>
    </Stage>
  );
}

export default function Storefront() {
  const { settings } = useStore();
  const game = settings?.motion?.game_mode !== false;
  const [products, setProducts] = useState(null);
  const [cat, setCat] = useState("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("featured");
  useEffect(() => {
    const load = () => api.get("/products").then((r) => setProducts(r.data)).catch(() => setProducts([]));
    load();
    window.addEventListener("embz:catalog", load);
    return () => window.removeEventListener("embz:catalog", load);
  }, []);
  const cats = useMemo(() => ["all", ...new Set((products || []).map((p) => p.category).filter(Boolean))], [products]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (products || []).filter((p) => (cat === "all" || p.category === cat)
      && (!needle || [p.name, p.category, ...(p.tags || [])].join(" ").toLowerCase().includes(needle)));
    const by = {
      "price-asc": (a, b) => a.price_cents - b.price_cents,
      "price-desc": (a, b) => b.price_cents - a.price_cents,
      name: (a, b) => a.name.localeCompare(b.name),
      featured: (a, b) => Number(b.featured || false) - Number(a.featured || false),
    }[sort];
    return by ? [...list].sort(by) : list;
  }, [products, cat, q, sort]);
  const filtered = cat !== "all" || q.trim() !== "" || sort !== "featured";
  const clearFilters = () => { setCat("all"); setQ(""); setSort("featured"); };

  return (
    <div data-testid="storefront-page">
      <Header />
      <CartDrawer />
      {game && <><PressStart /><ParticleField /><GameHUD /></>}
      <Hero />
      {game && <LevelGate anchor="shop" testid="level-gate-2" />}
      <Stage id="shop" testid="shop-section">
        <div className="mb-10 flex flex-col gap-6">
          <LevelHead title="Shop" sub="Clothing and pieces, made to order. Search, filter, bag one to clear the stage." />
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
                {cats.map((c) => (
                  <button key={c} onClick={() => setCat(c)} data-testid={`category-filter-${c}`} aria-pressed={cat === c}
                    className={`border px-4 py-2 font-mono text-[11px] uppercase tracking-widest transition-colors ${cat === c ? "border-[var(--accent)] bg-accent text-[#08080A]" : "border-[var(--line)] hover:border-white"}`}>{c === "all" ? "All products" : c}</button>
                ))}
                <p className="ml-auto font-mono text-[11px] uppercase tracking-widest text-[var(--muted-ink)]" aria-live="polite" data-testid="shop-result-count">
                  {shown.length} of {products.length} {products.length === 1 ? "piece" : "pieces"}
                </p>
              </div>
            </div>
          )}
        </div>
        {products === null ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">{[0, 1, 2, 3].map((i) => <div key={i} className="aspect-[3/4] animate-pulse bg-[var(--card)]" />)}</div>
        ) : products.length === 0 ? (
          <VaultEmpty />
        ) : (
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-12" data-testid="product-grid">
            {shown.map((p, i) => <ProductCard key={p.id} p={p} index={i} big={i === 0 && p.featured && shown.length > 2 && sort === "featured"} />)}
            {!shown.length && (
              <div className="border border-dashed border-[var(--line)] p-8 text-center lg:col-span-12" data-testid="shop-empty-state">
                <p className="font-heading text-xl font-black uppercase">Nothing matches that search</p>
                <p className="mt-2 font-mono text-xs text-[var(--muted-ink)]">Try a different word or category — the full range is still here.</p>
                <button onClick={clearFilters} className="mt-4 border border-[var(--accent)] px-4 py-2 font-mono text-[11px] uppercase tracking-widest text-accent transition-colors hover:bg-accent hover:text-[#08080A]" data-testid="shop-empty-clear">Show all products</button>
              </div>
            )}
          </div>
        )}
      </Stage>
      {game && <><LevelGate anchor="beat-lab" testid="level-gate-3" /><BeatLab />
        <LevelGate anchor="color-lab" testid="level-gate-4" /><ChromaLab />
        <LevelGate anchor="reflex-arcade" testid="level-gate-5" /><ReflexArcade />
        <LevelGate anchor="lookbook" testid="level-gate-6" /></>}
      <LookbookLens />
      {game && <LevelGate anchor="manifesto" testid="level-gate-7" />}
      <Manifesto />
      {game && <LevelGate anchor="drop-radar" testid="level-gate-8" />}
      <DropRadar />
      {game && <><LevelGate anchor="sound-vault" testid="level-gate-9" /><SoundVault />
        <LevelGate anchor="atelier-specs" testid="level-gate-10" /><Blueprint products={products} />
        <LevelGate anchor="drop-alert" testid="level-gate-11" /></>}
      <DropAlert />
      {game && <>{(settings?.game?.reward_enabled || settings?.rewards?.enabled) && <><LevelGate anchor="boss-reward" testid="level-gate-12" /><LootDecryptor /></>}
        <LevelGate anchor="hall-of-fame" testid="level-gate-13" /><HallOfFame /></>}
      <Footer />
    </div>
  );
}
