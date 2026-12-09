import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { Activity, Bot, Boxes, Rocket, Truck, ExternalLink, Gauge, LogOut, Megaphone, Plug, Settings, ShoppingCart } from "lucide-react";
import { adminApi, getToken, setToken } from "@/lib/api";
import { designShareId } from "@/lib/designShare";
import { useStore } from "@/context/StoreContext";

const NAV = [
  ["", "Overview", Gauge], ["ai", "AI Design", Bot], ["products", "Products", Boxes], ["orders", "Orders", ShoppingCart], ["fulfilment", "Fulfilment", Truck], ["drops", "Drops", Rocket],
  ["marketing", "Marketing", Megaphone], ["integrations", "Integrations", Plug], ["settings", "Settings", Settings],
];

export default function AdminLayout() {
  const nav = useNavigate();
  const { pathname, hash } = useLocation();
  const returnHash = pathname === "/admin/ai" && designShareId(hash) ? hash : "";
  const { settings } = useStore();
  const [ok, setOk] = useState(false);
  const [clock, setClock] = useState(new Date());
  useEffect(() => {
    if (!getToken()) return nav("/admin/gate" + returnHash, { replace: true });
    adminApi.get("/me").then(() => setOk(true)).catch(() => nav("/admin/gate" + returnHash, { replace: true }));
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, [nav, returnHash]);
  const logout = async () => { await adminApi.post("/logout").catch(() => {}); setToken(null); nav("/admin/gate"); };
  if (!ok) return <div className="flex min-h-screen items-center justify-center font-mono text-xs uppercase tracking-widest text-[var(--muted-ink)]">Verifying session…</div>;

  return (
    <div className="flex min-h-screen bg-[#08080A]" data-testid="admin-layout">
      <aside className="sticky top-0 hidden h-screen w-60 flex-shrink-0 flex-col border-r border-[var(--line)] bg-[#0B0B0E] md:flex">
        <div className="border-b border-[var(--line)] p-5">
          <p className="font-display text-3xl uppercase">{settings?.brand?.logo_text}</p>
          <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-accent">Command center</p>
        </div>
        <nav className="flex-1 space-y-1 p-3">
          {NAV.map(([to, label, Icon]) => (
            <NavLink key={to} to={`/admin${to ? "/" + to : ""}`} end={!to} data-testid={`admin-nav-${to || "overview"}`}
              className={({ isActive }) => `group relative flex items-center gap-3 px-3 py-2.5 font-mono text-xs uppercase tracking-widest transition-colors ${isActive ? "bg-[var(--card)] text-white" : "text-[var(--ink2)] hover:text-white"}`}>
              {({ isActive }) => (<>
                {isActive && <motion.span layoutId="nav-ind" className="absolute left-0 top-0 h-full w-0.5 bg-accent" />}
                <Icon size={15} className={isActive ? "text-accent" : ""} /> {label}
              </>)}
            </NavLink>
          ))}
        </nav>
        <div className="space-y-1 border-t border-[var(--line)] p-3">
          <a href="/" target="_blank" rel="noreferrer" className="flex items-center gap-3 px-3 py-2 font-mono text-xs uppercase tracking-widest text-[var(--ink2)] hover:text-white" data-testid="admin-view-store-link"><ExternalLink size={14} /> View store</a>
          <button onClick={logout} className="flex w-full items-center gap-3 px-3 py-2 font-mono text-xs uppercase tracking-widest text-[var(--ink2)] hover:text-accent" data-testid="admin-logout-button"><LogOut size={14} /> Lock vault</button>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-30 flex h-11 items-center justify-between gap-4 border-b border-[var(--line)] bg-[#08080A]/90 px-5 font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--muted-ink)] backdrop-blur-xl">
          <span className="flex items-center gap-2"><span className="pulse-dot h-1.5 w-1.5 rounded-full bg-[var(--acid)]" /> Admin console</span>
          <span className="hidden items-center gap-2 sm:flex"><Activity size={12} /> Check Integrations for live status</span>
          <span data-testid="admin-clock">{clock.toLocaleTimeString()}</span>
        </div>
        <div className="flex gap-1 overflow-x-auto border-b border-[var(--line)] p-2 md:hidden">
          {NAV.map(([to, label]) => (
            <NavLink key={to} to={`/admin${to ? "/" + to : ""}`} end={!to} className={({ isActive }) => `whitespace-nowrap px-3 py-2 font-mono text-[10px] uppercase ${isActive ? "bg-accent text-[#08080A]" : "text-[var(--ink2)]"}`}>{label}</NavLink>
          ))}
        </div>
        <motion.main key={window.location.pathname} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex-1 p-5 sm:p-8">
          <Outlet />
        </motion.main>
      </div>
    </div>
  );
}
