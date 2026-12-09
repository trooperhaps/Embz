import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { ShoppingBag } from "lucide-react";
import { useStore } from "@/context/StoreContext";

export function Header() {
  const { settings, count, setCartOpen } = useStore();
  const brand = settings?.brand;
  return (
    <header className="sticky top-0 z-50 border-b border-[var(--line)] bg-[#08080A]/85 backdrop-blur-xl" data-testid="site-header">
      <div className="flex h-16 items-center justify-between px-5 sm:px-10">
        <Link to="/" className="group flex items-center gap-3" data-testid="header-logo-link" data-cursor="home">
          <span className="font-display text-3xl uppercase leading-none tracking-tight transition-colors group-hover:text-accent">
            {brand?.logo_text || brand?.name || ""}
          </span>
          <span className="hidden font-mono text-[10px] uppercase tracking-[0.3em] text-[var(--muted-ink)] sm:inline">
            {brand?.slogan}
          </span>
        </Link>
        <nav className="flex items-center gap-6 font-mono text-xs uppercase tracking-[0.2em]">
          <Link to="/shop" className="bg-accent px-4 py-2 font-heading font-black text-[#08080A] transition-opacity hover:opacity-85" data-testid="nav-shop-link" aria-label="Shop EMBZ clothing and products">SHOP</Link>
          <a href="/#manifesto" className="hidden text-[var(--ink2)] transition-colors hover:text-white sm:inline" data-testid="nav-manifesto-link">Manifesto</a>
          <a href="/#drop-alert" className="hidden text-[var(--ink2)] transition-colors hover:text-white md:inline" data-testid="nav-alerts-link">Drop Alerts</a>
          <motion.button whileTap={{ scale: 0.92 }} onClick={() => setCartOpen(true)} data-cursor="bag"
            className="relative flex items-center gap-2 border border-[var(--line)] px-4 py-2 transition-colors hover:border-[var(--accent)] hover:text-accent"
            data-testid="header-cart-button">
            <ShoppingBag size={15} /> Bag
            <motion.span key={count} initial={{ scale: 1.6 }} animate={{ scale: 1 }}
              className="ml-1 min-w-[20px] bg-accent px-1 text-center text-[10px] font-bold text-[#08080A]" data-testid="header-cart-count">
              {count}
            </motion.span>
          </motion.button>
        </nav>
      </div>
    </header>
  );
}
