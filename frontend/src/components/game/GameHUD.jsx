import { useEffect, useState } from "react";
import { AnimatePresence, motion, useScroll, useSpring } from "framer-motion";
import { Trophy, Volume2, VolumeX } from "lucide-react";
import { LEVELS, awardXP, useGame } from "@/context/GameContext";

export function GameHUD() {
  const { score, popup, sound, setSound, unlocked } = useGame();
  const { scrollYProgress } = useScroll();
  const xp = useSpring(scrollYProgress, { stiffness: 120, damping: 25 });
  const [lvl, setLvl] = useState(0);
  const [shown, setShown] = useState(score);

  useEffect(() => {
    const t = setInterval(() => setShown((s) => (s < score ? Math.min(score, s + Math.ceil((score - s) / 6)) : score)), 30);
    return () => clearInterval(t);
  }, [score]);

  useEffect(() => {
    const h = () => {
      let cur = 0;
      LEVELS.forEach((l, i) => { const el = document.getElementById(l.anchor); if (el && el.getBoundingClientRect().top < window.innerHeight * 0.5) cur = i; });
      setLvl(cur);
      if (cur > 0) awardXP(`lvl_${cur}`, 250, `Level ${String(cur + 1).padStart(2, "0")} reached — ${LEVELS[cur].name}`);
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 40) {
        awardXP("explorer", 1000, "Achievement: All 13 levels cleared");
      }
    };
    window.addEventListener("scroll", h, { passive: true });
    return () => window.removeEventListener("scroll", h);
  }, []);

  const go = (a) => document.getElementById(a)?.scrollIntoView({ behavior: "smooth" });

  return (
    <>
      <motion.div style={{ scaleX: xp }} className="hdr-bar fixed left-0 top-0 z-[90] h-[3px] w-full origin-left bg-accent" data-testid="hud-xp-bar" />
      <div className="pointer-events-none fixed bottom-5 left-5 z-[90] hidden select-none md:block" data-testid="game-hud">
        <div className="pointer-events-auto border border-[var(--line)] bg-[#08080A]/80 px-4 py-3 backdrop-blur-xl">
          <div className="flex items-center gap-4 font-mono text-[10px] uppercase tracking-[0.25em]">
            <span className="text-[var(--muted-ink)]">P1</span>
            <span className="hdr-accent text-accent" data-testid="hud-level">LVL {String(lvl + 1).padStart(2, "0")}/{LEVELS.length}</span>
            <span className="flex items-center gap-1 text-gold"><Trophy size={11} /> {unlocked.length}</span>
            <button onClick={() => setSound(!sound)} className="text-[var(--ink2)] hover:text-white" data-testid="hud-sound-toggle">{sound ? <Volume2 size={13} /> : <VolumeX size={13} />}</button>
          </div>
          <p className="hdr-text mt-1 font-display text-3xl tabular-nums leading-none" data-testid="hud-score">{String(shown).padStart(7, "0")}</p>
          <p className="font-mono text-[9px] uppercase tracking-[0.3em] text-[var(--muted-ink)]">{LEVELS[lvl].name}</p>
        </div>
      </div>
      <div className="fixed right-4 top-1/2 z-[90] hidden -translate-y-1/2 flex-col gap-2 md:flex" data-testid="hud-minimap">
        {LEVELS.map((l, i) => (
          <button key={l.key} onClick={() => go(l.anchor)} className="group flex items-center justify-end gap-2" data-testid={`hud-level-jump-${l.key}`}>
            <span className="font-mono text-[9px] uppercase tracking-widest text-white opacity-0 transition-opacity group-hover:opacity-100">{String(i + 1).padStart(2, "0")} {l.name}</span>
            <span className={`block h-3 w-3 rotate-45 border transition-all duration-300 ${i === lvl ? "hdr-box scale-125 border-[var(--accent)] bg-accent" : i < lvl ? "border-white bg-white/60" : "border-[var(--line)]"}`} />
          </button>
        ))}
      </div>
      <AnimatePresence>
        {popup && (
          <motion.div key={popup.k} initial={{ y: -80, opacity: 0, scale: 0.8 }} animate={{ y: 0, opacity: 1, scale: 1 }} exit={{ y: -40, opacity: 0 }}
            transition={{ type: "spring", damping: 14 }} className="fixed bottom-24 left-1/2 z-[95] -translate-x-1/2" data-testid="achievement-popup">
            <div className="hdr-box flex items-center gap-4 border border-[var(--gold)] bg-[#08080A]/90 px-5 py-3 backdrop-blur-xl">
              <Trophy className="text-gold" size={22} />
              <div>
                <p className="font-mono text-[9px] uppercase tracking-[0.3em] text-gold">Unlocked</p>
                <p className="font-heading text-sm font-black uppercase">{popup.label}</p>
              </div>
              <span className="font-display text-2xl text-gold">+{popup.pts}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
