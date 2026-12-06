import { useEffect, useState } from "react";
import { CalendarClock, Loader2, Plus, Rocket, Sparkles, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { adminApi, errMsg, mediaUrl } from "@/lib/api";
import { Btn, Field, Panel, inputCls } from "@/components/admin/kit";

export function ProductPicker({ products, value, onChange, testid }) {
  return (
    <div className="grid max-h-56 gap-1 overflow-y-auto border border-[var(--line)] p-2 sm:grid-cols-2" data-testid={testid}>
      {products.map((p) => (
        <label key={p.id} className={`flex cursor-pointer items-center gap-2 border p-1.5 font-mono text-[11px] ${value.includes(p.id) ? "border-[var(--accent)]" : "border-transparent"}`}>
          <input type="checkbox" checked={value.includes(p.id)} onChange={() => onChange(value.includes(p.id) ? value.filter((x) => x !== p.id) : [...value, p.id])} className="accent-[var(--accent)]" data-testid={`${testid}-${p.id}`} />
          {p.images?.[0] ? <img src={mediaUrl(p.images[0])} alt="" className="h-8 w-8 object-cover" /> : <span className="h-8 w-8 bg-[var(--card)]" />}
          <span className="flex-1 truncate">{p.name}</span><span className="text-[var(--muted-ink)]">{p.status === "active" ? "live" : "draft"}</span>
        </label>
      ))}
      {!products.length && <p className="p-3 font-mono text-xs text-[var(--muted-ink)]">No products yet — create some first.</p>}
    </div>
  );
}

const toLocal = (iso) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 16); };
const blank = (ids) => ({ name: "", launch_at: toLocal(Date.now() + 864e5 * 3), product_ids: ids || [], email_mode: "draft", email_subject: "", email_body: "", social: [] });

