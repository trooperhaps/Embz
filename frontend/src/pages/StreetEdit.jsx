import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { useStore } from "@/context/StoreContext";
import { Header } from "@/components/store/Header";
import { CartDrawer } from "@/components/store/CartDrawer";
import { Footer } from "@/components/store/Footer";
import { useProducts } from "@/components/store/ShopSection";
import { api, errMsg, money, mediaUrl } from "@/lib/api";

const edit = [
  ["de37809b-2917-4b07-91ca-276baea28124", "Drop-shoulder tee", "A relaxed shoulder and an all-over print. Let the tee do the talking with plain black shorts."],
  ["376a889a-4244-4f7b-be07-4fbebf9510fe", "Red Mask hoodie", "Take the Red Mask graphic into cooler nights. Layer it over a plain tee and keep the rest simple."],
  ["49924765-b0c7-477e-ab69-84193178240a", "Red Mask singlet", "Prefer the graphic without the sleeves? Pick the singlet for hot days."],
  ["99c00ebb-3474-452c-9d0d-cbbdb4d73f05", "Red Mask cap", "Start small. Take the Red Mask detail into a fit you already own."]
];

const campaignPieces = {
  tee: edit[0][0], hoodie: edit[1][0], singlet: edit[2][0], cap: edit[3][0]
};

function available(products) {
  return edit.map(([id, title, copy]) => ({
    p: products?.find(item => item.id === id && item.stock > 0 && item.images?.[0] && item.price_cents > 0),
    title, copy
  })).filter(item => item.p);
}

