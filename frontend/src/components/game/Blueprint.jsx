import { useState } from "react";
import { Link } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { Lock, Plus } from "lucide-react";
import { awardXP } from "@/context/GameContext";
import { tone } from "@/lib/audio";
import { LevelHead } from "@/components/game/LevelHead";
import { Stage } from "@/components/game/Stage";

const POS = [[50, 30], [22, 52], [78, 52], [50, 70], [36, 86]];

const pinsFor = (p) => !p ? [] : [
  ["Fabric", p.materials], ["Fit", p.fit_notes], ["Sizes", p.sizes?.join(" · ")],
  ["Colourways", p.colors?.map((c) => c.name).join(", ")], ["Drop", p.drop_label],
].filter(([, v]) => v);

export function Blueprint({ products }) {
  const p = (products || []).find((x) => x.materials || x.fit_notes) || products?.[0];
  const pins = pinsFor(p);
  const [open, setOpen] = useState(null);
  const tap = (i) => { setOpen(open === i ? null : i); tone(300 + i * 120, { type: "sine", vol: 0.05 }); awardXP("blueprint", 250, "Construction decoded"); };

  return (
    <Stage id="atelier-specs" testid="level-10-blueprint">
      <div className="pointer-events-none absolute inset-0 opacity-30 [background-image:linear-gradient(#00F0FF14_1px,transparent_1px),linear-gradient(90deg,#00F0FF14_1px,transparent_1px)] [background-size:28px_28px]" />
      <div className="relative grid gap-12 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <LevelHead num="10" eyebrow="Atelier blueprint" title="Tech Pack" color="var(--volt)"
            sub={p ? `Real construction notes from ${p.name}. Tap the pins to decode it.` : "Blueprints stay classified until the first piece drops."} />
          {p?.status === "active" && <Link to={`/product/${p.id}`} className="mt-8 inline-block border border-[var(--volt)] px-6 py-3 font-mono text-[11px] uppercase tracking-widest text-volt hover:bg-[var(--volt)] hover:text-[#08080A]" data-testid="blueprint-product-link">Open {p.name}</Link>}
        </div>
        <div className="relative mx-auto aspect-square w-full max-w-xl lg:col-span-7" data-testid="blueprint-canvas">
          <svg viewBox="0 0 200 200" className="h-full w-full" fill="none" stroke="#00F0FF" strokeWidth="0.6">
            <motion.path initial={{ pathLength: 0 }} whileInView={{ pathLength: 1 }} viewport={{ once: true }} transition={{ duration: 2.4 }}
              d="M70 30 Q100 50 130 30 L165 46 L190 118 L168 125 L156 92 L156 190 L44 190 L44 92 L32 125 L10 118 L35 46 Z M70 30 Q100 78 130 30 M72 140 L128 140 L122 168 L78 168 Z M44 176 L156 176" strokeDasharray="2 1.5" />
            {[40, 80, 120, 160].map((y) => <line key={y} x1="0" x2="8" y1={y} y2={y} />)}
          </svg>
          {(pins.length ? pins : [["Classified"], ["Classified"], ["Classified"]]).map(([label, val], i) => (
            <div key={`${label}-${i}`} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${POS[i][0]}%`, top: `${POS[i][1]}%` }}>
              <button onClick={() => (val ? tap(i) : awardXP("blueprint", 250, "Stage clear: classified intel found"))} className="relative flex h-9 w-9 items-center justify-center rounded-full border-2 border-[var(--volt)] bg-[#08080A] text-volt shadow-[0_0_18px_#00F0FF88]" data-testid={`blueprint-pin-${i}`}>
                <span className="absolute inset-0 animate-ping rounded-full border border-[var(--volt)] opacity-40" />{val ? <Plus size={14} /> : <Lock size={12} />}
              </button>
              <AnimatePresence>
                {open === i && val && (
                  <motion.div initial={{ opacity: 0, y: 8, scale: 0.9 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0 }}
                    className="absolute left-1/2 top-11 z-10 w-56 -translate-x-1/2 border border-[var(--volt)] bg-[#08080A]/95 p-3 backdrop-blur" data-testid={`blueprint-note-${i}`}>
                    <p className="font-mono text-[9px] uppercase tracking-[0.3em] text-volt">{label}</p>
                    <p className="mt-1 font-mono text-xs">{val}</p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          ))}
        </div>
      </div>
    </Stage>
  );
}
