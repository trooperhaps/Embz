import { useState } from "react";
import { motion } from "framer-motion";
import { Skull, Swords } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg } from "@/lib/api";
import { useStore } from "@/context/StoreContext";
import { awardXP } from "@/context/GameContext";
import { tone } from "@/lib/audio";
import { Stage } from "@/components/game/Stage";
import { LevelHead } from "@/components/game/LevelHead";

export function DropAlert() {
  const { settings } = useStore();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [hp, setHp] = useState(100);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { data } = await api.post("/subscribe", { email, source: "drop-alert" });
      setEmail(""); setHp(0);
      tone(196, { type: "sawtooth", dur: 0.5, slide: 0.3, vol: 0.06 });
      awardXP("boss", 750, "Boss defeated — confirm in your inbox");
      toast.success(data.message || "Check your inbox to confirm your subscription.");
    } catch (err) { toast.error(errMsg(err)); }
    setBusy(false);
  };
  const type = (v) => { setEmail(v); if (hp > 0) setHp(Math.max(12, 100 - v.length * 4)); };

  return (
    <Stage id="drop-alert" testid="drop-alert-section">
      <div className="grid gap-12 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <LevelHead title="Don't miss the drop" sub={settings?.brand?.announcement || "Join the list and be first in line when the next drop lands."} />
        </div>
        <form onSubmit={submit} className="hdr-box flex flex-col justify-end gap-5 border-2 border-[var(--accent)] bg-[#0B0B0E] p-6 lg:col-span-5" data-testid="boss-panel">
          <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.3em]">
            <span className="flex items-center gap-2 text-accent"><Skull size={14} /> The Sold-Out Boss</span>
            <span data-testid="boss-hp">{hp > 0 ? `HP ${hp}` : "Defeated"}</span>
          </div>
          <div className="h-3 border border-[var(--accent)]/60 bg-[#08080A]">
            <motion.div animate={{ width: `${hp}%` }} transition={{ type: "spring", damping: 15 }} className="h-full bg-accent shadow-[0_0_18px_var(--accent)]" />
          </div>
          <p className="font-mono text-xs text-[var(--ink2)]">{hp > 0 ? "Type your email to charge the attack — hit Strike to finish it." : "Boss down. You'll hear about the next drop first."}</p>
          <div className="flex border-2 border-[var(--line)] focus-within:border-[var(--accent)]">
            <input type="email" required value={email} onChange={(e) => type(e.target.value)} placeholder="EMAIL ADDRESS"
              className="flex-1 bg-transparent px-4 py-4 font-mono text-sm font-bold outline-none placeholder:text-[var(--muted-ink)]" data-testid="drop-alert-email-input" />
            <button disabled={busy} className="flex items-center gap-2 bg-accent px-6 font-heading text-sm font-black uppercase tracking-widest text-[#08080A] transition-colors hover:bg-white" data-testid="drop-alert-submit-button">
              <Swords size={16} /> {busy ? "..." : "Strike"}
            </button>
          </div>
        </form>
      </div>
    </Stage>
  );
}
