import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useGame } from "@/context/GameContext";
import { useStore } from "@/context/StoreContext";

const BOOT = ["> INIT RENDER CORE ........ OK", "> HDR PIPELINE ............ 10-BIT", "> LOADING TEXTURES ........ STREET.PAK", "> SYNC DROP SERVER ........ ONLINE", "> PLAYER 1 READY"];

export function PressStart() {
  const { started, start } = useGame();
  const { settings } = useStore();
  const [lines, setLines] = useState(0);
  useEffect(() => {
    if (started) return;
    const t = setInterval(() => setLines((l) => Math.min(BOOT.length, l + 1)), 260);
    const k = () => start();
    window.addEventListener("keydown", k);
    return () => { clearInterval(t); window.removeEventListener("keydown", k); };
  }, [started, start]);

  return (
    <AnimatePresence>
      {!started && (
        <motion.div key="ps" exit={{ opacity: 0, scale: 1.6, filter: "blur(12px)" }} transition={{ duration: 0.7, ease: [0.7, 0, 0.3, 1] }}
          className="fixed inset-0 z-[200] flex flex-col items-center justify-center overflow-hidden bg-[#050507]" onClick={start} data-testid="press-start-overlay">
          <div className="crt pointer-events-none absolute inset-0" />
          <div className="absolute inset-0 grid-lines opacity-40 [transform:perspective(600px)_rotateX(60deg)_translateY(30%)] origin-bottom animate-[gridmove_2s_linear_infinite]" />
          <div className="absolute left-6 top-6 space-y-1 font-mono text-[11px] text-[var(--acid)]">
            {BOOT.slice(0, lines).map((l) => <motion.p key={l} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }}>{l}</motion.p>)}
          </div>
          <motion.p initial={{ scale: 3, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ delay: 0.3, type: "spring", damping: 12 }}
            className="hdr-text glitch relative font-display text-[22vw] uppercase leading-none sm:text-[16vw]" data-text={settings?.brand?.name || ""}>
            {settings?.brand?.name || ""}
          </motion.p>
          <p className="mt-2 font-mono text-[11px] uppercase tracking-[0.5em] text-[var(--ink2)]">{settings?.brand?.slogan}</p>
          <motion.button initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 1, 0] }} transition={{ delay: 1.2, duration: 1.2, repeat: Infinity }}
            className="hdr-accent mt-14 font-display text-3xl uppercase tracking-[0.2em] text-accent sm:text-5xl" data-testid="press-start-button">
            ▶ Press start
          </motion.button>
          <p className="absolute bottom-6 font-mono text-[10px] uppercase tracking-[0.3em] text-[var(--muted-ink)]">Click or press any key · © {new Date().getFullYear()}</p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