const button = "inline-flex min-h-[48px] items-center justify-center gap-3 bg-accent px-5 py-3 font-heading text-sm font-black uppercase tracking-wide text-black hover:bg-white";
export default function StreetEdit() {
  const products = useProducts();
  const { settings } = useStore();
  const [params] = useSearchParams();
  const [choice, choose] = useState("");
  const piece = params.get("piece");
  const linkedPiece = Object.hasOwn(campaignPieces, piece) ? campaignPieces[piece] : "";
  const list = available(products);
  const selected = list.find(item => item.p.id === (choice || linkedPiece)) || list[0];
  const extra = list.find(item => item.p.id === (selected?.p.id === edit[3][0] ? edit[1][0] : edit[3][0]));
  const missingCampaignPiece = Boolean(linkedPiece && Array.isArray(products) && !list.some(item => item.p.id === linkedPiece));
  const cur = settings?.commerce?.currency || "aud";
  const price = p => money(p.price_cents, cur);
  return <>
    <Header /><CartDrawer />
    <main className="mx-auto max-w-7xl px-5 pb-24 pt-28 sm:px-10">
      <p className="font-mono text-xs uppercase tracking-[.24em] text-accent">EMBZ / Street edit 01</p>
      <h1 className="my-5 font-display text-[clamp(3rem,8vw,7rem)] uppercase leading-none">One print or <span className="text-accent">head to toe?</span></h1>
      {missingCampaignPiece && <p role="status" className="mb-5 border-l-2 border-accent pl-3">The piece from your link is unavailable. Explore the rest of the edit below.</p>}
      {!selected ? <p role="status" className="py-16">{products === null ? "Loading the edit…" : "These pieces are unavailable right now."} <Link to="/shop" className="underline">Browse the shop</Link></p> :
        <div className="grid items-start gap-6 lg:grid-cols-2 lg:gap-12">
          <div className="relative bg-[#121215]">
            <Link to={`/product/${selected.p.id}`}><img className="aspect-square max-h-[65vh] w-full object-contain" src={mediaUrl(selected.p.images[0])} alt={selected.p.name} /></Link>
            <span className="absolute left-3 top-3 bg-black px-3 py-2 font-mono text-xs text-white">0{list.indexOf(selected)+1} / 0{list.length}</span>
          </div>
          <div>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Compare pieces">
              {list.map(({ p, title }) => <button key={p.id} type="button" aria-pressed={selected.p.id === p.id}
                onClick={() => choose(p.id)} className={`flex flex-wrap items-center gap-2 border p-2 text-left hover:border-white ${selected.p.id === p.id ? "border-accent" : "border-[var(--line)]"}`}>
                <img alt="" src={mediaUrl(p.images[0])} className="h-12 w-12 object-contain" />
                <span className="text-xs font-bold uppercase">{title}<span className="mt-1 block font-mono">{price(p)}</span></span>
              </button>)}
            </div>
            <div aria-live="polite" className="my-6">
              <h2 className="font-heading text-3xl font-black uppercase">{selected.title}</h2>
              <p className="mt-2 text-[var(--ink2)]">{selected.copy}</p>
              {selected.p.sizes?.length > 0 && <p className="mt-4 font-mono text-xs uppercase">Listed sizes · {selected.p.sizes.join(" / ")}</p>}
            </div>
            <Link to={`/product/${selected.p.id}`} className={button}>View piece · {price(selected.p)} <ArrowUpRight size={18}/></Link>
            <Link to="/shop" className="inline-block p-4 text-sm underline">Full shop</Link>
            {extra && <aside className="mt-6 border-t border-[var(--line)] pt-5">
              <p className="font-mono text-xs uppercase tracking-widest text-accent">Wear it with</p>
              <Link className="mt-2 flex items-center gap-3 hover:underline" to={`/product/${extra.p.id}`}>
                <img src={mediaUrl(extra.p.images[0])} alt="" className="h-16 w-16 object-contain" />
                <span>{extra.title} · {price(extra.p)}</span><ArrowUpRight size={16} />
              </Link>
              <p className="mt-2 text-sm">Both pieces {money(selected.p.price_cents + extra.p.price_cents, cur)} before shipping. Add each separately.</p>
            </aside>}
          </div>
        </div>}
      <div className="mt-12 grid gap-10 border-t border-[var(--line)] pt-8 md:grid-cols-2">
        <div>
          <h2 className="mb-3 font-heading text-xl font-black uppercase">Before you choose</h2>
          <details className="border-b border-[var(--line)] py-4"><summary className="cursor-pointer font-bold">How do I choose my size?</summary><p className="mt-2">Open the piece for its sizes and fit notes. Compare any listed measurements with a garment you own. Size labels can vary between cuts.</p></details>
          <details className="border-b border-[var(--line)] py-4"><summary className="cursor-pointer font-bold">Can I buy just one piece?</summary><p className="mt-2">Yes. Each item has its own price. Choose your size and add only what you want.</p></details>
          <details className="border-b border-[var(--line)] py-4"><summary className="cursor-pointer font-bold">What about delivery and returns?</summary><p className="mt-2">Check <Link className="underline" to="/shipping">shipping</Link> and <Link className="underline" to="/returns">returns</Link> before ordering. Review the full total at checkout before paying.</p></details>
        </div>
        <EditAlerts sourceRef={params.get("via")} />
      </div>
    </main>
    <Footer />
  </>;
}

function EditAlerts({ sourceRef }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function join(e) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const email = new FormData(form).get("email").trim();
    const source = "edit01-" + (["story","reel","community","tiktok","shorts"].includes(sourceRef) ? sourceRef : "direct");
    setBusy(true);
    try {
      const { data } = await api.post("/subscribe", { email, source });
      setMessage(data.message);
      if (data.confirmation === "sent" || data.status === "confirmed") form.reset();
    } catch (error) { setMessage(errMsg(error)); }
    finally { setBusy(false); }
  }
  return <form onSubmit={join} id="alerts" className="scroll-mt-24 bg-[#101013] p-6 text-white">
    <h2 className="font-display text-4xl uppercase">Get drop alerts</h2>
    <p className="my-3 text-sm">Sign up for EMBZ release emails. Confirm by email to join. Unsubscribe anytime.</p>
    <label className="block text-sm">Email address
      <input type="email" name="email" required autoComplete="email" maxLength={254} className="mb-3 mt-2 block w-full border border-white/40 bg-black px-3 py-3 text-base" />
    </label>
    <button className={button} disabled={busy}>{busy ? "Submitting…" : "Send confirmation"}</button>
    <Link className="ml-3 text-xs underline" to="/privacy">Privacy</Link>
    <p role="status" className="mt-3 text-sm">{message}</p>
  </form>;
}
