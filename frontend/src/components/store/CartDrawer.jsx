import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Minus, Plus, X, ArrowRight, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useStore } from "@/context/StoreContext";
import { api, errMsg, mediaUrl, money } from "@/lib/api";

export function CartDrawer() {
  const { cart, cartOpen, setCartOpen, updateQty, subtotal, settings, discounts, setDiscount, removeDiscount } = useStore();
  const [busy, setBusy] = useState(false);
  const [codeIn, setCodeIn] = useState("");
  const [codes, setCodes] = useState([]);
  const [checkoutEmail, setCheckoutEmail] = useState("");
  // One key per checkout attempt: retrying after a network failure reuses it
  // (server returns the same session); changing the cart starts a new attempt.
  const checkoutKey = useRef(null);
  useEffect(() => { checkoutKey.current = null; }, [cart, discounts, checkoutEmail]);
  const needsEmail = codes.some((code) => code.requires_email);
  const closeRef = useRef(null);
  const returnFocusRef = useRef(null);
  const maxQty = settings?.commerce?.max_qty_per_item || 10;
  useEffect(() => {
    if (!cartOpen) return undefined;
    returnFocusRef.current = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => { if (e.key === "Escape") setCartOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      returnFocusRef.current?.focus?.();
    };
  }, [cartOpen, setCartOpen]);
  useEffect(() => {
    if (!cartOpen) return;
    const controller = new AbortController();
    Promise.all(discounts.map((d) => api.get(`/discounts/${encodeURIComponent(d)}`, { signal: controller.signal })
      .then((r) => r.data)
      .catch((e) => {
        if (e.response?.status === 404) removeDiscount(d);
        return null;
      })))
      .then((r) => { if (!controller.signal.aborted) setCodes(r.filter(Boolean)); });
    return () => controller.abort();
  }, [discounts, removeDiscount, cartOpen]);
  const label = (d) => (d.kind === "free_shipping" ? "Free shipping" : d.kind === "credit" ? `${money(d.amount_cents, cur)} credit` : `${d.percent}% off`);
  const applyCode = async () => {
    try { const { data } = await api.get(`/discounts/${encodeURIComponent(codeIn.trim())}`); setDiscount(data.code); setCodes((c) => [...c.filter((x) => x.code !== data.code), data]); setCodeIn(""); toast.success(`${label(data)} applied`); }
    catch (e) { toast.error(errMsg(e)); }
  };
  const c = settings?.commerce;
  const cur = c?.currency || "aud";
  const maxPct = settings?.rewards?.max_stack_percent ?? 50;
  const pct = Math.min(maxPct, codes.filter((d) => d.kind === "percent").reduce((a, d) => a + d.percent, 0));
  const afterPct = subtotal - Math.round((subtotal * pct) / 100);
  const credit = Math.min(codes.filter((d) => d.kind === "credit").reduce((a, d) => a + d.amount_cents, 0), Math.max(0, afterPct - 50));
  const off = subtotal - afterPct + credit;
  const threshold = c?.free_shipping_threshold_cents || 0;
  const free = (threshold && subtotal >= threshold) || codes.some((d) => d.kind === "free_shipping");
  const shipping = cart.length ? (free ? 0 : c?.shipping_flat_cents || 0) : 0;
  const barPct = threshold ? Math.min(100, (subtotal / threshold) * 100) : 100;

  const checkout = async () => {
    if (needsEmail && !checkoutEmail.trim()) {
      toast.error("Enter the email that received your reward.");
      return;
    }
    setBusy(true);
    try {
      if (!checkoutKey.current) {
        checkoutKey.current = window.crypto?.randomUUID
          ? window.crypto.randomUUID()
          : `ck-${Date.now()}-${Math.random().toString(16).slice(2)}`;
      }
      const { data } = await api.post("/checkout", {
        items: cart.map((i) => ({ product_id: i.product_id, size: i.size, color: i.color, quantity: i.quantity })),
        origin_url: window.location.origin,
        discount_codes: discounts,
        checkout_key: checkoutKey.current,
        ...(needsEmail ? { email: checkoutEmail.trim() } : {}),
      });
      window.location.href = data.checkout_url;
    } catch (e) {
      toast.error(errMsg(e));
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {cartOpen && (
        <>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setCartOpen(false)}
            className="fixed inset-0 z-[70] bg-black/70 backdrop-blur-sm" data-testid="cart-backdrop" />
          <motion.aside initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }} transition={{ type: "spring", damping: 28, stiffness: 260 }}
            role="dialog" aria-modal="true" aria-label="Shopping bag"
            className="fixed right-0 top-0 z-[80] flex h-full w-full max-w-md flex-col border-l border-[var(--line)] bg-[#0B0B0E]" data-testid="cart-drawer">
            <div className="flex items-center justify-between border-b border-[var(--line)] p-6">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-accent">Your Bag</p>
                <h3 className="font-display text-3xl uppercase">{cart.length ? `${cart.length} piece${cart.length > 1 ? "s" : ""}` : "Empty"}</h3>
              </div>
              <button ref={closeRef} onClick={() => setCartOpen(false)} aria-label="Close bag" className="border border-[var(--line)] p-2 hover:border-white" data-testid="cart-close-button"><X size={18} /></button>
            </div>
            {threshold > 0 && cart.length > 0 && (
              <div className="border-b border-[var(--line)] px-6 py-4" data-testid="free-shipping-progress">
                <p className="mb-2 font-mono text-[11px] uppercase tracking-wider text-[var(--ink2)]">
                  {free ? "Free shipping unlocked" : `${money(threshold - subtotal, cur)} away from free shipping`}
                </p>
                <div className="h-1 bg-[var(--line)]"><motion.div animate={{ width: `${barPct}%` }} className="h-full bg-accent" /></div>
              </div>
            )}
            <div className="flex-1 space-y-4 overflow-y-auto p-6">
              {!cart.length && <p className="font-mono text-sm text-[var(--muted-ink)]" data-testid="cart-empty-message">Nothing in here yet. The drop is waiting.</p>}
              {cart.map((i) => (
                <motion.div layout key={i.key} className="flex gap-4 border border-[var(--line)] p-3" data-testid={`cart-item-${i.product_id}`}>
                  <div className="h-24 w-20 flex-shrink-0 bg-[var(--card)]">{i.image && <img src={mediaUrl(i.image)} alt={i.name} className="h-full w-full object-cover" />}</div>
                  <div className="flex flex-1 flex-col justify-between">
                    <div>
                      <p className="font-heading text-sm font-bold uppercase">{i.name}</p>
                      <p className="font-mono text-[11px] text-[var(--muted-ink)]">{[i.size, i.color].filter(Boolean).join(" / ")}</p>
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center border border-[var(--line)]">
                        <button aria-label={`Decrease quantity for ${i.name}`} className="p-2.5 hover:text-accent" onClick={() => updateQty(i.key, i.quantity - 1)} data-testid={`cart-item-decrease-${i.product_id}`}><Minus size={12} /></button>
                        <span className="w-8 text-center font-mono text-xs" data-testid={`cart-item-qty-${i.product_id}`}>{i.quantity}</span>
                        <button aria-label={`Increase quantity for ${i.name}`} disabled={i.quantity >= maxQty} className="p-2.5 hover:text-accent disabled:opacity-40" onClick={() => updateQty(i.key, Math.min(i.quantity + 1, maxQty))} data-testid={`cart-item-increase-${i.product_id}`}><Plus size={12} /></button>
                      </div>
                      <span className="font-mono text-sm">{money(i.price_cents * i.quantity, cur)}</span>
                    </div>
                  </div>
                </motion.div>
              ))}
            </div>
            {cart.length > 0 && (
              <div className="space-y-2 border-t border-[var(--line)] p-6 font-mono text-sm">
                <div className="flex justify-between text-[var(--ink2)]"><span>Subtotal</span><span data-testid="cart-subtotal">{money(subtotal, cur)}</span></div>
                {codes.map((d) => (
                  <div key={d.code} className="flex items-center justify-between text-gold" data-testid={`cart-discount-line-${d.code}`}>
                    <span className="flex items-center gap-2">{d.code} · {label(d)} <button aria-label={`Remove discount ${d.code}`} onClick={() => removeDiscount(d.code)} className="text-[var(--muted-ink)] hover:text-white" data-testid={`cart-discount-remove-${d.code}`}><X size={12} /></button></span>
                  </div>
                ))}
                {off > 0 && <div className="flex justify-between text-gold" data-testid="cart-discount-total"><span>Rewards{pct >= maxPct ? ` (max ${maxPct}%)` : ""}</span><span>−{money(off, cur)}</span></div>}
                {codes.length < 5 && (
                  <div className="flex border border-[var(--line)] focus-within:border-[var(--accent)]">
                    <input aria-label="Discount code" value={codeIn} onChange={(e) => setCodeIn(e.target.value)} placeholder="Discount code" className="flex-1 bg-transparent px-3 py-2 text-xs uppercase outline-none" data-testid="cart-discount-input" />
                    <button onClick={applyCode} disabled={!codeIn.trim()} className="px-3 text-[10px] uppercase tracking-widest hover:text-accent disabled:opacity-40" data-testid="cart-discount-apply">Apply</button>
                  </div>
                )}
                <div className="flex justify-between text-[var(--ink2)]"><span>Shipping</span><span>{shipping ? money(shipping, cur) : "FREE"}</span></div>
                <div className="flex justify-between pt-2 text-base text-white"><span>Estimated total</span><span data-testid="cart-total">{money(subtotal + shipping - off, cur)}</span></div>
                {needsEmail && (
                  <label className="block space-y-1 text-xs text-[var(--ink2)]">
                    Email that received your reward
                    <input type="email" autoComplete="email" value={checkoutEmail} onChange={(e) => setCheckoutEmail(e.target.value)}
                      className="w-full border border-[var(--line)] bg-transparent px-3 py-2 text-base text-white"
                      data-testid="cart-reward-email" />
                  </label>
                )}
                <motion.button whileTap={{ scale: 0.97 }} onClick={checkout} disabled={busy} data-cursor="pay"
                  className="group mt-4 flex w-full items-center justify-center gap-3 bg-accent py-4 font-heading text-sm font-black uppercase tracking-widest text-[#08080A] transition-colors hover:bg-white disabled:opacity-60"
                  data-testid="checkout-button">
                  {busy ? <Loader2 className="animate-spin" size={16} /> : <>Secure Checkout <ArrowRight size={16} className="transition-transform group-hover:translate-x-1" /></>}
                </motion.button>
                <p className="pt-1 text-center text-[10px] uppercase tracking-widest text-[var(--muted-ink)]">Final prices, discounts, shipping and tax are confirmed at checkout.</p>
              </div>
            )}
          </motion.aside>
        </>
      )}
    </AnimatePresence>
  );
}
