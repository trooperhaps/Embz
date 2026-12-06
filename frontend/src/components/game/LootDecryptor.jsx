import { useEffect, useState } from "react";
import { Copy, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg, visitor } from "@/lib/api";
import { useStore } from "@/context/StoreContext";
import { awardXP } from "@/context/GameContext";
import { tone } from "@/lib/audio";
import { LevelHead } from "@/components/game/LevelHead";
import { Stage } from "@/components/game/Stage";
import { RewardsShop } from "@/components/game/RewardsShop";

const GLYPHS = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#$%&@";

function useScramble(target) {
  const [out, setOut] = useState("");
  useEffect(() => {
    if (!target) return;
    let f = 0;
    const t = setInterval(() => {
      f++;
      setOut(target.split("").map((c, i) => (i < f / 3 ? c : GLYPHS[Math.floor(Math.random() * GLYPHS.length)])).join(""));
      if (f / 3 >= target.length) clearInterval(t);
    }, 40);
    return () => clearInterval(t);
  }, [target]);
  return out;
}

export function LootDecryptor() {
  const { settings, setDiscount, setCartOpen } = useStore();
  const [loot, setLoot] = useState(null);
  const [busy, setBusy] = useState(false);
  const code = useScramble(loot?.code);
  const on = settings?.game?.reward_enabled;
  if (!on && !settings?.rewards?.enabled) return null;

  const decrypt = async () => {
    setBusy(true);
    try {
      const { data } = await api.post("/game/claim", { visitor });
      setLoot(data);
      if (!data.used) { setDiscount(data.code); tone(523, { dur: 0.15 }); setTimeout(() => tone(784, { dur: 0.3 }), 150); awardXP("loot", 500, "Boss loot decrypted"); }
    } catch (e) { toast.error(errMsg(e)); }
    setBusy(false);
  };

  return (
    <Stage id="boss-reward" testid="level-12-loot">
      <div className="relative grid items-end gap-12 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <LevelHead title="Loot Vault" sub={on ? `Crack the cipher for ${settings.game.reward_percent}% off, then trade your XP for more. Codes stack.` : "Trade the XP you earned for real discounts on the drop."} />
        </div>
        {on && <div className="hdr-box border-2 border-[var(--gold)] bg-[#0B0B0E] p-8 lg:col-span-6" data-testid="loot-terminal">
          {!loot ? (
            <button onClick={decrypt} disabled={busy} className="flex w-full items-center justify-center gap-3 bg-[var(--gold)] py-5 font-heading text-base font-black uppercase tracking-widest text-[#08080A] hover:bg-white" data-testid="loot-decrypt-button">
              <KeyRound size={18} /> {busy ? "Decrypting…" : "Decrypt loot"}
            </button>
          ) : loot.used ? (
            <p className="font-mono text-sm text-[var(--ink2)]" data-testid="loot-used">Loot already claimed on this device. Legends only get one.</p>
          ) : (
            <>
              <p className="font-mono text-[10px] uppercase tracking-[0.4em] text-gold">{loot.percent}% off · valid until {new Date(loot.expires_at).toLocaleDateString()}</p>
              <button onClick={() => { navigator.clipboard.writeText(loot.code); toast.success("Code copied"); }} className="mt-3 flex items-center gap-3 font-display text-5xl tracking-widest text-gold" data-testid="loot-code">{code} <Copy size={18} /></button>
              <button onClick={() => setCartOpen(true)} className="mt-6 w-full border border-[var(--gold)] py-3 font-mono text-[11px] uppercase tracking-widest text-gold hover:bg-[var(--gold)] hover:text-[#08080A]" data-testid="loot-open-bag">Auto-applied · open bag</button>
            </>
          )}
        </div>}
      </div>
      <RewardsShop />
    </Stage>
  );
}
