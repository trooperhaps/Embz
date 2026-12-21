import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { Radar } from "lucide-react";
import { api, mediaUrl } from "@/lib/api";
import { awardXP } from "@/context/GameContext";
import { LevelHead } from "@/components/game/LevelHead";
import { Stage } from "@/components/game/Stage";

function useClock(to, onZero) {
  const [now, setNow] = useState(Date.now());
  const fired = useRef(false);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const diff = to ? Math.max(0, new Date(to).getTime() - now) : 0;
  useEffect(() => { if (to && diff === 0 && !fired.current) { fired.current = true; onZero(); } }, [diff, to, onZero]);
  return [Math.floor(diff / 864e5), Math.floor(diff / 36e5) % 24, Math.floor(diff / 6e4) % 60, Math.floor(diff / 1e3) % 60];
}

function Sweep({ blips }) {
  return (
    <div className="relative aspect-square w-full max-w-md overflow-hidden rounded-full border border-[var(--volt)]/40 bg-[radial-gradient(circle,#00F0FF11,transparent_70%)]" data-testid="drop-radar-scope">
      {[25, 50, 75].map((r) => <span key={r} className="absolute rounded-full border border-[var(--volt)]/20" style={{ inset: `${r / 2}%` }} />)}
      <span className="absolute left-1/2 top-0 h-full w-px bg-[var(--volt)]/20" /><span className="absolute left-0 top-1/2 h-px w-full bg-[var(--volt)]/20" />
      <motion.div animate={{ rotate: 360 }} transition={{ duration: 3, repeat: Infinity, ease: "linear" }} className="absolute inset-0"
        style={{ background: "conic-gradient(from 0deg, transparent 0deg, transparent 300deg, rgba(0,240,255,.5) 360deg)" }} />
      {blips.map((b, i) => (
        <motion.span key={i} animate={{ opacity: [0.2, 1, 0.2], scale: [0.8, 1.3, 0.8] }} transition={{ duration: 3, repeat: Infinity, delay: (b.a / 360) * 3 }}
          className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--volt)] shadow-[0_0_16px_var(--volt)]"
          style={{ left: `${50 + Math.cos((b.a * Math.PI) / 180) * b.r}%`, top: `${50 + Math.sin((b.a * Math.PI) / 180) * b.r}%` }} />
      ))}
    </div>
  );
}

export function DropRadar() {
  const [drop, setDrop] = useState(undefined);
  const load = () => api.get("/drops/next").then((r) => {
    setDrop((prev) => { if (prev?.status === "scheduled" && r.data.drop?.status === "live") window.dispatchEvent(new Event("embz:catalog")); return r.data.drop; });
  }).catch(() => setDrop(null));
  useEffect(() => { load(); }, []);
  const parts = useClock(drop?.status === "scheduled" ? drop.launch_at : null, () => setTimeout(load, 2500));
  const blips = Array.from({ length: drop?.product_count || 0 }, (_, i) => ({ a: (i * 137) % 360, r: 18 + ((i * 53) % 24) }));
  const live = drop?.status === "live";

  return (
    <Stage id="drop-radar" testid="level-08-drop-radar">
      <div className="grid items-center gap-14 lg:grid-cols-12">
        <div className="lg:col-span-7">
          <LevelHead num="08" eyebrow={live ? "Drop is live" : drop ? "Incoming signal" : "Scanning"} title={drop ? drop.name : "Drop Radar"} color="var(--volt)"
            sub={live ? "It's out. Go get it before it's gone." : drop ? `${drop.product_count} piece${drop.product_count === 1 ? "" : "s"} in the preview. Join the list for launch news.` : "Explore the current collection or sign up for the next release."} />
          {drop?.status === "scheduled" && (
            <div className="mt-10 flex gap-2 sm:gap-3" data-testid="drop-radar-countdown" onMouseEnter={() => awardXP("radar", 250, "Signal locked")}>
              {parts.map((v, i) => (
                <div key={i} className="hdr-box min-w-[72px] border border-[var(--volt)]/50 bg-[#0B0B0E] px-3 py-4 text-center sm:min-w-[110px]">
                  <motion.p key={v} initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} className="font-display text-5xl tabular-nums sm:text-7xl">{String(v).padStart(2, "0")}</motion.p>
                  <p className="font-mono text-[9px] uppercase tracking-[0.3em] text-[var(--muted-ink)]">{["Days", "Hours", "Min", "Sec"][i]}</p>
                </div>
              ))}
            </div>
          )}
          <a href="/shop" className="hdr-box mt-10 inline-block bg-[var(--volt)] px-8 py-4 font-heading text-sm font-black uppercase tracking-widest text-[#08080A]" data-testid="drop-radar-shop-link">{live ? "Shop the drop" : "Shop current collection"}</a>
          {!live && <a href="#drop-alert" className="mt-4 inline-block px-4 py-4 font-mono text-xs uppercase tracking-widest text-volt hover:underline">Get drop alerts ↗</a>}
          {drop?.teaser_images?.length > 0 && (
            <div className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {drop.teaser_images.map((p, i) => (
                <a key={i} href={mediaUrl(p)} target="_blank" rel="noreferrer" className="group overflow-hidden border border-[var(--line)] hover:border-[var(--volt)]">
                  <img src={mediaUrl(p)} loading="lazy" alt={`Open ${drop.name} preview ${i + 1} full size`} className="aspect-square w-full object-cover motion-safe:transition-transform group-hover:scale-105" />
                </a>
              ))}
            </div>
          )}
        </div>
        <div className="flex justify-center lg:col-span-5" onMouseEnter={() => awardXP("radar", 250, "Stage clear: signal locked")} data-testid="drop-radar-lock">
          {drop === null ? <div className="relative w-full max-w-md"><Sweep blips={[]} /><Radar className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 text-[var(--volt)]" size={30} /></div> : <Sweep blips={blips} />}
        </div>
      </div>
    </Stage>
  );
}
