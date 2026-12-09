import { useState } from "react";
import { motion } from "framer-motion";
import { Lock, ArrowUpRight } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/api";

const SPECS = [["Status", "Drop in preparation"], ["Batch", "Small-run"], ["Access", "Alerts list first"]];

export function VaultEmpty() {
  const [email, setEmail] = useState("");
  const [done, setDone] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    try {
      const { data } = await api.post("/subscribe", { email, source: "vault" });
      setDone(true);
      toast.success(data.message || "Check your inbox to confirm your subscription.");
    } catch (err) { toast.error(errMsg(err)); }
  };
  return (
    <div className="relative grid overflow-hidden border border-[var(--line)] lg:grid-cols-12" data-testid="vault-empty-state">
      <div className="pointer-events-none absolute inset-0 overflow-hidden"><div className="scan-line" /></div>
      <div className="relative lg:col-span-7 grid-lines flex min-h-[420px] flex-col justify-between p-8 sm:p-12">
        <div className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.3em] text-accent">
          <Lock size={14} /> Vault locked
        </div>
        <motion.h3 initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}
          className="font-display text-5xl uppercase leading-[0.9] sm:text-6xl lg:text-7xl">
          The first drop<br /><span className="text-outline-accent">is being cut.</span>
        </motion.h3>
        <p className="max-w-md font-mono text-sm text-[var(--ink2)]">Nothing here is fake. Every piece will land the moment it's ready — get on the alerts list and you'll see it before anyone else.</p>
      </div>
      <div className="relative flex flex-col justify-between border-t border-[var(--line)] bg-[#0B0B0E] p-8 sm:p-12 lg:col-span-5 lg:border-l lg:border-t-0">
        <div className="space-y-3">
          {SPECS.map(([k, v]) => (
            <div key={k} className="flex justify-between border-b border-dashed border-[var(--line)] pb-3 font-mono text-xs uppercase tracking-widest">
              <span className="text-[var(--muted-ink)]">{k}</span><span>{v}</span>
            </div>
          ))}
        </div>
        <form onSubmit={submit} className="mt-10 space-y-3">
          <label className="font-mono text-[11px] uppercase tracking-[0.3em] text-[var(--ink2)]">Notify me on drop</label>
          <div className="flex border border-[var(--line)] focus-within:border-[var(--accent)]">
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} disabled={done} placeholder="you@street.com"
              className="flex-1 bg-transparent px-4 py-3 font-mono text-sm outline-none placeholder:text-[var(--muted-ink)]" data-testid="vault-notify-email-input" />
            <button className="flex items-center gap-2 bg-accent px-5 font-heading text-xs font-black uppercase text-[#08080A] transition-colors hover:bg-white disabled:opacity-50" disabled={done} data-testid="vault-notify-submit-button">
              {done ? "Locked in" : <>Join <ArrowUpRight size={14} /></>}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