function DropForm({ open, initial, products, onClose, onSaved }) {
  const [d, setD] = useState(blank());
  const [kit, setKit] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setD(initial?.id ? { ...initial, launch_at: toLocal(initial.launch_at) } : blank(initial?.product_ids)); }, [open, initial]);
  const set = (k, v) => setD((p) => ({ ...p, [k]: v }));

  const genKit = async () => {
    setKit(true);
    try { const { data } = await adminApi.post("/drops/kit", { name: d.name || "New drop", product_ids: d.product_ids, launch_at: new Date(d.launch_at).toISOString() }); setD((p) => ({ ...p, ...data })); toast.success("Launch kit written"); }
    catch (e) { toast.error(errMsg(e)); }
    setKit(false);
  };
  const save = async () => {
    setBusy(true);
    try {
      const body = { ...d, launch_at: new Date(d.launch_at).toISOString(), store_url: window.location.origin };
      d.id ? await adminApi.put(`/drops/${d.id}`, body) : await adminApi.post("/drops", body);
      toast.success("Drop scheduled — the countdown is live on the store"); onSaved(); onClose();
    } catch (e) { toast.error(errMsg(e)); }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto border-[var(--line)] bg-[#0B0B0E]" data-testid="drop-form-dialog">
        <DialogHeader><DialogTitle className="font-heading text-2xl font-black uppercase">{d.id ? "Edit drop" : "Plan a drop"}</DialogTitle></DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Drop name"><input className={inputCls} value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="Drop 02 — Night Shift" data-testid="drop-name-input" /></Field>
          <Field label="Launch (your local time)"><input type="datetime-local" className={inputCls} value={d.launch_at} onChange={(e) => set("launch_at", e.target.value)} data-testid="drop-launch-input" /></Field>
        </div>
        <Field label={`Products (${d.product_ids.length}) — drafts go live at launch`}><ProductPicker products={products} value={d.product_ids} onChange={(v) => set("product_ids", v)} testid="drop-products" /></Field>
        <div className="flex items-center justify-between border-t border-[var(--line)] pt-4">
          <p className="font-mono text-[11px] uppercase tracking-widest text-[var(--ink2)]">Launch kit</p>
          <Btn variant="ghost" onClick={genKit} disabled={kit || !d.product_ids.length} data-testid="drop-kit-button">{kit ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Write email + posts with AI</Btn>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Launch email" hint="Sends through your Mailchimp audience">
            <select className={inputCls} value={d.email_mode} onChange={(e) => set("email_mode", e.target.value)} data-testid="drop-email-mode">
              <option value="send">Send at launch</option><option value="draft">Create Mailchimp draft</option><option value="off">No email</option>
            </select>
          </Field>
          <div className="sm:col-span-2"><Field label="Subject"><input className={inputCls} value={d.email_subject} onChange={(e) => set("email_subject", e.target.value)} data-testid="drop-email-subject" /></Field></div>
        </div>
        <Field label="Email body"><textarea rows={5} className={inputCls} value={d.email_body} onChange={(e) => set("email_body", e.target.value)} data-testid="drop-email-body" /></Field>
        <div className="space-y-2">
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink2)]">Social posts — saved to Marketing at launch, ready to post</p>
          {d.social.map((s, i) => (
            <div key={i} className="flex gap-2" data-testid={`drop-social-${i}`}>
              <input className={`${inputCls} w-28`} value={s.channel} onChange={(e) => set("social", d.social.map((x, j) => (j === i ? { ...x, channel: e.target.value } : x)))} />
              <textarea rows={2} className={inputCls} value={s.content} onChange={(e) => set("social", d.social.map((x, j) => (j === i ? { ...x, content: e.target.value } : x)))} />
              <button onClick={() => set("social", d.social.filter((_, j) => j !== i))} className="text-[var(--ink2)] hover:text-accent" data-testid={`drop-social-remove-${i}`}><X size={14} /></button>
            </div>
          ))}
          <button onClick={() => set("social", [...d.social, { channel: "instagram", content: "" }])} className="flex items-center gap-1 font-mono text-[11px] uppercase text-[var(--ink2)] hover:text-white" data-testid="drop-social-add"><Plus size={12} /> Add post</button>
        </div>
        <div className="flex justify-end gap-2">
          <Btn variant="ghost" onClick={onClose}>Cancel</Btn>
          <Btn onClick={save} disabled={busy || !d.name || !d.product_ids.length} data-testid="drop-save-button">{busy && <Loader2 size={14} className="animate-spin" />} <CalendarClock size={14} /> Schedule drop</Btn>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function DropCard({ d, onEdit, onChange, onLookbook }) {
  const launch = async () => {
    if (d.status !== "failed" && !window.confirm(`Launch "${d.name}" now? Products go live${d.email_mode === "send" ? " and the email is sent" : ""}.`)) return;
    try { await adminApi.post(`/drops/${d.id}/launch`); toast.success("Drop launched"); } catch (e) { toast.error(errMsg(e)); }
    onChange();
  };
  const cancel = async () => { if (window.confirm("Cancel this drop?")) { await adminApi.delete(`/drops/${d.id}`); onChange(); } };
  const r = d.results;
  return (
    <div className="border border-[var(--line)] p-4" data-testid={`drop-card-${d.id}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-heading text-lg font-black uppercase">{d.name}</p>
        <span className={`px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${d.status === "live" ? "bg-[var(--acid)] text-[#08080A]" : d.status === "failed" ? "bg-accent text-[#08080A]" : "bg-[var(--gold)] text-[#08080A]"}`} data-testid={`drop-status-${d.id}`}>{d.status}</span>
      </div>
      <p className="mt-1 font-mono text-xs text-[var(--ink2)]">{new Date(d.launch_at).toLocaleString()} · {d.product_ids.length} products · email: {d.email_mode} · {d.social.length} posts</p>
      {d.status === "failed" && (
        <div className="mt-2 border border-[var(--accent)]/50 p-2 font-mono text-[11px]" data-testid={`drop-error-${d.id}`}>
          <p className="text-accent">{d.error}</p>
          <p className="text-[var(--ink2)]">Done so far: {d.steps?.products ? `${d.steps.products.published.length} products live` : "nothing published"}{d.steps?.email ? ` · email ${d.steps.email}` : ""}. Retrying skips finished steps{d.attempts < 3 ? " — it also retries by itself every 15 min" : ""}.</p>
        </div>
      )}
      {r && <p className="mt-2 font-mono text-[11px] text-[var(--ink2)]" data-testid={`drop-results-${d.id}`}>Live: {r.published.join(", ") || "none"}{r.held.length ? ` · Held by brand check: ${r.held.join(", ")}` : ""} · Email: {r.email}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        {d.status === "failed" && <Btn onClick={launch} data-testid={`drop-retry-${d.id}`}><Rocket size={13} /> Retry launch</Btn>}
        {d.status === "scheduled" && <>
          <Btn variant="ghost" onClick={() => onEdit(d)} data-testid={`drop-edit-${d.id}`}>Edit</Btn>
          <Btn onClick={launch} data-testid={`drop-launch-${d.id}`}><Rocket size={13} /> Launch now</Btn>
          <Btn variant="ghost" onClick={cancel} data-testid={`drop-cancel-${d.id}`}><Trash2 size={13} /></Btn>
        </>}
        <Btn variant="ghost" onClick={() => onLookbook(d)} data-testid={`drop-lookbook-${d.id}`}>Make lookbook</Btn>
      </div>
    </div>
  );
}

export function DropPlanner({ products, prefill, onLookbook }) {
  const [drops, setDrops] = useState([]);
  const [form, setForm] = useState(null);
  const load = () => adminApi.get("/drops").then((r) => setDrops(r.data)).catch((e) => toast.error(errMsg(e)));
  useEffect(() => { load(); }, []);
  useEffect(() => { if (prefill?.length) setForm({ product_ids: prefill }); }, [prefill]);
  return (
    <Panel title="Drop launch planner" testid="drop-planner" right={<Btn onClick={() => setForm({})} data-testid="drop-new-button"><Plus size={13} /> Plan a drop</Btn>}>
      <div className="space-y-3">
        {drops.map((d) => <DropCard key={d.id} d={d} onEdit={setForm} onChange={load} onLookbook={onLookbook} />)}
        {!drops.length && <p className="font-mono text-xs text-[var(--muted-ink)]" data-testid="drops-empty">No drops planned. Schedule one and the store shows a live countdown in Level 08.</p>}
      </div>
      <DropForm open={!!form} initial={form} products={products} onClose={() => setForm(null)} onSaved={load} />
    </Panel>
  );
}
