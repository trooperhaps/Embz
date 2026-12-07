import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowLeft, Minus, Plus, Zap } from "lucide-react";
import { toast } from "sonner";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { useStore } from "@/context/StoreContext";
import { api, mediaUrl, money, track } from "@/lib/api";
import { Header } from "@/components/store/Header";
import { CartDrawer } from "@/components/store/CartDrawer";
import { Footer } from "@/components/store/Footer";

function ZoomImage({ src, alt }) {
  const [o, setO] = useState("50% 50%");
  const [z, setZ] = useState(false);
  return (
    <div className="relative aspect-[4/5] overflow-hidden border border-[var(--line)] bg-[var(--card)]" data-cursor="zoom"
      onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setO(`${((e.clientX - r.left) / r.width) * 100}% ${((e.clientY - r.top) / r.height) * 100}%`); }}
      onMouseEnter={() => setZ(true)} onMouseLeave={() => setZ(false)} data-testid="product-main-image">
      {src ? <img decoding="async" src={src} alt={alt} style={{ transformOrigin: o, transform: z ? "scale(1.9)" : "scale(1)" }} className="h-full w-full object-cover transition-transform duration-300" />
        : <div className="grid-lines h-full w-full" />}
    </div>
  );
}

export default function ProductPage() {
  const { id } = useParams();
  const { settings, addToCart } = useStore();
  const [p, setP] = useState(null);
  const [err, setErr] = useState("");
  const [img, setImg] = useState(0);
  const [size, setSize] = useState("");
  const [color, setColor] = useState("");
  const [qty, setQty] = useState(1);

  useEffect(() => {
    const controller = new AbortController();
    setErr("");
    setP(null);
    setImg(0);
    setQty(1);
    api.get(`/products/${encodeURIComponent(id)}`, { signal: controller.signal }).then((r) => {
      setP(r.data);
      const ss = r.data.size_stock || {};
      setSize(r.data.sizes?.find((s) => ss[s] === undefined || ss[s] > 0) || "");
      setColor(r.data.colors?.[0]?.name || "");
      track("product_view", { product_id: id });
    }).catch((e) => {
      if (!controller.signal.aborted) setErr(e.response?.status === 404 ? "Piece not found." : "Could not load this piece. Try refreshing.");
    });
    return () => controller.abort();
  }, [id]);

  const cur = settings?.commerce?.currency;
  const max = settings?.commerce?.max_qty_per_item || 10;
  const ss = p?.size_stock || {};
  const sizeLeft = size && ss[size] !== undefined ? ss[size] : null;
  const soldOut = p && (p.stock <= 0 || sizeLeft === 0);
  const add = () => {
    if (p.sizes?.length && !size) return toast.error("Pick a size");
    addToCart(p, size, color, qty);
  };

  return (
    <div data-testid="product-page">
      <Header />
      <CartDrawer />
      <div className="px-5 py-8 sm:px-10">
        <Link to="/" className="mb-8 inline-flex items-center gap-2 font-mono text-xs uppercase tracking-widest text-[var(--ink2)] hover:text-white" data-testid="product-back-link"><ArrowLeft size={14} /> Back to drop</Link>
        {err && <p role="alert" className="font-display text-5xl uppercase" data-testid="product-not-found">{err}</p>}
        {!p && !err && <div className="h-[70vh] animate-pulse bg-[var(--card)]" />}
        {p && (
          <div className="grid gap-10 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <ZoomImage src={mediaUrl(p.images?.[img])} alt={p.name} />
              {p.images?.length > 1 && (
                <div className="mt-3 flex flex-wrap gap-3">
                  {p.images.map((im, i) => (
                    <button key={im} onClick={() => setImg(i)} aria-label={`Show product image ${i + 1}`} aria-pressed={i === img} data-testid={`product-thumb-${i}`}
                      className={`h-24 w-20 overflow-hidden border ${i === img ? "border-[var(--accent)]" : "border-[var(--line)]"}`}>
                      <img loading="lazy" decoding="async" src={mediaUrl(im)} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <motion.div initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} className="space-y-8 lg:col-span-5 lg:sticky lg:top-24 lg:self-start">
              <div>
                <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-accent">{p.drop_label || p.category}</p>
                <h1 className="font-display text-5xl uppercase leading-[0.9] sm:text-6xl" data-testid="product-name">{p.name}</h1>
                <div className="mt-4 flex items-baseline gap-3 font-mono">
                  <span className="text-2xl" data-testid="product-price">{money(p.price_cents, cur)}</span>
                  {settings?.commerce?.show_compare_price && p.compare_at_cents > p.price_cents && <span className="text-[var(--muted-ink)] line-through">{money(p.compare_at_cents, cur)}</span>}
                </div>
              </div>
              <p className="whitespace-pre-line font-mono text-sm leading-relaxed text-[var(--ink2)]" data-testid="product-description">{p.description}</p>
              {p.colors?.length > 0 && (
                <div>
                  <p className="mb-3 font-mono text-[11px] uppercase tracking-widest text-[var(--ink2)]">Colour — <span className="text-white">{color}</span></p>
                  <div className="flex flex-wrap gap-3">
                    {p.colors.map((c) => (
                      <button key={c.name} onClick={() => setColor(c.name)} title={c.name} aria-label={c.name} aria-pressed={color === c.name} data-testid={`product-color-${c.name}`}
                        className={`h-10 w-10 border-2 transition-transform hover:scale-110 ${color === c.name ? "border-[var(--accent)]" : "border-[var(--line)]"}`} style={{ background: c.hex }} />
                    ))}
                  </div>
                </div>
              )}
              {p.sizes?.length > 0 && (
                <div>
                  <p className="mb-3 font-mono text-[11px] uppercase tracking-widest text-[var(--ink2)]">Size</p>
                  <div className="flex flex-wrap gap-2">
                    {p.sizes.map((s) => {
                      const out = ss[s] === 0;
                      return (
                        <button key={s} onClick={() => !out && setSize(s)} disabled={out} title={out ? "Sold out" : ""} data-testid={`product-size-${s}`}
                          className={`relative min-w-[52px] overflow-hidden border px-3 py-3 font-mono text-xs transition-colors ${out ? "cursor-not-allowed border-[var(--line)] text-[var(--muted-ink)] line-through" : size === s ? "border-white bg-white text-[#08080A]" : "border-[var(--line)] hover:border-white"}`}>
                          {s}{out && <span className="absolute inset-0 m-auto h-px w-[140%] -rotate-[30deg] bg-accent" />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <div className="flex flex-wrap gap-3">
                <div className="flex items-center border border-[var(--line)]">
                  <button className="p-4 hover:text-accent" onClick={() => setQty(Math.max(1, qty - 1))} data-testid="product-qty-decrease"><Minus size={14} /></button>
                  <span className="w-8 text-center font-mono" data-testid="product-qty">{qty}</span>
                  <button className="p-4 hover:text-accent" onClick={() => setQty(Math.min(max, qty + 1))} data-testid="product-qty-increase"><Plus size={14} /></button>
                </div>
                <motion.button whileTap={{ scale: 0.96 }} onClick={add} disabled={soldOut} data-cursor="add"
                  className="flex flex-1 items-center justify-center gap-2 bg-accent font-heading text-sm font-black uppercase tracking-widest text-[#08080A] transition-colors hover:bg-white disabled:bg-[var(--line)] disabled:text-[var(--muted-ink)]"
                  data-testid="add-to-cart-button">
                  <Zap size={16} /> {soldOut ? "Sold out" : "Add to bag"}
                </motion.button>
              </div>
              {(() => { const left = sizeLeft ?? p.stock; return left > 0 && left <= (settings?.commerce?.low_stock_threshold ?? 5) && <p className="font-mono text-xs uppercase text-gold" data-testid="product-low-stock">Only {left} left{sizeLeft !== null ? ` in ${size}` : ""}</p>; })()}
              <Accordion type="multiple" className="border-t border-[var(--line)]">
                {p.materials && <AccordionItem value="m"><AccordionTrigger className="font-mono text-xs uppercase tracking-widest" data-testid="product-materials-toggle">Materials</AccordionTrigger><AccordionContent className="font-mono text-sm text-[var(--ink2)]">{p.materials}</AccordionContent></AccordionItem>}
                {p.fit_notes && <AccordionItem value="f"><AccordionTrigger className="font-mono text-xs uppercase tracking-widest" data-testid="product-fit-toggle">Fit & sizing</AccordionTrigger><AccordionContent className="font-mono text-sm text-[var(--ink2)]">{p.fit_notes}</AccordionContent></AccordionItem>}
                <AccordionItem value="s"><AccordionTrigger className="font-mono text-xs uppercase tracking-widest" data-testid="product-shipping-toggle">Shipping</AccordionTrigger>
                  <AccordionContent className="font-mono text-sm text-[var(--ink2)]">Flat {money(settings?.commerce?.shipping_flat_cents, cur)}{settings?.commerce?.free_shipping_threshold_cents ? `, free over ${money(settings.commerce.free_shipping_threshold_cents, cur)}` : ""}. Secure checkout via Stripe.</AccordionContent></AccordionItem>
              </Accordion>
            </motion.div>
          </div>
        )}
      </div>
      <Footer />
    </div>
  );
}
