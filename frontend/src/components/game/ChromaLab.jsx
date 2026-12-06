import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { useStore } from "@/context/StoreContext";
import { awardXP } from "@/context/GameContext";
import { tone } from "@/lib/audio";
import { LevelHead } from "@/components/game/LevelHead";
import { Stage } from "@/components/game/Stage";

const SPOTS = { chest: { x: 100, y: 92, s: 1 }, left: { x: 78, y: 80, s: 0.45 }, sleeve: { x: 34, y: 112, s: 0.5 }, hem: { x: 132, y: 186, s: 0.4 } };

function Hoodie({ base, ink, spot, name }) {
  const p = SPOTS[spot];
  return (
    <svg viewBox="0 0 200 220" className="h-full w-full drop-shadow-[0_30px_60px_rgba(0,0,0,.6)]" data-testid="chroma-garment">
      <motion.path animate={{ fill: base }} transition={{ duration: 0.5 }} stroke="#ffffff22" strokeWidth="1.5"
        d="M70 22 Q100 44 130 22 L168 40 L196 120 L172 128 L158 92 L158 205 L42 205 L42 92 L28 128 L4 120 L32 40 Z" />
      <path d="M70 22 Q100 70 130 22" fill="none" stroke="#00000055" strokeWidth="3" />
      <path d="M72 150 L128 150 L122 178 L78 178 Z" fill="#00000033" />
      <motion.text key={spot} initial={{ scale: 0, opacity: 0 }} animate={{ scale: p.s, opacity: 1 }} transition={{ type: "spring", damping: 10 }}
        x={p.x} y={p.y} textAnchor="middle" fontFamily="Anton" fontSize="30" style={{ transformOrigin: `${p.x}px ${p.y}px`, fill: ink }}>{name}</motion.text>
    </svg>
  );
}

export function ChromaLab() {
  const { settings } = useStore();
  const t = settings?.theme;
  const dyes = useMemo(() => [["Void", "#111114"], ["Bone", "#E9E4D8"], ["Flame", t?.accent || "#FF3B30"], ["Volt", t?.secondary_accent || "#00F0FF"], ["Gold", t?.highlight || "#FFB800"], ["Acid", "#10B981"]], [t]);
  const [base, setBase] = useState(0);
  const [ink, setInk] = useState(2);
  const [spot, setSpot] = useState("chest");
  const pick = (fn, v, f) => { fn(v); tone(f, { type: "triangle", vol: 0.04 }); awardXP("chroma", 250, "Colourway designer"); };

  return (
    <Stage id="color-lab" testid="level-04-chroma-lab">
      <motion.div className="pointer-events-none absolute inset-0 opacity-30" animate={{ background: `radial-gradient(circle at 70% 50%, ${dyes[base][1]}55, transparent 60%)` }} />
      <div className="relative grid gap-12 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <LevelHead num="04" eyebrow="Design it yourself" title="Chroma Lab" sub="Mix a colourway and move the print. This is a design toy — real pieces live in The Drop." color="var(--gold)" />
          {[["Garment dye", base, setBase, "base"], ["Print ink", ink, setInk, "ink"]].map(([label, v, fn, k]) => (
            <div key={k} className="mt-8">
              <p className="mb-3 font-mono text-[10px] uppercase tracking-[0.3em] text-[var(--ink2)]">{label}</p>
              <div className="flex flex-wrap gap-2">
                {dyes.map(([n, hex], i) => (
                  <button key={n} onClick={() => pick(fn, i, 300 + i * 90)} className={`h-12 w-12 border-2 transition-transform hover:-translate-y-1 ${v === i ? "scale-110 border-white" : "border-transparent"}`}
                    style={{ background: hex, boxShadow: v === i ? `0 0 24px ${hex}` : "none" }} title={n} data-testid={`chroma-${k}-${n.toLowerCase()}`} />
                ))}
              </div>
            </div>
          ))}
          <p className="mb-3 mt-8 font-mono text-[10px] uppercase tracking-[0.3em] text-[var(--ink2)]">Print placement</p>
          <div className="flex flex-wrap gap-2">
            {Object.keys(SPOTS).map((s) => (
              <button key={s} onClick={() => pick(setSpot, s, 520)} className={`border px-4 py-2 font-mono text-[11px] uppercase tracking-widest ${spot === s ? "border-[var(--gold)] bg-[var(--gold)] text-[#08080A]" : "border-[var(--line)] hover:border-white"}`} data-testid={`chroma-spot-${s}`}>{s}</button>
            ))}
          </div>
        </div>
        <motion.div className="relative mx-auto aspect-square w-full max-w-lg lg:col-span-7" whileHover={{ rotate: -2, scale: 1.02 }}>
          <div className="absolute inset-0 grid-lines opacity-20" />
          <Hoodie base={dyes[base][1]} ink={dyes[ink][1]} spot={spot} name={settings?.brand?.name || ""} />
          <p className="absolute bottom-2 right-2 font-mono text-[10px] uppercase tracking-widest text-[var(--ink2)]" data-testid="chroma-readout">{dyes[base][0]} / {dyes[ink][0]} ink / {spot}</p>
        </motion.div>
      </div>
    </Stage>
  );
}
