import { useRef } from "react";
import { Link } from "react-router-dom";
import { motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { mediaUrl, money } from "@/lib/api";
import { useStore } from "@/context/StoreContext";
import { awardXP } from "@/context/GameContext";
import { isNew } from "@/lib/shop";

export function ProductCard({ p, index, big }) {
  const { settings, addToCart } = useStore();
  const ref = useRef(null);
  const mx = useMotionValue(0.5), my = useMotionValue(0.5);
  const rx = useSpring(useTransform(my, [0, 1], [8, -8]), { stiffness: 200, damping: 20 });
  const ry = useSpring(useTransform(mx, [0, 1], [-8, 8]), { stiffness: 200, damping: 20 });
  const tilt = settings?.motion?.tilt_cards;
  const cur = settings?.commerce?.currency;
  const low = settings?.commerce?.low_stock_threshold ?? 5;
  const onMove = (e) => {
    const r = ref.current.getBoundingClientRect();
    mx.set((e.clientX - r.left) / r.width);
    my.set((e.clientY - r.top) / r.height);
  };
  const reset = () => { mx.set(0.5); my.set(0.5); };
  const sizes = p.sizes || [];
  const soldOut = p.stock <= 0;
  // Quick add only when no choice is needed; otherwise send shoppers to the
  // product page to pick size/colour (never guess a size for them).
  const quickAdd = !soldOut && sizes.length <= 1 && (p.colors || []).length <= 1;

  return (
    <motion.div initial={{ opacity: 0, y: 40 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}
      transition={{ delay: (index % 4) * 0.08, duration: 0.6 }} style={{ perspective: 1000 }}
      className={big ? "sm:col-span-2 lg:col-span-6 lg:row-span-2" : "lg:col-span-3"}>
      <Link to={`/product/${p.id}`} data-testid={`product-card-${p.id}`} data-cursor="view">
        <motion.div ref={ref} onMouseMove={tilt ? onMove : undefined} onMouseLeave={reset} onMouseEnter={() => awardXP(`look_${p.id}`, 50)}
          style={tilt ? { rotateX: rx, rotateY: ry, transformStyle: "preserve-3d" } : {}}
          className="game-card group relative border border-[var(--line)] bg-[var(--card)] transition-[border-color,box-shadow] duration-300 hover:border-[var(--accent)]">
          <div className={`relative overflow-hidden ${big ? "aspect-[4/5] lg:aspect-auto lg:h-[640px]" : "aspect-[3/4]"}`}>
            {p.images?.[0] ? (
              <>
                <img loading="lazy" decoding="async" src={mediaUrl(p.images[0])} alt={p.name} className="hdr-img h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
                {p.images[1] && <img loading="lazy" decoding="async" src={mediaUrl(p.images[1])} alt="" className="absolute inset-0 h-full w-full object-cover opacity-0 transition-opacity duration-500 group-hover:opacity-100" />}
              </>
            ) : (
              <div className="grid-lines flex h-full items-center justify-center font-display text-5xl uppercase text-[var(--line)]">{p.name.slice(0, 2)}</div>
            )}
            <div className="absolute left-3 top-3 flex flex-col items-start gap-1">
              {p.category && <span className="bg-[#08080A]/85 px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-widest text-white backdrop-blur" data-testid={`product-card-category-${p.id}`}>{p.category}</span>}
              {isNew(p) && <span className="bg-white px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-widest text-[#08080A]">New</span>}
              {p.drop_label && <span className="bg-accent px-2 py-1 font-mono text-[10px] font-bold uppercase tracking-widest text-[#08080A]">{p.drop_label}</span>}
              {settings?.commerce?.show_stock_badges && p.stock > 0 && p.stock <= low && <span className="bg-[var(--gold)] px-2 py-1 font-mono text-[10px] font-bold uppercase text-[#08080A]">Last {p.stock}</span>}
              {p.stock <= 0 && <span className="bg-white px-2 py-1 font-mono text-[10px] font-bold uppercase text-[#08080A]">Sold out</span>}
            </div>
            <div className="absolute inset-x-0 bottom-0 translate-y-full bg-[#08080A]/90 p-3 font-mono text-[10px] uppercase tracking-widest backdrop-blur transition-transform duration-300 group-hover:translate-y-0">
              {p.sizes?.length ? `Sizes ${p.sizes.join(" · ")} — Quick view` : "Quick view"}
            </div>
          </div>
          <div className="flex items-start justify-between gap-3 p-4" style={{ transform: "translateZ(30px)" }}>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.25em] text-[var(--muted-ink)]">{String(index + 1).padStart(3, "0")} / {p.category}</p>
              <h3 className={`font-heading font-black uppercase tracking-tight ${big ? "text-2xl" : "text-base"}`}>{p.name}</h3>
              <p className="mt-1 font-mono text-[11px] uppercase tracking-widest text-[var(--muted-ink)]" data-testid={`product-card-sizes-${p.id}`}>
                {sizes.length ? `${sizes.length} size${sizes.length === 1 ? "" : "s"}: ${sizes.join(" · ")}` : "One size"}
              </p>
              {(p.colors || []).length > 0 && (
                <p className="mt-2 flex items-center gap-1.5" aria-label={`Colours: ${p.colors.map((c) => c.name).join(", ")}`}>
                  {p.colors.slice(0, 6).map((c) => (
                    <span key={c.name} title={c.name} className="inline-block h-3.5 w-3.5 rounded-full border border-white/40" style={{ background: c.hex || "#111111" }} />
                  ))}
                  {p.colors.length > 6 && <span className="font-mono text-[10px] text-[var(--muted-ink)]">+{p.colors.length - 6}</span>}
                </p>
              )}
            </div>
            <div className="text-right font-mono text-sm">
              <p data-testid={`product-card-price-${p.id}`}>{money(p.price_cents, cur)}</p>
              {settings?.commerce?.show_compare_price && p.compare_at_cents > p.price_cents && (
                <p className="text-xs text-[var(--muted-ink)] line-through">{money(p.compare_at_cents, cur)}</p>
              )}
            </div>
          </div>
        </motion.div>
      </Link>
      <div className="border border-t-0 border-[var(--line)] bg-[var(--card)] p-3">
        {soldOut ? (
          <span className="block py-2 text-center font-mono text-[11px] uppercase tracking-widest text-[var(--muted-ink)]">Sold out</span>
        ) : quickAdd ? (
          <button type="button" onClick={() => addToCart(p, sizes[0] || "", p.colors?.[0]?.name || "", 1)}
            aria-label={`Add ${p.name} to bag`} data-testid={`product-card-quick-add-${p.id}`}
            className="w-full bg-accent py-2.5 font-mono text-[11px] font-bold uppercase tracking-widest text-[#08080A] transition-opacity hover:opacity-85">
            Add to bag — {money(p.price_cents, cur)}
          </button>
        ) : (
          <Link to={`/product/${p.id}`} aria-label={`Choose size and colour for ${p.name}`} data-testid={`product-card-choose-${p.id}`}
            className="block border border-[var(--line)] py-2.5 text-center font-mono text-[11px] font-bold uppercase tracking-widest transition-colors hover:border-[var(--accent)] hover:text-accent">
            Choose size{sizes.length > 1 ? ` (${sizes.length} sizes)` : ""} — {money(p.price_cents, cur)}
          </Link>
        )}
      </div>
    </motion.div>
  );
}
