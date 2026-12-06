import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Crosshair, Zap } from "lucide-react";
import { awardXP } from "@/context/GameContext";
import { tone } from "@/lib/audio";
import { LevelHead } from "@/components/game/LevelHead";
import { Stage } from "@/components/game/Stage";

const ROUND = 15;

export function ReflexArcade() {
  const [state, setState] = useState("idle");
  const [left, setLeft] = useState(ROUND);
  const [target, setTarget] = useState(null);
  const [hits, setHits] = useState(0);
  const [combo, setCombo] = useState(0);
  const [best, setBest] = useState(() => +(localStorage.getItem("embz_reflex_best") || 0));
  const tRef = useRef(null);

  const spawn = () => setTarget({ i: Math.floor(Math.random() * 9), k: Date.now(), gold: Math.random() < 0.15 });
  const start = () => { setHits(0); setCombo(0); setLeft(ROUND); setState("play"); spawn(); tone(440, { slide: 2, dur: 0.3 }); };

  useEffect(() => {
    if (state !== "play") return;
    const t = setInterval(() => setLeft((l) => l - 1), 1000);
    return () => clearInterval(t);
  }, [state]);

  useEffect(() => {
    if (state !== "play") return;
    if (left <= 0) {
      setState("over"); setTarget(null);
      if (hits > best) { setBest(hits); localStorage.setItem("embz_reflex_best", hits); }
      if (hits > 0) awardXP(null, hits * 20, `Reflex Strike: ${hits} hits`);
      if (hits >= 15) awardXP("reflex_15", 400, "Achievement: Lightning hands");
      return;
    }
    clearTimeout(tRef.current);
    tRef.current = setTimeout(() => { setCombo(0); spawn(); }, Math.max(450, 1100 - hits * 30));
    return () => clearTimeout(tRef.current);
  }, [left, target, state, hits, best]);

  const hit = (i) => {
    if (state !== "play") return;
    if (target?.i !== i) { setCombo(0); tone(110, { type: "sawtooth", dur: 0.15 }); return; }
    const pts = target.gold ? 3 : 1;
    setHits((h) => h + pts); setCombo((c) => c + 1);
    tone(target.gold ? 1320 : 660 + combo * 40, { dur: 0.08 });
    spawn();
  };

  return (
    <Stage id="reflex-arcade" testid="level-05-reflex-arcade">
      <div className="grid gap-12 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <LevelHead num="05" eyebrow="15-second mini-game" title="Reflex Strike" sub="Hit the glowing target before it jumps. Gold targets count triple. Miss and your combo resets." />
          <div className="mt-10 grid grid-cols-3 gap-px border border-[var(--line)] bg-[var(--line)] font-mono text-[10px] uppercase tracking-widest">
            {[["Time", left, "reflex-time"], ["Hits", hits, "reflex-hits"], ["Best", best, "reflex-best"]].map(([l, v, id]) => (
              <div key={l} className="bg-[#08080A] p-4"><p className="text-[var(--muted-ink)]">{l}</p><p className="font-display text-4xl text-white" data-testid={id}>{v}</p></div>
            ))}
          </div>
          {combo > 2 && <p className="mt-4 font-display text-3xl text-gold" data-testid="reflex-combo">{combo}× combo</p>}
          {state !== "play" && (
            <button onClick={start} className="hdr-box mt-8 flex items-center gap-2 bg-accent px-8 py-4 font-heading text-sm font-black uppercase tracking-widest text-[#08080A] active:scale-95" data-testid="reflex-start-button">
              <Zap size={16} /> {state === "over" ? "Play again" : "Start round"}
            </button>
          )}
          {state === "over" && <p className="mt-3 font-mono text-xs text-[var(--ink2)]" data-testid="reflex-result">Round over — {hits} hits{hits >= best && hits > 0 ? " · new personal best" : ""}.</p>}
        </div>
        <div className="relative grid aspect-square w-full max-w-xl grid-cols-3 gap-2 lg:col-span-7 lg:ml-auto" data-testid="reflex-grid">
          {Array.from({ length: 9 }, (_, i) => (
            <button key={i} onClick={() => hit(i)} className="relative overflow-hidden border border-[var(--line)] bg-[#0B0B0E] transition-colors hover:border-[#3a3a46]" data-testid={`reflex-cell-${i}`} aria-label={`cell ${i + 1}`}>
              <div className="absolute inset-0 grid-lines opacity-10" />
              <AnimatePresence>
                {target?.i === i && (
                  <motion.span key={target.k} initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }} exit={{ scale: 1.8, opacity: 0 }} transition={{ type: "spring", damping: 9 }}
                    className="absolute inset-[18%] flex items-center justify-center rounded-full border-4"
                    style={{ borderColor: target.gold ? "var(--gold)" : "var(--accent)", boxShadow: `0 0 40px ${target.gold ? "var(--gold)" : "var(--accent)"}` }}>
                    <Crosshair className={target.gold ? "text-gold" : "text-accent"} size={34} />
                  </motion.span>
                )}
              </AnimatePresence>
            </button>
          ))}
          {state === "idle" && <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#08080A]/70 font-display text-5xl uppercase text-[var(--ink2)] backdrop-blur-sm">Insert coin</div>}
        </div>
      </div>
    </Stage>
  );
}
