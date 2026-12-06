import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Crown } from "lucide-react";
import { toast } from "sonner";
import { api, errMsg, visitor } from "@/lib/api";
import { awardXP, useGame } from "@/context/GameContext";
import { LevelHead } from "@/components/game/LevelHead";
import { Stage } from "@/components/game/Stage";

export function HallOfFame() {
  const { score } = useGame();
  const [rows, setRows] = useState([]);
  const [name, setName] = useState(() => localStorage.getItem("embz_initials") || "");
  const [rank, setRank] = useState(null);
  const load = useCallback(() => api.get("/game/leaderboard").then((r) => setRows(r.data)).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);

  const submit = async (e) => {
    e.preventDefault();
    try {
      const { data } = await api.post("/game/score", { visitor, name, score });
      localStorage.setItem("embz_initials", name);
      setRank(data.rank); load();
      awardXP("legend", 500, "Stage clear: you're a legend");
      toast.success(`Score locked in — rank #${data.rank}`);
    } catch (err) { toast.error(errMsg(err)); }
  };

  return (
    <Stage id="hall-of-fame" testid="hall-of-fame-section">
      <div className="relative grid gap-12 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <LevelHead title="Hall of Fame" sub="You cleared the run. The top players are written into the wall — carve your initials." />
          <form onSubmit={submit} className="mt-8 space-y-3">
            <p className="font-mono text-[11px] uppercase tracking-widest">Your score: <span className="hdr-accent font-display text-3xl text-accent" data-testid="hof-your-score">{String(score).padStart(7, "0")}</span></p>
            <div className="flex gap-2">
              <input value={name} onChange={(e) => setName(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3))} placeholder="AAA" maxLength={3}
                className="w-28 border border-[var(--line)] bg-transparent px-3 py-3 text-center font-display text-3xl uppercase tracking-[0.3em] outline-none focus:border-[var(--gold)]" data-testid="hof-initials-input" />
              <button disabled={name.length < 2 || score <= 0} className="bg-[var(--gold)] px-6 font-heading text-sm font-black uppercase tracking-widest text-[#08080A] transition-colors hover:bg-white disabled:opacity-40" data-testid="hof-submit-button">Enter</button>
            </div>
            {rank && <p className="font-mono text-xs text-gold" data-testid="hof-rank">You're rank #{rank}</p>}
          </form>
        </div>
        <div className="lg:col-span-7">
          <div className="hdr-box border border-[var(--gold)]/60 bg-[#0B0B0E]/90 p-6" data-testid="hof-table">
            <div className="mb-4 grid grid-cols-[50px_1fr_auto] font-mono text-[10px] uppercase tracking-[0.3em] text-[var(--muted-ink)]"><span>Rank</span><span>Player</span><span>Score</span></div>
            {rows.map((r, i) => (
              <motion.div key={`${r.name}-${r.updated_at}`} initial={{ opacity: 0, x: 40 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.06 }}
                className={`grid grid-cols-[50px_1fr_auto] items-center border-b border-dashed border-[var(--line)] py-3 font-display text-2xl ${i === 0 ? "text-gold" : i < 3 ? "text-white" : "text-[var(--ink2)]"}`} data-testid={`hof-row-${i}`}>
                <span className="flex items-center gap-1">{i === 0 ? <Crown size={18} /> : String(i + 1).padStart(2, "0")}</span>
                <span className="tracking-[0.3em]">{r.name}</span>
                <span className="tabular-nums">{String(r.score).padStart(7, "0")}</span>
              </motion.div>
            ))}
            {!rows.length && <p className="py-10 text-center font-mono text-sm text-[var(--muted-ink)]" data-testid="hof-empty">No legends yet. Be the first name on the wall.</p>}
          </div>
        </div>
      </div>
    </Stage>
  );
}
