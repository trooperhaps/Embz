import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

import { readBrowserStorage, readStoredArray, writeBrowserStorage } from "@/lib/browserStorage";

const GameCtx = createContext(null);
export const useGame = () => useContext(GameCtx);

export const LEVELS = [
  { key: "l1", anchor: "hero-section", name: "The Streets", obj: "Press start", objId: "__started", xp: 0, sub: "Enter the world" },
  { key: "l2", anchor: "shop", name: "The Drop", obj: "Bag a piece", objId: "bagged", xp: 300, sub: "Choose your gear" },
  { key: "l3", anchor: "beat-lab", name: "Beat Lab", obj: "Lay down 4 bars", objId: "beat_4bars", xp: 300, sub: "Make the soundtrack" },
  { key: "l4", anchor: "color-lab", name: "Chroma Lab", obj: "Mix a colourway", objId: "chroma", xp: 250, sub: "Play with colour" },
  { key: "l5", anchor: "reflex-arcade", name: "Reflex Strike", obj: "Land 15 hits in one round", objId: "reflex_15", xp: 400, sub: "Fifteen seconds. No mercy" },
  { key: "l6", anchor: "lookbook", name: "Night Runway", obj: "Scout the runway", objId: "lookbook", xp: 200, sub: "The looks after dark" },
  { key: "l7", anchor: "manifesto", name: "The Code", obj: "Read the code", objId: "code", xp: 200, sub: "Rules of the street" },
  { key: "l8", anchor: "drop-radar", name: "Drop Radar", obj: "Lock the signal", objId: "radar", xp: 250, sub: "Signal incoming" },
  { key: "l9", anchor: "sound-vault", name: "Sound Vault", obj: "Bend the frequency", objId: "sound_vault", xp: 300, sub: "Power the drone" },
  { key: "l10", anchor: "atelier-specs", name: "Tech Pack", obj: "Decode a pin", objId: "blueprint", xp: 250, sub: "How it's built" },
  { key: "boss", anchor: "drop-alert", name: "Boss Level", obj: "Defeat the boss — join the list", objId: "boss", xp: 750, sub: "Don't miss the next drop" },
  { key: "l12", anchor: "boss-reward", name: "Loot Vault", obj: "Decrypt the loot or trade XP", objId: "loot", xp: 500, sub: "Spend your XP" },
  { key: "l13", anchor: "hall-of-fame", name: "Hall of Fame", obj: "Carve your initials", objId: "legend", xp: 500, sub: "Write your name" },
];

export const awardXP = (id, pts, label) => window.dispatchEvent(new CustomEvent("embz:xp", { detail: { id, pts, label } }));

export function GameProvider({ children }) {
  const [score, setScore] = useState(() => Number.parseInt(readBrowserStorage("sessionStorage", "embz_score"), 10) || 0);
  const [unlocked, setUnlocked] = useState(() => readStoredArray("sessionStorage", "embz_ach"));
  const [popup, setPopup] = useState(null);
  const [started, setStarted] = useState(() => readBrowserStorage("sessionStorage", "embz_started") === "1");
  const [sound, setSound] = useState(false);
  const seen = useRef(new Set(unlocked));
  const timer = useRef(null);

  const blip = useCallback((f = 660) => {
    if (!sound) return;
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "square"; o.frequency.setValueAtTime(f, ctx.currentTime); o.frequency.exponentialRampToValueAtTime(f * 2, ctx.currentTime + 0.08);
      g.gain.setValueAtTime(0.03, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
      o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.13);
    } catch { /* no audio */ }
  }, [sound]);

  useEffect(() => {
    const h = (e) => {
      const { id, pts, label } = e.detail;
      if (id && seen.current.has(id)) return;
      if (id) {
        seen.current.add(id);
        setUnlocked((u) => { const n = [...u, id]; writeBrowserStorage("sessionStorage", "embz_ach", JSON.stringify(n)); return n; });
      }
      setScore((s) => { const n = s + pts; writeBrowserStorage("sessionStorage", "embz_score", n); return n; });
      if (label) {
        setPopup({ label, pts, k: Date.now() });
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setPopup(null), 2600);
      }
      blip(label ? 880 : 520);
    };
    window.addEventListener("embz:xp", h);
    return () => window.removeEventListener("embz:xp", h);
  }, [blip]);

  const start = () => { writeBrowserStorage("sessionStorage", "embz_started", "1"); setStarted(true); };
  return <GameCtx.Provider value={{ score, unlocked, popup, started, start, sound, setSound, blip }}>{children}</GameCtx.Provider>;
}
