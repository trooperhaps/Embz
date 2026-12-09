import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { readStoredArray, writeBrowserStorage } from "@/lib/browserStorage";
import { api, track } from "@/lib/api";
import { awardXP } from "@/context/GameContext";

const StoreCtx = createContext(null);
export const useStore = () => useContext(StoreCtx);

const loadCart = () => readStoredArray("localStorage", "embz_cart").filter((item) =>
  item && typeof item.key === "string" && Number.isSafeInteger(item.quantity) && Number.isSafeInteger(item.price_cents));

export function StoreProvider({ children }) {
  const [settings, setSettings] = useState(null);
  const [cart, setCart] = useState(loadCart);
  const [cartOpen, setCartOpen] = useState(false);
  const [discounts, setDiscounts] = useState(() => readStoredArray("localStorage", "embz_codes").filter((code) => typeof code === "string"));
  useEffect(() => writeBrowserStorage("localStorage", "embz_codes", JSON.stringify(discounts)), [discounts]);
  const setDiscount = useCallback((c) => setDiscounts((d) => (d.includes(c) ? d : [...d, c].slice(-5))), []);
  const removeDiscount = useCallback((c) => setDiscounts((d) => d.filter((x) => x !== c)), []);

  const refreshSettings = useCallback(() => api.get("/settings/public").then((r) => setSettings(r.data)).catch(() => {}), []);
  useEffect(() => { refreshSettings(); }, [refreshSettings]);
  useEffect(() => writeBrowserStorage("localStorage", "embz_cart", JSON.stringify(cart)), [cart]);

  useEffect(() => {
    if (!settings) return;
    const r = document.documentElement.style;
    if (settings.theme?.accent) r.setProperty("--accent", settings.theme.accent);
    if (settings.theme?.secondary_accent) r.setProperty("--volt", settings.theme.secondary_accent);
    if (settings.theme?.highlight) r.setProperty("--gold", settings.theme.highlight);
    if (settings.seo?.title) document.title = settings.seo.title;
  }, [settings]);

  const addToCart = useCallback((product, size, color, quantity = 1) => {
    window.dispatchEvent(new CustomEvent("embz:xp", { detail: { id: "bagged", pts: 300, label: "Stage clear: piece bagged" } }));
    const key = `${product.id}|${size}|${color}`;
    setCart((c) => {
      const found = c.find((i) => i.key === key);
      if (found) return c.map((i) => (i.key === key ? { ...i, quantity: Math.min(i.quantity + quantity, settings?.commerce?.max_qty_per_item || 10) } : i));
      return [...c, { key, product_id: product.id, name: product.name, price_cents: product.price_cents,
        image: product.images?.[0] || "", size, color, quantity }];
    });
    track("add_to_cart", { product_id: product.id });
    awardXP(null, 500);
    awardXP("first_cop", 1500, "Achievement: First piece secured");
    setCartOpen(true);
  }, [settings]);

  const maxQty = settings?.commerce?.max_qty_per_item || 10;
  const updateQty = (key, q) => setCart((c) => (q <= 0 ? c.filter((i) => i.key !== key)
    : c.map((i) => (i.key === key ? { ...i, quantity: Math.min(q, maxQty) } : i))));
  const clearCart = useCallback(() => setCart([]), []);
  const count = cart.reduce((a, i) => a + i.quantity, 0);
  const subtotal = cart.reduce((a, i) => a + i.quantity * i.price_cents, 0);

  const value = useMemo(() => ({ settings, refreshSettings, cart, cartOpen, setCartOpen, addToCart, updateQty, clearCart, count, subtotal, discounts, setDiscount, removeDiscount }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings, cart, cartOpen, count, subtotal, discounts, setDiscount, removeDiscount]);
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}
