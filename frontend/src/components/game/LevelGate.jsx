import { useRef } from "react";
import { motion, useScroll, useTransform } from "framer-motion";
import { ChevronsDown } from "lucide-react";
import { useStage } from "@/components/game/Stage";

export function LevelGate({ anchor, testid }) {
  const s = useStage(anchor);
  const ref = useRef(null);
  const { scrollYProgress: p } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const scale = useTransform(p, [0.15, 0.5, 0.85], [0.4, 1, 2.4]);
  const opacity = useTransform(p, [0.15, 0.35, 0.65, 0.85], [0, 1, 1, 0]);
  const blur = useTransform(p, [0.6, 0.85], ["blur(0px)", "blur(10px)"]);
  const numY = useTransform(p, [0, 1], ["30%", "-30%"]);
  const rot = useTransform(p, [0, 1], [-6, 6]);
  const lineX = useTransform(p, [0, 1], ["-100%", "100%"]);
  const lineX2 = useTransform(lineX, (v) => `calc(${v} * -1)`);
  const bar = useTransform(p, [0.2, 0.6], ["0%", "100%"]);

  return (
    <section ref={ref} className="relative h-[130vh] border-b border-[var(--line)]" data-testid={testid}>
      <div className="sticky top-0 flex h-screen items-center justify-center overflow-hidden">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(255,59,48,.14)_0%,#08080A_70%)]" />
        <motion.div style={{ y: numY, rotate: rot }} className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <span className="font-display text-[45vw] leading-none text-outline opacity-20">{s.num}</span>
        </motion.div>
        <div className="absolute inset-x-0 bottom-0 h-1/2 grid-lines opacity-30 [transform:perspective(500px)_rotateX(65deg)] origin-bottom animate-[gridmove_1.5s_linear_infinite]" />
        <motion.div style={{ x: lineX }} className="hdr-bar absolute top-1/3 h-px w-1/2 bg-[var(--volt)]" />
        <motion.div style={{ x: lineX2 }} className="hdr-bar absolute bottom-1/3 h-px w-1/2 bg-accent" />
        <motion.div style={{ scale, opacity, filter: blur }} className="relative z-10 text-center">
          <p className="hdr-accent font-mono text-xs uppercase tracking-[0.6em] text-accent">Stage {s.num} / {s.total}</p>
          <h2 className="hdr-text font-display text-[16vw] uppercase leading-[0.85] sm:text-[11vw]">{s.name}</h2>
          <p className="mt-3 font-mono text-xs uppercase tracking-[0.4em] text-[var(--ink2)]">{s.sub}</p>
          <div className="mx-auto mt-6 h-1 w-56 bg-[var(--line)]"><motion.div style={{ width: bar }} className="h-full bg-accent shadow-[0_0_14px_var(--accent)]" /></div>
          <p className="mt-2 font-mono text-[10px] uppercase tracking-[0.4em] text-[var(--muted-ink)]">Loading stage · objective: {s.obj}</p>
          <ChevronsDown className="mx-auto mt-4 animate-bounce text-accent" size={20} />
        </motion.div>
        <div className="crt pointer-events-none absolute inset-0" />
      </div>
    </section>
  );
}
