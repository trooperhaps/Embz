import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, track } from "@/lib/api";
import { awardXP } from "@/context/GameContext";

const StoreCtx = createContext(null);
export const useStore = () => useContext(StoreCtx);

const loadCart = () => {
  try {
    return JSON.parse(localStorage.getItem("embz_cart") || "[]");
  } catch {
    return [];
  }
};

export function StoreProvider({ children }) {
  const [settings, setSettings] = useState(null);
  const [cart, setCart] = useState(loadCart);
  const [cartOpen, setCartOpen] = useState(false);
  const [discounts, setDiscounts] = useState(() => { try { return JSON.parse(localStorage.getItem("embz_codes") || "[]"); } catch { return []; } });
  useEffect(() => localStorage.setItem("embz_codes", JSON.stringify(discounts)), [discounts]);
  const setDiscount = useCallback((c) => setDiscounts((d) => (d.includes(c) ? d : [...d, c].slice(-5))), []);
  const removeDiscount = useCallback((c) => setDiscounts((d) => d.filter((x) => x !== c)), []);

  const refreshSettings = useCallback(() => api.get("/settings/public").then((r) => setSettings(r.data)).catch(() => {}), []);
  useEffect(() => { refreshSettings(); }, [refreshSettings]);
  useEffect(() => localStorage.setItem("embz_cart", JSON.stringify(cart)), [cart]);

  useEffect(() => {
    if (!settings) return;
    const r = document.documentElement.style;
    r.setProperty("--accent", settings.theme.accent);
    r.setProperty("--volt", settings.theme.secondary_accent);
    r.setProperty("--gold", settings.theme.highlight);
    document.title = settings.seo.title;
  }, [settings]);

  const addToCart = useCallback((product, size, color, quantity = 1) => {
    window.dispatchEvent(new CustomEvent("embz:xp", { detail: { id: "bagged", pts: 300, label: "Stage clear: piece bagged" } }));
    const key = `${product.id}|${size}|${color}`;
    setCart((c) => {
      const found = c.find((i) => i.key === key);
      if (found) return c.map((i) => (i.key === key ? { ...i, quantity: i.quantity + quantity } : i));
      return [...c, { key, product_id: product.id, name: product.name, price_cents: product.price_cents,
        image: product.images?.[0] || "", size, color, quantity }];
    });
    track("add_to_cart", { product_id: product.id });
    awardXP(null, 500);
    awardXP("first_cop", 1500, "Achievement: First piece secured");
    setCartOpen(true);
  }, []);

  const updateQty = (key, q) => setCart((c) => (q <= 0 ? c.filter((i) => i.key !== key) : c.map((i) => (i.key === key ? { ...i, quantity: q } : i))));
  const clearCart = () => setCart([]);
  const count = cart.reduce((a, i) => a + i.quantity, 0);
  const subtotal = cart.reduce((a, i) => a + i.quantity * i.price_cents, 0);

  const value = useMemo(() => ({ settings, refreshSettings, cart, cartOpen, setCartOpen, addToCart, updateQty, clearCart, count, subtotal, discounts, setDiscount, removeDiscount }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings, cart, cartOpen, count, subtotal, discounts, setDiscount, removeDiscount]);
  return <StoreCtx.Provider value={value}>{children}</StoreCtx.Provider>;
}
