import { motion } from "framer-motion";

export function LevelHead({ title, sub }) {
  return (
    <div className="relative">
      <h2 className="hdr-text font-display text-6xl uppercase leading-[0.85] sm:text-8xl">
        {title.split("").map((ch, i) => (
          <motion.span key={i} className="inline-block" initial={{ y: "100%", opacity: 0, rotate: 12 }} whileInView={{ y: 0, opacity: 1, rotate: 0 }}
            viewport={{ once: true }} transition={{ delay: i * 0.035, type: "spring", damping: 12 }}>{ch === " " ? "\u00A0" : ch}</motion.span>
        ))}
      </h2>
      {sub && <p className="mt-3 max-w-xl font-mono text-sm text-[var(--ink2)]">{sub}</p>}
    </div>
  );
}
