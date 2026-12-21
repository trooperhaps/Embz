import { readStoredArray } from "@/lib/browserStorage";
import { useState } from "react";
import { motion } from "framer-motion";
import { Gift, Truck } from "lucide-react";
import { useStore } from "@/context/StoreContext";
import { useGame } from "@/context/GameContext";

function Tier({ t, score, claimed }) {
  const { settings } = useStore();
  const inbox = settings?.brand?.support_email;
  const subject = encodeURIComponent("EMBZ reward review — " + t.label);
  const body = encodeURIComponent("Please review my request for " + t.label + ". My game shows " + score + " XP. I will attach a screenshot before sending.");
  const ready = score >= t.xp;
  return (
    <motion.div whileHover={ready && !claimed ? { y: -4 } : {}} className={`relative flex flex-col border p-5 ${ready && !claimed ? "border-[var(--gold)] shadow-[0_0_30px_rgba(255,184,0,.18)]" : "border-[var(--line)]"}`} data-testid={`reward-tier-${t.id}`}>
      <div className="flex items-center justify-between">
        {t.kind === "free_shipping" ? <Truck className="text-gold" size={20} /> : <Gift className="text-gold" size={20} />}
        <span className="font-mono text-[10px] uppercase tracking-widest text-[var(--ink2)]">{t.xp.toLocaleString()} XP</span>
      </div>
      <p className="mt-4 font-display text-4xl uppercase text-white">{t.label}</p>
      <div className="mt-3 h-1 bg-[var(--line)]"><div className="h-full bg-[var(--gold)]" style={{ width: `${Math.min(100, (score / t.xp) * 100)}%` }} /></div>
      {claimed
        ? <p className="mt-4 font-mono text-[11px] uppercase text-volt" data-testid={`reward-claimed-${t.id}`}>Claimed — check your inbox</p>
        : ready ? (
          <a href={inbox ? `mailto:${inbox}?subject=${subject}&body=${body}` : "/contact"}
            className="mt-4 bg-[var(--gold)] px-3 py-3 text-center font-mono text-xs font-bold uppercase tracking-widest text-black hover:bg-white">
            {inbox ? "Request review ↗" : "Contact EMBZ"}
          </a>
        ) : (
          <a href="#beat-lab" className="mt-4 border border-[var(--line)] px-3 py-3 text-center font-mono text-xs uppercase text-gold hover:border-current">
            Play · {(t.xp - score).toLocaleString()} XP to go
          </a>
        )}
    </motion.div>
  );
}

export function RewardsShop() {
  const { settings } = useStore();
  const { score } = useGame();
  const [claimed] = useState(() => readStoredArray("localStorage", "embz_claimed"));
  const r = settings?.rewards;
  if (!r?.enabled) return null;
  return (
    <div className="mt-14" data-testid="rewards-shop">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-gold">// Rewards shop — your XP: <span className="font-display text-2xl text-white" data-testid="rewards-xp">{score.toLocaleString()}</span></p>
        <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--muted-ink)]">Reach a tier, then email a screenshot of your score for review. Discounts require approval.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {r.tiers.map((t) => <Tier key={t.id} t={t} score={score} claimed={claimed.includes(t.id)} />)}
      </div>
    </div>
  );
}
