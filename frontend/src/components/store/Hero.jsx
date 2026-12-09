import { useEffect, useRef, useState } from "react";
import { motion, useMotionValue, useScroll, useSpring, useTransform } from "framer-motion";
import { ArrowDownRight, ArrowUpRight } from "lucide-react";
import { Link } from "react-router-dom";
import { useStore } from "@/context/StoreContext";
import { Marquee } from "@/components/store/Marquee";

const MotionLink = motion.create ? motion.create(Link) : motion(Link);

function Countdown({ to }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const diff = Math.max(0, new Date(to).getTime() - now);
  if (!to || isNaN(diff)) return null;
  const parts = [Math.floor(diff / 864e5), Math.floor(diff / 36e5) % 24, Math.floor(diff / 6e4) % 60, Math.floor(diff / 1e3) % 60];
  return (
    <div className="flex gap-2" data-testid="hero-countdown">
      {parts.map((v, i) => (
        <div key={i} className="border border-[var(--line)] bg-[#0B0B0E] px-3 py-2 text-center">
          <p className="font-display text-3xl">{String(v).padStart(2, "0")}</p>
          <p className="font-mono text-[9px] uppercase tracking-widest text-[var(--muted-ink)]">{["Days", "Hrs", "Min", "Sec"][i]}</p>
        </div>
      ))}
    </div>
  );
}

function HeroVisual({ src }) {
  const ref = useRef(null);
  const mx = useMotionValue(0), my = useMotionValue(0);
  const sx = useSpring(mx, { stiffness: 120, damping: 18 }), sy = useSpring(my, { stiffness: 120, damping: 18 });
  const rotY = useTransform(sx, [-0.5, 0.5], [-10, 10]);
  const rotX = useTransform(sy, [-0.5, 0.5], [8, -8]);
  const [pos, setPos] = useState({ x: 50, y: 50 });
  const onMove = (e) => {
    const r = ref.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    mx.set(x - 0.5); my.set(y - 0.5); setPos({ x: Math.round(x * 100), y: Math.round(y * 100) });
  };
  return (
    <div ref={ref} onMouseMove={onMove} onMouseLeave={() => { mx.set(0); my.set(0); }} style={{ perspective: 1200 }}
      className="relative h-full min-h-[480px] w-full" data-cursor="move" data-testid="hero-visual">
      <motion.div style={{ rotateX: rotX, rotateY: rotY, transformStyle: "preserve-3d" }} className="relative h-full w-full">
        <motion.img initial={{ scale: 1.25, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ duration: 1.4, ease: [0.2, 0.8, 0.2, 1] }}
          src={src} alt="Campaign" className="hdr-img absolute inset-0 h-full w-full object-cover" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#08080A] via-transparent to-transparent" />
        <div className="absolute inset-0 overflow-hidden"><div className="scan-line" /></div>
        <div className="pointer-events-none absolute inset-0" style={{ transform: "translateZ(60px)" }}>
          <div className="absolute h-px w-full bg-[var(--accent)]/50" style={{ top: `${pos.y}%` }} />
          <div className="absolute h-full w-px bg-[var(--accent)]/50" style={{ left: `${pos.x}%` }} />
          <div className="absolute border border-[var(--accent)] px-2 py-1 font-mono text-[10px] text-accent backdrop-blur"
            style={{ left: `calc(${pos.x}% + 10px)`, top: `calc(${pos.y}% + 10px)` }}>X{pos.x} · Y{pos.y}</div>
          {["left-4 top-4 border-l border-t", "right-4 top-4 border-r border-t", "left-4 bottom-4 border-l border-b", "right-4 bottom-4 border-r border-b"].map((c) => (
            <span key={c} className={`absolute h-8 w-8 border-white/70 ${c}`} />
          ))}
        </div>
      </motion.div>
    </div>
  );
}

export function Hero() {
  const { settings } = useStore();
  const { scrollY } = useScroll();
  const y = useTransform(scrollY, [0, 600], [0, 140]);
  if (!settings) return <div className="h-[85vh]" />;
  const h = settings.hero;
  const words = h.headline.split(" ");
  return (
    <section id="hero-section" className="relative border-b border-[var(--line)]" data-testid="hero-section">
      <div className="border-b border-[var(--line)] bg-accent py-2 text-[#08080A]">
        <Marquee items={h.ticker.split("//").map((t) => t.trim()).filter(Boolean)} speed={h.marquee_speed}
          itemClass="font-mono text-[11px] font-bold uppercase tracking-[0.25em]" sep="✦" testid="hero-ticker" />
      </div>
      <div className="grid min-h-[calc(100vh-6.5rem)] grid-cols-12">
        <div className="col-span-12 flex flex-col justify-between gap-10 border-b border-[var(--line)] px-5 py-12 sm:px-10 lg:col-span-7 lg:border-b-0 lg:border-r">
          <div className="flex items-center gap-3 font-mono text-[11px] uppercase tracking-[0.3em] text-[var(--ink2)]">
            <span className="pulse-dot h-2 w-2 rounded-full bg-[var(--acid)]" /> {h.eyebrow}
          </div>
          <h1 className="hdr-text font-display text-[18vw] uppercase leading-[0.86] tracking-tight sm:text-[12vw] lg:text-[7.6vw]" data-testid="hero-headline">
            {words.map((w, i) => (
              <span key={i} className="mr-[0.18em] inline-block overflow-hidden align-top">
                <motion.span initial={{ y: "110%" }} animate={{ y: 0 }} transition={{ delay: 0.15 + i * 0.12, duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }}
                  className={`inline-block ${settings.motion.glitch_headline ? "glitch" : ""} ${i === words.length - 1 ? "text-outline-accent" : ""}`} data-text={w}>
                  {w}
                </motion.span>
              </span>
            ))}
          </h1>
          <div className="flex flex-col gap-8 sm:flex-row sm:items-end sm:justify-between">
            <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.8 }} className="max-w-md font-mono text-sm leading-relaxed text-[var(--ink2)]">{h.tagline}</motion.p>
            <div className="flex flex-col items-start gap-4">
              {h.show_countdown && <Countdown to={h.countdown_to} />}
              <MotionLink to="/shop" whileHover={{ scale: 1.04 }} whileTap={{ scale: 0.95 }} data-cursor="go"
                className="group inline-flex items-center gap-4 bg-white px-7 py-4 font-heading text-sm font-black uppercase tracking-widest text-[#08080A] transition-colors hover:bg-accent"
                data-testid="hero-cta-button">
                Shop now <ArrowDownRight className="transition-transform group-hover:rotate-[-45deg]" size={18} />
              </MotionLink>
            </div>
          </div>
        </div>
        <div className="relative col-span-12 overflow-hidden bg-neutral-950 lg:col-span-5">
          <motion.div style={{ y }} className="h-full"><HeroVisual src={h.image_url} /></motion.div>
          <div className="absolute bottom-6 left-6 right-6 flex items-end justify-between font-mono text-[10px] uppercase tracking-[0.25em]">
            <span className="text-[var(--ink2)]">{settings.brand.name} / Campaign</span>
            <span className="flex items-center gap-1 text-white">Scroll <ArrowUpRight size={12} className="rotate-90" /></span>
          </div>
        </div>
      </div>
    </section>
  );
}
