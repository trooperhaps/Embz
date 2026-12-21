import { Link, useLocation } from "react-router-dom";
import { useStore } from "@/context/StoreContext";

const LABELS = { instagram: "Instagram", tiktok: "TikTok", x: "X", facebook: "Facebook", youtube: "YouTube", pinterest: "Pinterest",
  snapchat: "Snapchat", threads: "Threads", discord: "Discord", whatsapp: "WhatsApp", linkedin: "LinkedIn", website_press: "Press" };

export function Footer() {
  const { settings } = useStore();
  const home = useLocation().pathname === "/";
  if (!settings) return null;
  const socials = Object.entries(settings.social || {}).filter(([, v]) => v);
  return (
    <footer className="border-t border-[var(--line)] bg-[#060608]" data-testid="site-footer">
      <div className="grid gap-10 px-5 py-16 sm:px-10 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <p className="font-display text-[18vw] uppercase leading-[0.8] tracking-tight text-outline lg:text-[11vw]">{settings.brand.name}</p>
        </div>
        <div className="space-y-3 font-mono text-xs uppercase tracking-widest lg:col-span-3">
          <p className="text-accent">Follow</p>
          {socials.map(([k, v]) => (
            <a key={k} href={v} target="_blank" rel="noreferrer" className="block text-[var(--ink2)] transition-colors hover:text-white" data-testid={`footer-social-${k}`}>{LABELS[k] || k} ↗</a>
          ))}
          {home ? (
            <>
              <a href="#drop-alert" className="block text-white hover:text-accent">Get drop alerts ↗</a>
              <a href="#drop-radar" className="block text-white hover:text-accent">Explore drops ↗</a>
            </>
          ) : <Link to="/" className="block text-white hover:text-accent">Explore EMBZ ↗</Link>}
        </div>
        <div className="space-y-3 font-mono text-xs uppercase tracking-widest lg:col-span-3">
          <p className="text-accent">Info</p>
          {settings.brand.support_email && <a href={`mailto:${settings.brand.support_email}`} className="block text-[var(--ink2)] hover:text-white" data-testid="footer-support-email">{settings.brand.support_email}</a>}
          <Link to="/shop" className="block font-bold text-white hover:text-accent" data-testid="footer-shop-link">Shop all products</Link>
          {[["Shipping", "/shipping"], ["Returns", "/returns"], ["Privacy", "/privacy"], ["Terms", "/terms"], ["Contact", "/contact"]].map(([label, to]) => (
            <Link key={to} to={to} className="block text-[var(--ink2)] hover:text-white" data-testid={`footer-link-${label.toLowerCase()}`}>{label}</Link>
          ))}
          <Link to="/admin" className="block pt-6 font-bold text-white hover:text-accent" data-testid="footer-admin-link">Admin</Link>
          <p className="pt-6 text-[10px] text-[var(--muted-ink)]">© {new Date().getFullYear()} {settings.brand.name}</p>
        </div>
      </div>
    </footer>
  );
}
