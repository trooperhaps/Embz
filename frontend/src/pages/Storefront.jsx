import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { ProductCard } from "@/components/store/ProductCard";
import { useProducts } from "@/components/store/ShopSection";
import { categoryOf, sortProducts } from "@/lib/shop";
import { motion } from "framer-motion";
import { useStore } from "@/context/StoreContext";
import { Header } from "@/components/store/Header";
import { Hero } from "@/components/store/Hero";
import { CartDrawer } from "@/components/store/CartDrawer";
import { Marquee } from "@/components/store/Marquee";
import { Footer } from "@/components/store/Footer";
import { DropAlert } from "@/components/store/DropAlert";
import { PressStart } from "@/components/game/PressStart";
import { ParticleField } from "@/components/game/ParticleField";
import { GameHUD } from "@/components/game/GameHUD";
import { LevelGate } from "@/components/game/LevelGate";
import { HallOfFame } from "@/components/game/HallOfFame";
import { Stage } from "@/components/game/Stage";
import { awardXP } from "@/context/GameContext";
import { BeatLab } from "@/components/game/BeatLab";
import { ChromaLab } from "@/components/game/ChromaLab";
import { ReflexArcade } from "@/components/game/ReflexArcade";
import { LookbookLens } from "@/components/game/LookbookLens";
import { DropRadar } from "@/components/game/DropRadar";
import { SoundVault } from "@/components/game/SoundVault";
import { Blueprint } from "@/components/game/Blueprint";
import { LootDecryptor } from "@/components/game/LootDecryptor";

function homePicks(products) {
  if (!Array.isArray(products)) return [];
  const pool = sortProducts(products.filter(p =>
    p?.id && p.images?.[0] && p.stock > 0 && p.active !== false && p.hidden !== true
  ));
  const picks = [];
  const seen = new Set();
  const categories = new Set();
  for (const diverse of [true, false]) {
    for (const p of pool) {
      const category = categoryOf(p);
      if (seen.has(p.id) || (diverse && !p.featured && categories.has(category))) continue;
      picks.push(p);
      seen.add(p.id);
      categories.add(category);
      if (picks.length === 4) return picks;
    }
  }
  return picks;
}

function BestOf({ picks }) {
  if (!picks.length) return null;
  return (
    <section id="shop" aria-labelledby="best-of-title" data-testid="best-of-embz"
      className="relative border-y border-[var(--line)] py-12 sm:py-20">
      <div className="mx-auto max-w-[1680px]">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4 px-5 sm:px-10">
          <div>
            <p className="mb-3 flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.28em]">
              <span aria-hidden="true" className="h-3 w-10 -skew-x-[24deg] bg-accent"
                style={{ background: "repeating-linear-gradient(90deg, currentColor 0 6px, transparent 6px 10px)", color: "var(--accent)" }} />
              The selection
            </p>
            <h2 id="best-of-title" className="font-display text-[clamp(2.6rem,8vw,8rem)] uppercase leading-none">
              Best of <span className="text-accent">EMBZ</span>
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <Link to="/edit" className="border-b border-current py-3 font-mono text-xs uppercase tracking-widest text-accent hover:text-white">Compare the edit ↗</Link>
          <Link to="/shop" className="group flex items-center gap-2 border-b border-current py-3 font-mono text-xs uppercase tracking-widest hover:text-accent">
            Shop all <ArrowUpRight aria-hidden="true" size={18} className="transition-transform group-hover:rotate-45" />
          </Link>
          </div>
        </div>
        <ol className="flex snap-x snap-mandatory gap-4 overflow-x-auto overscroll-x-contain scroll-px-5 px-5 pb-5 sm:scroll-px-10 sm:px-10 lg:grid lg:grid-cols-4 lg:gap-6 lg:overflow-visible">
          {picks.map((p, i) => (
            <li key={p.id} className="min-w-0 flex-none snap-start basis-[82%] sm:basis-[44%]">
              <div aria-hidden="true" className="mb-3 flex items-center gap-3 font-mono text-xs text-accent">
                / 0{i + 1}<span className="h-px flex-1 bg-[var(--line)]" />
              </div>
              <ProductCard p={p} index={i} />
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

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
  const picks = homePicks(useProducts());
  const game = settings?.motion?.game_mode !== false;
  return (
    <div data-testid="storefront-page">
      <Header />
      <CartDrawer />
      {game && <><PressStart /><ParticleField /><GameHUD /></>}
      <Hero />
      <BestOf picks={picks} />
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
        <LevelGate anchor="atelier-specs" testid="level-gate-10" /><Blueprint products={picks} />
        <LevelGate anchor="drop-alert" testid="level-gate-11" /></>}
      <DropAlert />
      {game && <>{(settings?.game?.reward_enabled || settings?.rewards?.enabled) && <><LevelGate anchor="boss-reward" testid="level-gate-12" /><LootDecryptor /></>}
        <LevelGate anchor="hall-of-fame" testid="level-gate-13" /><HallOfFame /></>}
      <Footer />
    </div>
  );
}
