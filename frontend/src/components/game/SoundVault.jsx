import { useEffect, useRef, useState } from "react";
import { Power } from "lucide-react";
import { audio } from "@/lib/audio";
import { awardXP } from "@/context/GameContext";
import { LevelHead } from "@/components/game/LevelHead";
import { Stage } from "@/components/game/Stage";

export function SoundVault() {
  const [on, setOn] = useState(false);
  const [xy, setXy] = useState({ x: 0.3, y: 0.5 });
  const nodes = useRef(null);
  const canvas = useRef(null);

  useEffect(() => {
    if (!on) return;
    const c = audio();
    const o1 = c.createOscillator(), o2 = c.createOscillator(), f = c.createBiquadFilter(), g = c.createGain(), an = c.createAnalyser();
    o1.type = "sawtooth"; o2.type = "square"; o2.detune.value = 9; f.type = "lowpass"; f.Q.value = 8; g.gain.value = 0.06; an.fftSize = 1024;
    o1.connect(f); o2.connect(f); f.connect(g); g.connect(an); an.connect(c.destination); o1.start(); o2.start();
    nodes.current = { o1, o2, f, c };
    const ctx = canvas.current.getContext("2d"), buf = new Uint8Array(an.fftSize);
    let raf;
    const draw = () => {
      const { width: w, height: h } = canvas.current;
      an.getByteTimeDomainData(buf);
      ctx.fillStyle = "rgba(8,8,10,.35)"; ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = "#00F0FF"; ctx.lineWidth = 2; ctx.shadowBlur = 16; ctx.shadowColor = "#00F0FF";
      ctx.beginPath();
      buf.forEach((v, i) => { const x = (i / buf.length) * w, y = (v / 255) * h; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.stroke(); raf = requestAnimationFrame(draw);
    };
    draw();
    return () => { cancelAnimationFrame(raf); o1.stop(); o2.stop(); g.disconnect(); nodes.current = null; };
  }, [on]);

  useEffect(() => {
    const n = nodes.current;
    if (!n) return;
    const t = n.c.currentTime;
    const freq = 40 * Math.pow(2, xy.x * 4);
    n.o1.frequency.setTargetAtTime(freq, t, 0.05); n.o2.frequency.setTargetAtTime(freq * 1.5, t, 0.05);
    n.f.frequency.setTargetAtTime(200 + (1 - xy.y) * 7800, t, 0.05);
  }, [xy, on]);

  const move = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const p = e.touches?.[0] || e;
    setXy({ x: Math.min(1, Math.max(0, (p.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (p.clientY - r.top) / r.height)) });
    if (on) awardXP("sound_vault", 300, "Achievement: Frequency bender");
  };

  return (
    <Stage id="sound-vault" testid="level-09-sound-vault">
      <LevelHead num="09" eyebrow="Synth · XY pad" title="Sound Vault" sub="Power the drone, then drag across the pad. Left↔right bends the pitch, up↕down opens the filter." color="var(--volt)" />
      <div className="mt-12 grid gap-6 lg:grid-cols-12">
        <div onMouseMove={(e) => e.buttons && move(e)} onMouseDown={move} onTouchMove={move} className="relative aspect-square cursor-crosshair touch-none border border-[var(--volt)]/40 bg-[#0B0B0E] lg:col-span-5" data-testid="sound-xy-pad">
          <div className="absolute inset-0 grid-lines opacity-30" />
          <span className="absolute h-full w-px bg-[var(--volt)]/40" style={{ left: `${xy.x * 100}%` }} />
          <span className="absolute h-px w-full bg-[var(--volt)]/40" style={{ top: `${xy.y * 100}%` }} />
          <span className="absolute h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[var(--volt)] shadow-[0_0_30px_var(--volt)]" style={{ left: `${xy.x * 100}%`, top: `${xy.y * 100}%` }} />
          <p className="absolute bottom-2 left-2 font-mono text-[10px] uppercase tracking-widest text-[var(--ink2)]">Pitch {Math.round(40 * Math.pow(2, xy.x * 4))}Hz · Filter {Math.round(200 + (1 - xy.y) * 7800)}Hz</p>
        </div>
        <div className="relative lg:col-span-7">
          <canvas ref={canvas} width={900} height={420} className="h-full min-h-[260px] w-full border border-[var(--line)] bg-[#08080A]" data-testid="sound-oscilloscope" />
          <button onClick={() => setOn(!on)} className={`absolute left-4 top-4 flex items-center gap-2 px-5 py-3 font-heading text-sm font-black uppercase tracking-widest ${on ? "bg-[var(--volt)] text-[#08080A]" : "border border-[var(--volt)] text-volt"}`} data-testid="sound-power-button">
            <Power size={16} /> {on ? "Drone on" : "Power up"}
          </button>
        </div>
      </div>
    </Stage>
  );
}
