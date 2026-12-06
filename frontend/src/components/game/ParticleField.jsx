import { useEffect, useRef } from "react";

export function ParticleField() {
  const ref = useRef(null);
  useEffect(() => {
    const c = ref.current, ctx = c.getContext("2d");
    let w, h, raf, mouse = { x: -999, y: -999 }, last = { x: 0, y: 0 };
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#FF3B30";
    const volt = getComputedStyle(document.documentElement).getPropertyValue("--volt").trim() || "#00F0FF";
    const resize = () => { w = c.width = window.innerWidth; h = c.height = window.innerHeight; };
    resize();
    const stars = Array.from({ length: 90 }, () => ({ x: Math.random() * w, y: Math.random() * h, z: Math.random() * 2 + 0.3 }));
    const sparks = [];
    const move = (e) => {
      mouse = { x: e.clientX, y: e.clientY };
      const v = Math.hypot(mouse.x - last.x, mouse.y - last.y);
      for (let i = 0; i < Math.min(4, v / 8); i++) {
        sparks.push({ x: mouse.x, y: mouse.y, vx: (Math.random() - 0.5) * 3, vy: (Math.random() - 0.5) * 3 - 0.5, life: 1, col: Math.random() > 0.5 ? accent : volt });
      }
      last = { ...mouse };
    };
    let sy = window.scrollY;
    const loop = () => {
      const dy = window.scrollY - sy; sy = window.scrollY;
      ctx.clearRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      for (const s of stars) {
        s.y -= dy * s.z * 0.25 + 0.1 * s.z;
        if (s.y < 0) s.y += h; if (s.y > h) s.y -= h;
        const len = Math.min(40, Math.abs(dy) * s.z * 0.8) + 1.5;
        ctx.strokeStyle = `rgba(255,255,255,${0.15 * s.z})`; ctx.lineWidth = s.z * 0.8;
        ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(s.x, s.y + len * Math.sign(dy || 1)); ctx.stroke();
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        p.x += p.vx; p.y += p.vy; p.vy += 0.04; p.life -= 0.022;
        if (p.life <= 0) { sparks.splice(i, 1); continue; }
        ctx.globalAlpha = p.life; ctx.fillStyle = p.col; ctx.shadowBlur = 14; ctx.shadowColor = p.col;
        ctx.fillRect(p.x, p.y, 2.5, 2.5);
      }
      ctx.globalAlpha = 1; ctx.shadowBlur = 0;
      raf = requestAnimationFrame(loop);
    };
    loop();
    window.addEventListener("resize", resize);
    window.addEventListener("mousemove", move);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", resize); window.removeEventListener("mousemove", move); };
  }, []);
  return <canvas ref={ref} className="pointer-events-none fixed inset-0 z-[55]" aria-hidden data-testid="particle-field" />;
}
