import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useGame } from "@/context/GameContext";
import { Link } from "react-router-dom";
import { useStore } from "@/context/StoreContext";

const BOOT = ["> INIT RENDER CORE ........ OK", "> HDR PIPELINE ............ 10-BIT", "> LOADING TEXTURES ........ STREET.PAK", "> SYNC DROP SERVER ........ ONLINE", "> PLAYER 1 READY"];

const REMEMBER_KEY = "embz_press_start_seen_at";
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;

export function PressStart() {
  const { started, start } = useGame();
  const { settings } = useStore();
  const [lines, setLines] = useState(0);
  const [remembered, setRemembered] = useState(() => {
    try {
      const seen = Number(localStorage.getItem(REMEMBER_KEY) || 0);
      return seen > 0 && Date.now() - seen < REMEMBER_MS;
    } catch { return false; }
  });
  const startRef = useRef(null);
  const dismiss = () => {
    try { localStorage.setItem(REMEMBER_KEY, String(Date.now())); } catch { /* storage optional */ }
    setRemembered(true);
    start();
  };
  useEffect(() => {
    if (remembered && !started) start();
  }, [remembered, started, start]);
  useEffect(() => {
    if (started || remembered) return undefined;
    const t = setInterval(() => setLines((l) => Math.min(BOOT.length, l + 1)), 260);
    startRef.current?.focus();
    const k = (e) => {
      if (e.key === "Escape" || e.key === "Enter" || e.key === " ") dismiss();
    };
    window.addEventListener("keydown", k);
    return () => { clearInterval(t); window.removeEventListener("keydown", k); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [started, remembered]);

  return (
    <AnimatePresence>
      {!started && !remembered && (
        <motion.div key="ps" exit={{ opacity: 0, scale: 1.6, filter: "blur(12px)" }} transition={{ duration: 0.7, ease: [0.7, 0, 0.3, 1] }}
          role="dialog" aria-modal="true" aria-label="Welcome to EMBZ" className="fixed inset-0 z-[200] flex flex-col items-center justify-center overflow-hidden bg-[#050507]" data-testid="press-start-overlay">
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
          <motion.button ref={startRef} onClick={dismiss} initial={{ opacity: 0 }} animate={{ opacity: [0, 1, 1, 0] }} transition={{ delay: 1.2, duration: 1.2, repeat: Infinity }}
            className="hdr-accent mt-14 font-display text-3xl uppercase tracking-[0.2em] text-accent sm:text-5xl" data-testid="press-start-button">
            ▶ Press start
          </motion.button>
          <Link to="/shop" onClick={dismiss} className="mt-6 bg-accent px-6 py-3 font-heading text-sm font-black uppercase tracking-widest text-[#08080A] hover:opacity-85" data-testid="press-start-shop">
            Shop now — skip the game
          </Link>
          <button onClick={dismiss} className="mt-3 border border-[var(--line)] px-5 py-2 font-mono text-xs uppercase tracking-widest text-[var(--ink2)] hover:border-white hover:text-white" data-testid="press-start-skip">
            Skip to store
          </button>
          <p className="absolute bottom-6 font-mono text-[10px] uppercase tracking-[0.3em] text-[var(--muted-ink)]">Enter or Escape to continue · © {new Date().getFullYear()}</p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
