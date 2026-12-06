import { useEffect, useState } from "react";
import { ExternalLink, Loader2, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { adminApi, errMsg, mediaUrl } from "@/lib/api";
import { pollJob } from "@/lib/jobs";
import { Btn, Field, Panel, inputCls } from "@/components/admin/kit";
import { ProductPicker } from "@/components/admin/DropPlanner";

function Generator({ req, products, onClose, onDone }) {
  const [ids, setIds] = useState([]);
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => { if (req) { setIds(req.product_ids || []); setTitle(req.title || ""); } }, [req]);
  const go = async () => {
    setBusy("Starting…");
    try {
      const { data } = await adminApi.post("/lookbooks", { product_ids: ids, title, notes, drop_id: req.drop_id || null });
      const r = await pollJob(data.job_id, setBusy, 4000);
      toast.success(`Lookbook ready — ${r.looks} looks${r.failed ? `, ${r.failed} failed` : ""}. Review and publish it.`);
      onDone(); onClose();
    } catch (e) { toast.error(errMsg(e)); }
    setBusy("");
  };
  return (
    <Dialog open={!!req} onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-2xl border-[var(--line)] bg-[#0B0B0E]" data-testid="lookbook-generator-dialog">
        <DialogHeader><DialogTitle className="font-heading text-2xl font-black uppercase">Generate a lookbook</DialogTitle></DialogHeader>
        <p className="font-mono text-xs text-[var(--ink2)]">The AI art-directs one cohesive series and shoots one editorial image per product, in your brand style and logo placement. About 20–40 seconds per look.</p>
        <Field label={`Products (${ids.length}/12)`}><ProductPicker products={products} value={ids} onChange={(v) => setIds(v.slice(0, 12))} testid="lookbook-products" /></Field>
        <Field label="Title (optional)"><input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} data-testid="lookbook-title-input" /></Field>
        <Field label="Direction notes (optional)"><input className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Rooftop at night, rain, motion blur" data-testid="lookbook-notes-input" /></Field>
        <div className="flex justify-end gap-2">
          <Btn variant="ghost" onClick={onClose} disabled={!!busy}>Cancel</Btn>
          <Btn onClick={go} disabled={!!busy || !ids.length} data-testid="lookbook-generate-button">{busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} {busy || `Shoot ${ids.length} look${ids.length === 1 ? "" : "s"}`}</Btn>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function LookbookCard({ lb, onChange }) {
  const [e, setE] = useState(lb);
  useEffect(() => setE(lb), [lb]);
  const save = async (status = e.status) => {
    try { await adminApi.put(`/lookbooks/${lb.id}`, { title: e.title, intro: e.intro, status, looks: e.looks.map((l) => ({ image: l.image, caption: l.caption })) }); toast.success(status === "published" ? "Published — live in Level 06" : "Saved"); onChange(); }
    catch (err) { toast.error(errMsg(err)); }
  };
  const setLook = (i, patch) => setE({ ...e, looks: patch ? e.looks.map((l, j) => (j === i ? { ...l, ...patch } : l)) : e.looks.filter((_, j) => j !== i) });
  return (
    <div className="space-y-3 border border-[var(--line)] p-4" data-testid={`lookbook-card-${lb.id}`}>
      <div className="flex items-center gap-2">
        <input className={`${inputCls} font-heading font-black uppercase`} value={e.title} onChange={(x) => setE({ ...e, title: x.target.value })} data-testid={`lookbook-edit-title-${lb.id}`} />
        <span className={`px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${lb.status === "published" ? "bg-[var(--acid)] text-[#08080A]" : "bg-[var(--line)]"}`}>{lb.status}</span>
      </div>
      <textarea rows={2} className={inputCls} value={e.intro} onChange={(x) => setE({ ...e, intro: x.target.value })} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {e.looks.map((l, i) => (
          <div key={l.image} className="relative">
            <img src={mediaUrl(l.image)} alt="" className="aspect-[3/4] w-full border border-[var(--line)] object-cover" />
            <button onClick={() => setLook(i)} className="absolute right-1 top-1 bg-[#08080A]/80 p-1 hover:text-accent" title="Remove look" data-testid={`lookbook-remove-look-${i}`}><X size={12} /></button>
            <input className={`${inputCls} mt-1 text-xs`} value={l.caption} onChange={(x) => setLook(i, { caption: x.target.value })} />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Btn variant="ghost" onClick={() => save()} data-testid={`lookbook-save-${lb.id}`}>Save</Btn>
        {lb.status === "published" ? <Btn variant="ghost" onClick={() => save("draft")} data-testid={`lookbook-unpublish-${lb.id}`}>Unpublish</Btn>
          : <Btn onClick={() => save("published")} data-testid={`lookbook-publish-${lb.id}`}>Publish to store</Btn>}
        {lb.status === "published" && <a href={`/lookbook/${lb.id}`} target="_blank" rel="noreferrer"><Btn variant="ghost"><ExternalLink size={13} /> View</Btn></a>}
        <Btn variant="ghost" onClick={async () => { if (window.confirm("Archive this lookbook?")) { await adminApi.delete(`/lookbooks/${lb.id}`); onChange(); } }} data-testid={`lookbook-archive-${lb.id}`}><Trash2 size={13} /></Btn>
      </div>
    </div>
  );
}

export function LookbookStudio({ products, request, setRequest }) {
  const [items, setItems] = useState([]);
  const load = () => adminApi.get("/lookbooks").then((r) => setItems(r.data)).catch((err) => toast.error(errMsg(err)));
  useEffect(() => { load(); }, []);
  return (
    <Panel title="Lookbook generator" testid="lookbook-studio" right={<Btn onClick={() => setRequest({ product_ids: products.filter((p) => p.status !== "active").map((p) => p.id).slice(0, 12) })} data-testid="lookbook-new-button"><Sparkles size={13} /> New lookbook</Btn>}>
      <div className="space-y-4">
        {items.map((lb) => <LookbookCard key={lb.id} lb={lb} onChange={load} />)}
        {!items.length && <p className="font-mono text-xs text-[var(--muted-ink)]" data-testid="lookbooks-empty">No lookbooks yet. Generate one from your newest pieces — publish it and it appears in Level 06 on the store.</p>}
      </div>
      <Generator req={request} products={products} onClose={() => setRequest(null)} onDone={load} />
    </Panel>
  );
}
