import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { Delete, ShieldCheck, Lock } from "lucide-react";
import { api, errMsg, setToken } from "@/lib/api";

import { designShareId } from "@/lib/designShare";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "C", "0", "⌫"];

function beep(freq = 520, dur = 0.05) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = freq; o.type = "square"; g.gain.value = 0.03;
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + dur);
  } catch { /* audio not available */ }
}

export default function AdminGate() {
  const [code, setCode] = useState("");
  const [state, setState] = useState("idle");
  const [msg, setMsg] = useState("");
  const nav = useNavigate();
  const { hash } = useLocation();
  const afterLogin = designShareId(hash) ? "/admin/ai" + hash : "/admin";
  const busy = useRef(false);

  const submit = useCallback(async (c) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const { data } = await api.post("/admin/login", { code: c });
      setToken(data.token);
      setState("ok"); beep(880, 0.15);
      setTimeout(() => nav(afterLogin, { replace: true }), 900);
    } catch (e) {
      setState("err"); setMsg(errMsg(e)); beep(140, 0.25);
      setTimeout(() => { setState("idle"); setCode(""); }, 600);
    }
    busy.current = false;
  }, [nav, afterLogin]);

  const press = useCallback((k) => {
    if (state === "ok") return;
    beep();
    setCode((c) => {
      if (k === "C") return "";
      if (k === "⌫") return c.slice(0, -1);
      const n = (c + k).slice(0, 6);
      if (n.length === 6) setTimeout(() => submit(n), 120);
      return n;
    });
  }, [state, submit]);

  useEffect(() => {
    const h = (e) => {
      if (/^[0-9]$/.test(e.key)) press(e.key);
      else if (e.key === "Backspace") press("⌫");
      else if (e.key === "Escape") press("C");
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [press]);

  return (
    <div className="grid-lines relative flex min-h-screen items-center justify-center overflow-hidden p-6" data-testid="admin-gate-page">
      <div className="pointer-events-none absolute inset-0"><div className="scan-line" /></div>
      <motion.div initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }}
        className={`relative w-full max-w-sm border border-[var(--line)] bg-[#0B0B0E]/95 p-8 backdrop-blur ${state === "err" ? "shake border-[var(--accent)]" : ""} ${state === "ok" ? "border-[var(--acid)]" : ""}`}>
        <div className="mb-8 flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.3em] text-[var(--muted-ink)]">
          <span className="flex items-center gap-2">{state === "ok" ? <ShieldCheck size={14} className="text-[var(--acid)]" /> : <Lock size={14} className="text-accent" />} Operator vault</span>
          <span>SEC-06</span>
        </div>
        <h1 className="mb-2 font-display text-4xl uppercase">{state === "ok" ? "Access granted" : "Enter code"}</h1>
        <p className="mb-6 h-4 font-mono text-[11px] uppercase tracking-widest text-accent" data-testid="admin-gate-error">{state === "err" ? msg : ""}</p>
        <div className="mb-8 grid grid-cols-6 gap-2" data-testid="admin-keypad-pin-display">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className={`flex h-14 items-center justify-center border font-display text-2xl transition-colors ${i < code.length ? "border-[var(--accent)] text-white" : "border-[var(--line)]"} ${state === "ok" ? "border-[var(--acid)] text-[var(--acid)]" : ""}`}>
              <AnimatePresence>{i < code.length && <motion.span initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }}>●</motion.span>}</AnimatePresence>
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-2">
          {KEYS.map((k) => (
            <motion.button key={k} whileTap={{ scale: 0.9, backgroundColor: "#FF3B30" }} onClick={() => press(k)}
              className="flex h-16 items-center justify-center border border-[var(--line)] bg-[var(--card)] font-display text-2xl transition-colors hover:border-white"
              data-testid={`admin-keypad-key-${k === "⌫" ? "back" : k === "C" ? "clear" : k}`}>
              {k === "⌫" ? <Delete size={20} /> : k}
            </motion.button>
          ))}
        </div>
        <p className="mt-6 text-center font-mono text-[10px] uppercase tracking-widest text-[var(--muted-ink)]">Keyboard input supported</p>
      </motion.div>
    </div>
  );
}
