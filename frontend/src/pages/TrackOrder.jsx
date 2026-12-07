import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { Check, Package, Truck, Home } from "lucide-react";
import { api, mediaUrl, money } from "@/lib/api";

const STEPS = [["paid", "Confirmed", Check], ["processing", "In production", Package], ["shipped", "Shipped", Truck], ["delivered", "Delivered", Home]];
const IDX = { paid: 0, processing: 1, fulfilled: 1, shipped: 2, delivered: 3 };

export default function TrackOrder() {
  const { token } = useParams();
  const [o, setO] = useState(null);
  const [err, setErr] = useState(false);
  useEffect(() => { api.get(`/track/${token}`).then((r) => setO(r.data)).catch(() => setErr(true)); }, [token]);
  const at = o ? IDX[o.status] ?? 0 : 0;
  return (
    <div className="grid-lines flex min-h-screen items-center justify-center p-6" data-testid="track-order-page">
      <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-2xl border border-[var(--line)] bg-[#0B0B0E] p-8">
        {err && <p className="font-display text-4xl uppercase" data-testid="track-not-found">Order not found</p>}
        {!o && !err && <div className="h-40 animate-pulse bg-[var(--card)]" />}
        {o && (
          <>
            <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-accent">Order {o.number}</p>
            <h1 className="hdr-text font-display text-5xl uppercase leading-none" data-testid="track-status">{o.status === "cancelled" ? "Cancelled" : STEPS[at][1]}</h1>
            <div className="my-8 grid grid-cols-4 gap-2">
              {STEPS.map(([k, label, Icon], i) => (
                <div key={k} className="text-center">
                  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ delay: i * 0.12 }}
                    className={`mx-auto mb-2 flex h-12 w-12 items-center justify-center border ${i <= at ? "hdr-box border-[var(--accent)] bg-accent text-[#08080A]" : "border-[var(--line)] text-[var(--muted-ink)]"}`}><Icon size={18} /></motion.div>
                  <p className={`font-mono text-[10px] uppercase tracking-widest ${i <= at ? "text-white" : "text-[var(--muted-ink)]"}`}>{label}</p>
                </div>
              ))}
            </div>
            {o.tracking_number && (
              <div className="mb-6 border border-[var(--line)] p-4 font-mono text-sm" data-testid="track-number">
                Tracking: <b>{o.tracking_number}</b>
                {o.tracking_url && <a href={o.tracking_url} target="_blank" rel="noreferrer" className="ml-3 text-accent underline">Follow package</a>}
              </div>
            )}
            <div className="space-y-3">
              {o.items.map((i) => (
                <div key={`${i.name}-${i.size}-${i.color}`} className="flex items-center gap-4 border-b border-dashed border-[var(--line)] pb-3 font-mono text-sm">
                  <div className="h-16 w-14 bg-[var(--card)]">{i.image && <img loading="lazy" decoding="async" src={mediaUrl(i.image)} alt="" className="h-full w-full object-cover" />}</div>
                  <span className="flex-1">{i.quantity}× {i.name} <span className="text-[var(--muted-ink)]">{[i.size, i.color].filter(Boolean).join(" / ")}</span></span>
                </div>
              ))}
              <p className="text-right font-mono text-sm">Total {money(o.total_cents, o.currency)}</p>
            </div>
          </>
        )}
        <Link to="/" className="mt-8 block bg-white py-4 text-center font-heading text-sm font-black uppercase tracking-widest text-[#08080A] hover:bg-accent" data-testid="track-back-button">Back to the store</Link>
      </motion.div>
    </div>
  );
}
