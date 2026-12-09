import { Link, useLocation } from "react-router-dom";
import { ShoppingBag } from "lucide-react";

export function FloatingShopButton() {
  const { pathname } = useLocation();
  if (pathname === "/shop" || pathname.startsWith("/product/") || pathname.startsWith("/admin")) return null;
  return (
    <Link to="/shop" data-testid="floating-shop-button" aria-label="Shop EMBZ clothing and products"
      className="fixed right-4 z-[90] flex items-center gap-2 bg-accent px-5 py-3.5 font-heading text-sm font-black uppercase tracking-widest text-[#08080A] shadow-[0_8px_30px_rgba(0,0,0,0.55)] transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:hidden"
      style={{ bottom: "calc(1rem + env(safe-area-inset-bottom))" }}>
      <ShoppingBag size={17} aria-hidden="true" /> Shop
    </Link>
  );
}
