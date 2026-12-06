import { useState } from "react";
import { motion } from "framer-motion";
import { Gift, Loader2, Lock, Mail, Truck } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg, visitor } from "@/lib/api";
import { useStore } from "@/context/StoreContext";
import { awardXP, useGame } from "@/context/GameContext";
import { tone } from "@/lib/audio";

function Tier({ t, score, claimed, onClaimed }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const ready = score >= t.xp;
  const claim = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post("/rewards/claim", { tier_id: t.id, email, visitor, score });
      awardXP(null, -t.xp, `Traded ${t.xp.toLocaleString()} XP — check your inbox`);
      awardXP("loot", 500, "Stage clear: loot secured");
      tone(784, { dur: 0.25 });
      onClaimed(t.id); setOpen(false);
      toast.success(`Your ${t.label} code is on its way to ${email}`);
    } catch (err) { toast.error(errMsg(err)); }
    setBusy(false);
  };
  return (
    <motion.div whileHover={ready && !claimed ? { y: -4 } : {}} className={`relative flex flex-col border p-5 ${ready && !claimed ? "border-[var(--gold)] shadow-[0_0_30px_rgba(255,184,0,.18)]" : "border-[var(--line)]"}`} data-testid={`reward-tier-${t.id}`}>
      <div className="flex items-center justify-between">
        {t.kind === "free_shipping" ? <Truck className="text-gold" size={20} /> : <Gift className="text-gold" size={20} />}
        <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--ink2)]">{t.xp.toLocaleString()} XP</span>
      </div>
      <p className="mt-4 font-display text-4xl uppercase text-white">{t.label}</p>
      <div className="mt-3 h-1 bg-[var(--line)]"><div className="h-full bg-[var(--gold)]" style={{ width: `${Math.min(100, (score / t.xp) * 100)}%` }} /></div>
      {claimed ? <p className="mt-4 font-mono text-[11px] uppercase text-volt" data-testid={`reward-claimed-${t.id}`}>Claimed — check your inbox</p>
        : !open ? (
          <button disabled={!ready} onClick={() => setOpen(true)} className="mt-4 flex items-center justify-center gap-2 bg-[var(--gold)] py-3 font-heading text-xs font-black uppercase tracking-widest text-[#08080A] hover:bg-white disabled:bg-transparent disabled:text-[var(--muted-ink)] disabled:outline disabled:outline-1 disabled:outline-[var(--line)]" data-testid={`reward-claim-${t.id}`}>
            {ready ? "Trade XP" : <><Lock size={12} /> {(t.xp - score).toLocaleString()} XP to go</>}
          </button>
        ) : (
          <form onSubmit={claim} className="mt-4 flex border border-[var(--gold)]">
            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email for your code" className="min-w-0 flex-1 bg-transparent px-3 py-2 font-mono text-xs outline-none" data-testid={`reward-email-${t.id}`} />
            <button disabled={busy} className="bg-[var(--gold)] px-3 text-[#08080A]" data-testid={`reward-send-${t.id}`}>{busy ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}</button>
          </form>
        )}
    </motion.div>
  );
}

export function RewardsShop() {
  const { settings } = useStore();
  const { score } = useGame();
  const [claimed, setClaimed] = useState(() => JSON.parse(localStorage.getItem("embz_claimed") || "[]"));
  const r = settings?.rewards;
  if (!r?.enabled) return null;
  const mark = (id) => setClaimed((c) => { const n = [...c, id]; localStorage.setItem("embz_claimed", JSON.stringify(n)); return n; });
  return (
    <div className="mt-14" data-testid="rewards-shop">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-gold">// Rewards shop — your XP: <span className="font-display text-2xl text-white" data-testid="rewards-xp">{score.toLocaleString()}</span></p>
        <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--muted-ink)]">Codes stack up to {r.max_stack_percent}% off · {r.cashback_percent > 0 ? `${r.cashback_percent}% cashback credit on every order` : ""}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {r.tiers.map((t) => <Tier key={t.id} t={t} score={score} claimed={claimed.includes(t.id)} onClaimed={mark} />)}
      </div>
    </div>
  );
}
