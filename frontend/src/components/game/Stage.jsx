import { AnimatePresence, motion } from "framer-motion";
import { Check, Circle } from "lucide-react";
import { LEVELS, useGame } from "@/context/GameContext";

const pad = (n) => String(n).padStart(2, "0");

export function useStage(anchor) {
  const { unlocked, started } = useGame();
  const i = LEVELS.findIndex((l) => l.anchor === anchor);
  const l = LEVELS[i];
  return { ...l, n: i + 1, num: pad(i + 1), total: LEVELS.length, clear: l.objId === "__started" ? started : unlocked.includes(l.objId) };
}

function Corners() {
  const c = "pointer-events-none absolute h-5 w-5 border-[var(--accent)]";
  return <><span className={`${c} left-3 top-3 border-l-2 border-t-2`} /><span className={`${c} right-3 top-3 border-r-2 border-t-2`} />
    <span className={`${c} bottom-3 left-3 border-b-2 border-l-2`} /><span className={`${c} bottom-3 right-3 border-b-2 border-r-2`} /></>;
}

export function StageBar({ anchor }) {
  const s = useStage(anchor);
  return (
    <div className="relative z-10 flex flex-wrap items-center gap-3 font-mono text-[10px] uppercase tracking-[0.25em]" data-testid={`stage-bar-${s.num}`}>
      <span className="bg-accent px-2 py-1 font-bold text-[#08080A]">Stage {s.num}/{s.total}</span>
      <span className="text-white">{s.name}</span>
      <span className="hidden h-px flex-1 bg-[var(--line)] sm:block" />
      <span className="text-[var(--ink2)]">Objective: {s.obj}</span>
      {s.xp > 0 && <span className="text-gold">+{s.xp} XP</span>}
      <span className={`flex items-center gap-1 border px-2 py-1 ${s.clear ? "border-[var(--volt)] text-volt" : "border-[var(--line)] text-[var(--muted-ink)]"}`} data-testid={`stage-status-${s.num}`}>
        {s.clear ? <Check size={11} /> : <Circle size={9} />} {s.clear ? "Clear" : "Open"}
      </span>
    </div>
  );
}

export function Stage({ id, testid, bleed, className = "", children }) {
  const s = useStage(id);
  return (
    <section id={id} className={`relative overflow-hidden border-b border-[var(--line)] py-20 ${className}`} data-testid={testid}>
      <Corners />
      <div className="crt pointer-events-none absolute inset-0 opacity-30" />
      <div className="px-5 sm:px-10"><StageBar anchor={id} /></div>
      <div className={`relative mt-10 ${bleed ? "" : "px-5 sm:px-10"}`}>{children}</div>
      <AnimatePresence>
        {s.clear && (
          <motion.span key="clear" initial={{ opacity: 0, scale: 2, rotate: -12 }} whileInView={{ opacity: 0.9, scale: 1, rotate: -8 }} viewport={{ once: true }}
            className="pointer-events-none absolute right-8 top-16 hidden border-4 border-[var(--volt)] px-4 py-1 font-display text-3xl uppercase text-volt lg:block">Stage clear</motion.span>
        )}
      </AnimatePresence>
    </section>
  );
}
