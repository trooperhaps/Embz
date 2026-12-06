import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Pause, Play, Shuffle, Trash2 } from "lucide-react";
import { audio, DRUMS } from "@/lib/audio";
import { awardXP } from "@/context/GameContext";
import { LevelHead } from "@/components/game/LevelHead";
import { Stage } from "@/components/game/Stage";

const TRACKS = [["kick", "Kick", "var(--accent)"], ["snare", "Snare", "var(--volt)"], ["hat", "Hi-hat", "var(--gold)"], ["blip", "Blip", "var(--acid)"]];
const START = { kick: [0, 4, 8, 12], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], blip: [3, 11] };
const grid0 = () => Object.fromEntries(TRACKS.map(([k]) => [k, Array.from({ length: 16 }, (_, i) => START[k].includes(i))]));

export function BeatLab() {
  const [grid, setGrid] = useState(grid0);
  const [playing, setPlaying] = useState(false);
  const [step, setStep] = useState(-1);
  const [bpm, setBpm] = useState(128);
  const g = useRef(grid); g.current = grid;
  const bars = useRef(0);

  useEffect(() => {
    if (!playing) return;
    const c = audio();
    let next = c.currentTime + 0.05, s = 0;
    const t = setInterval(() => {
      while (next < c.currentTime + 0.1) {
        TRACKS.forEach(([k]) => g.current[k][s] && DRUMS[k](next));
        const cur = s;
        setTimeout(() => setStep(cur), Math.max(0, (next - c.currentTime) * 1000));
        next += 60 / bpm / 4; s = (s + 1) % 16;
        if (s === 0 && ++bars.current === 4) awardXP("beat_4bars", 300, "Achievement: 4 bars laid down");
      }
    }, 25);
    return () => clearInterval(t);
  }, [playing, bpm]);

  const toggle = (k, i) => { setGrid((p) => ({ ...p, [k]: p[k].map((v, j) => (j === i ? !v : v)) })); awardXP("beat_edit", 120, "Producer mode unlocked"); };
  const shuffle = () => setGrid(Object.fromEntries(TRACKS.map(([k], ti) => [k, Array.from({ length: 16 }, (_, i) => Math.random() < [0.3, 0.2, 0.55, 0.15][ti] || (k === "kick" && i % 8 === 0))])));

  return (
    <Stage id="beat-lab" testid="level-03-beat-lab">
      <LevelHead num="03" eyebrow="128 BPM · playable" title="Beat Lab" sub="Lay down the soundtrack of the drop. Tap the pads, hit play." color="var(--volt)" />
      <div className="mt-12 flex flex-wrap items-center gap-3">
        <button onClick={() => setPlaying(!playing)} className="hdr-box flex items-center gap-2 bg-[var(--volt)] px-6 py-3 font-heading text-sm font-black uppercase tracking-widest text-[#08080A] transition-transform active:scale-95" data-testid="beat-play-button">
          {playing ? <Pause size={16} /> : <Play size={16} />} {playing ? "Stop" : "Play"}
        </button>
        <button onClick={shuffle} className="flex items-center gap-2 border border-[var(--line)] px-4 py-3 font-mono text-[11px] uppercase tracking-widest hover:border-white" data-testid="beat-shuffle-button"><Shuffle size={14} /> Remix</button>
        <button onClick={() => setGrid(Object.fromEntries(TRACKS.map(([k]) => [k, Array(16).fill(false)])))} className="flex items-center gap-2 border border-[var(--line)] px-4 py-3 font-mono text-[11px] uppercase tracking-widest hover:border-white" data-testid="beat-clear-button"><Trash2 size={14} /> Clear</button>
        <label className="ml-auto flex items-center gap-3 font-mono text-[11px] uppercase tracking-widest text-[var(--ink2)]">
          BPM <input type="range" min="80" max="170" value={bpm} onChange={(e) => setBpm(+e.target.value)} className="accent-[var(--volt)]" data-testid="beat-bpm-slider" />
          <span className="w-10 font-display text-2xl text-white">{bpm}</span>
        </label>
      </div>
      <div className="mt-8 space-y-2 overflow-x-auto pb-2" data-testid="beat-grid">
        {TRACKS.map(([k, label, col]) => (
          <div key={k} className="flex min-w-[720px] items-center gap-1.5">
            <span className="w-16 font-mono text-[10px] uppercase tracking-widest text-[var(--ink2)]">{label}</span>
            {grid[k].map((on, i) => (
              <motion.button key={i} whileTap={{ scale: 0.8 }} onClick={() => toggle(k, i)} aria-label={`${label} step ${i + 1}`}
                className={`h-11 flex-1 border transition-[background-color,box-shadow] duration-75 ${i % 4 === 0 ? "border-[#3a3a46]" : "border-[var(--line)]"}`}
                style={{ background: on ? col : step === i ? "rgba(255,255,255,.12)" : "transparent", boxShadow: on && step === i ? `0 0 28px ${col}` : "none" }}
                data-testid={`beat-pad-${k}-${i}`} />
            ))}
          </div>
        ))}
      </div>
      <div className="mt-6 flex gap-1" aria-hidden>
        {Array.from({ length: 16 }, (_, i) => <span key={i} className="h-1 flex-1 transition-colors" style={{ background: step === i ? "var(--volt)" : "var(--line)" }} />)}
      </div>
    </Stage>
  );
}
