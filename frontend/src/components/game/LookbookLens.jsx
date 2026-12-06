import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { motion, useMotionValue, useSpring } from "framer-motion";
import { ArrowUpRight, Camera } from "lucide-react";
import { api, mediaUrl } from "@/lib/api";
import { awardXP } from "@/context/GameContext";
import { LevelHead } from "@/components/game/LevelHead";
import { Stage } from "@/components/game/Stage";

function Look({ l, i }) {
  const [lens, setLens] = useState(null);
  return (
    <motion.figure initial={{ opacity: 0, y: 60, rotate: i % 2 ? 3 : -3 }} whileInView={{ opacity: 1, y: 0, rotate: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.08 }}
      className={`relative w-[78vw] flex-shrink-0 sm:w-[36vw] ${i % 2 ? "mt-16" : ""}`} data-testid={`lookbook-look-${i}`}>
      <div className="relative aspect-[3/4] overflow-hidden border border-[var(--line)]" onMouseLeave={() => setLens(null)}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setLens({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 }); }}>
        <img src={mediaUrl(l.image)} alt={l.product_name} draggable={false} className="hdr-img h-full w-full object-cover" />
        {lens && <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: `url(${mediaUrl(l.image)})`, backgroundSize: "250%", backgroundPosition: `${lens.x}% ${lens.y}%`, clipPath: `circle(70px at ${lens.x}% ${lens.y}%)` }} />}
        <span className="absolute left-3 top-3 bg-[#08080A]/80 px-2 py-1 font-mono text-[10px] uppercase tracking-widest">Look {String(i + 1).padStart(2, "0")}</span>
      </div>
      <figcaption className="mt-3 flex items-start justify-between gap-3">
        <div><p className="font-heading text-lg font-black uppercase">{l.product_name}</p><p className="font-mono text-xs text-[var(--ink2)]">{l.caption}</p></div>
        {l.live && <Link to={`/product/${l.product_id}`} className="flex-shrink-0 border border-[var(--line)] p-2 hover:border-white" data-testid={`lookbook-look-link-${i}`}><ArrowUpRight size={16} /></Link>}
      </figcaption>
    </motion.figure>
  );
}

export function LookbookLens() {
  const [lb, setLb] = useState(undefined);
  const track = useRef(null);
  const [w, setW] = useState(0);
  const x = useSpring(useMotionValue(0), { stiffness: 200, damping: 30 });
  useEffect(() => { api.get("/lookbooks/latest").then((r) => setLb(r.data)).catch(() => setLb(null)); }, []);
  useEffect(() => { if (track.current) setW(Math.max(0, track.current.scrollWidth - track.current.parentElement.clientWidth)); }, [lb]);

  return (
    <Stage id="lookbook" testid="level-06-lookbook" bleed>
      <div className="px-5 sm:px-10">
        <LevelHead num="06" eyebrow="Night runway" title={lb?.title || "Lookbook"} sub={lb ? lb.intro : "The next lookbook is being shot. It lands here the moment it's published."} color="var(--accent)" />
      </div>
      {lb?.looks?.length ? (
        <>
          <motion.div ref={track} drag="x" dragConstraints={{ left: -w, right: 0 }} style={{ x }} onDragEnd={() => awardXP("lookbook", 200, "Runway scout")}
            className="mt-6 flex cursor-grab gap-6 px-5 active:cursor-grabbing sm:px-10" data-testid="lookbook-track">
            {lb.looks.map((l, i) => <Look key={l.image} l={l} i={i} />)}
          </motion.div>
          <div className="mt-8 flex items-center justify-between px-5 font-mono text-[10px] uppercase tracking-[0.3em] text-[var(--ink2)] sm:px-10">
            <span>Drag ← → · hover to zoom</span>
            <Link to={`/lookbook/${lb.id}`} className="flex items-center gap-1 text-white hover:text-accent" data-testid="lookbook-open-full">Full lookbook <ArrowUpRight size={12} /></Link>
          </div>
        </>
      ) : (
        <motion.div onViewportEnter={() => setTimeout(() => awardXP("lookbook", 200, "Stage clear: runway scouted"), 1200)} className="mx-5 mt-14 flex aspect-[21/9] items-center justify-center border border-dashed border-[var(--line)] sm:mx-10" data-testid="lookbook-empty">
          <div className="text-center">
            <Camera className="mx-auto text-accent" size={36} />
            <p className="mt-3 font-display text-4xl uppercase">{lb === undefined ? "Developing…" : "In the darkroom"}</p>
          </div>
        </motion.div>
      )}
    </Stage>
  );
}
