import { useEffect, useRef, useState } from "react";

export function KineticCursor() {
  const dot = useRef(null);
  const ring = useRef(null);
  const [hover, setHover] = useState(false);
  const [label, setLabel] = useState("");

  useEffect(() => {
    let x = 0, y = 0, rx = 0, ry = 0, raf;
    const move = (e) => {
      x = e.clientX; y = e.clientY;
      if (dot.current) dot.current.style.transform = `translate(${x}px, ${y}px)`;
      const t = e.target.closest?.("a, button, [data-cursor], input, select, textarea");
      setHover(!!t);
      setLabel(t?.getAttribute?.("data-cursor") || "");
    };
    const loop = () => {
      rx += (x - rx) * 0.16; ry += (y - ry) * 0.16;
      if (ring.current) ring.current.style.transform = `translate(${rx}px, ${ry}px)`;
      raf = requestAnimationFrame(loop);
    };
    window.addEventListener("mousemove", move);
    loop();
    return () => { window.removeEventListener("mousemove", move); cancelAnimationFrame(raf); };
  }, []);

  return (
    <div className="pointer-events-none fixed inset-0 z-[100] hidden md:block" aria-hidden>
      <div ref={dot} className="absolute -left-1 -top-1 h-2 w-2 bg-accent mix-blend-difference" />
      <div ref={ring} className="absolute left-0 top-0">
        <div className={`-translate-x-1/2 -translate-y-1/2 border flex items-center justify-center transition-[width,height,background-color,border-color] duration-300 ${
          hover ? "h-16 w-16 border-[var(--accent)] bg-[var(--accent)]/10" : "h-9 w-9 border-white/40"}`}>
          {label && <span className="font-mono text-[9px] uppercase tracking-widest text-white">{label}</span>}
          <span className="absolute -left-2 top-1/2 h-px w-2 bg-white/40" />
          <span className="absolute -right-2 top-1/2 h-px w-2 bg-white/40" />
        </div>
      </div>
    </div>
  );
}
