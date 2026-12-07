import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { api, mediaUrl } from "@/lib/api";
import { Header } from "@/components/store/Header";
import { CartDrawer } from "@/components/store/CartDrawer";
import { Footer } from "@/components/store/Footer";

export default function LookbookPage() {
  const { id } = useParams();
  const [lb, setLb] = useState(undefined);
  useEffect(() => { api.get(`/lookbooks/${id}`).then((r) => setLb(r.data)).catch(() => setLb(null)); }, [id]);

  return (
    <div data-testid="lookbook-page">
      <Header />
      <CartDrawer />
      <div className="px-5 py-16 sm:px-10">
        <Link to="/" className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-widest text-[var(--ink2)] hover:text-white" data-testid="lookbook-back-link"><ArrowLeft size={14} /> Back to the game</Link>
        {lb === null && <p className="mt-20 font-display text-5xl uppercase" data-testid="lookbook-not-found">Lookbook not found</p>}
        {lb && (
          <>
            <p className="mt-10 font-mono text-[11px] uppercase tracking-[0.35em] text-accent">// Lookbook</p>
            <h1 className="hdr-text font-display text-6xl uppercase leading-[0.85] sm:text-8xl" data-testid="lookbook-title">{lb.title}</h1>
            <p className="mt-4 max-w-2xl font-mono text-sm text-[var(--ink2)]">{lb.intro}</p>
            <div className="mt-16 grid gap-10 md:grid-cols-2">
              {lb.looks.map((l, i) => (
                <motion.figure key={l.image} initial={{ opacity: 0, y: 50 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} className={i % 2 ? "md:mt-32" : ""} data-testid={`lookbook-page-look-${i}`}>
                  <img loading="lazy" decoding="async" src={mediaUrl(l.image)} alt={l.product_name} className="hdr-img aspect-[3/4] w-full border border-[var(--line)] object-cover" />
                  <figcaption className="mt-3 flex items-start justify-between gap-3">
                    <div><p className="font-heading text-xl font-black uppercase">{String(i + 1).padStart(2, "0")} — {l.product_name}</p><p className="font-mono text-xs text-[var(--ink2)]">{l.caption}</p></div>
                    {l.live && <Link to={`/product/${l.product_id}`} className="flex items-center gap-1 border border-[var(--line)] px-3 py-2 font-mono text-[10px] uppercase hover:border-white">Shop <ArrowUpRight size={12} /></Link>}
                  </figcaption>
                </motion.figure>
              ))}
            </div>
          </>
        )}
      </div>
      <Footer />
    </div>
  );
}
