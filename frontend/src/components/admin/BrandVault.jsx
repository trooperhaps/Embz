import { useCallback, useEffect, useRef, useState } from "react";
import { FileText, FolderHeart, Loader2, Sparkles, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { adminApi, errMsg } from "@/lib/api";
import { AuthImage, fmtSize, openFile } from "@/components/admin/ChatComposer";
import { Btn, inputCls } from "@/components/admin/kit";

function BrandRow({ f, onChange }) {
  const [note, setNote] = useState(f.note);
  const save = (patch) => adminApi.put(`/chat/brand/${f.id}`, { active: f.active, note, ...patch }).then(onChange).catch((e) => toast.error(errMsg(e)));
  return (
    <div className={`flex items-center gap-3 border p-3 ${f.active ? "border-[var(--line)]" : "border-dashed border-[var(--line)] opacity-60"}`} data-testid={`brand-file-${f.id}`}>
      <button onClick={() => openFile(f.url)} className="flex-shrink-0">
        {f.type === "image" ? <AuthImage url={f.url} alt={f.name} className="h-14 w-14 object-cover" /> : <div className="flex h-14 w-14 items-center justify-center bg-[var(--card)]"><FileText className="text-volt" size={20} /></div>}
      </button>
      <div className="min-w-0 flex-1 space-y-1">
        <p className="truncate font-mono text-xs text-white">{f.name} <span className="text-[var(--muted-ink)]">· {fmtSize(f.size)}</span>{f.usage === "partial" && <span className="text-gold"> · AI reads only the first part (brand text limit reached)</span>}
          {f.usage === "skipped" && <span className="text-accent"> · not sent to AI — {f.type === "image" ? "max 4 active images" : "brand text limit reached"}</span>}
          {f.usage === "unreadable" && <span className="text-accent"> · text not readable</span>}</p>
        <input value={note} onChange={(e) => setNote(e.target.value)} onBlur={() => note !== f.note && save({ note })} placeholder="Note for the AI, e.g. 'primary logo, use on dark backgrounds'"
          className={`${inputCls} py-1.5 text-xs`} data-testid={`brand-note-${f.id}`} />
      </div>
      <Switch checked={f.active} onCheckedChange={(v) => save({ active: v })} data-testid={`brand-toggle-${f.id}`} />
      <button onClick={() => adminApi.delete(`/chat/brand/${f.id}`).then(onChange)} className="text-[var(--ink2)] hover:text-accent" data-testid={`brand-remove-${f.id}`}><Trash2 size={14} /></button>
    </div>
  );
}

export function BrandVault() {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState([]);
  const [busy, setBusy] = useState(false);
  const input = useRef(null);
  const load = useCallback(() => adminApi.get("/chat/brand").then((r) => setFiles(r.data)), []);
  useEffect(() => { load(); }, [load]);

  const upload = async (list) => {
    setBusy(true);
    for (const file of [...list]) {
      const fd = new FormData(); fd.append("file", file);
      try {
        const { data } = await adminApi.post("/chat/upload", fd);
        await adminApi.put(`/chat/brand/${data.file.id}`, { active: true, note: "" });
      } catch (e) { toast.error(`${file.name}: ${errMsg(e)}`); }
    }
    setBusy(false); load();
  };
  const active = files.filter((f) => f.active).length;
  const [guideBusy, setGuideBusy] = useState(false);
  const buildGuide = async () => {
    setGuideBusy(true);
    try {
      const { data: { job_id } } = await adminApi.post("/ai/brand-guide", { notes: "" });
      for (let i = 0; i < 100; i++) {
        await new Promise((r) => setTimeout(r, 3000));
        const { data: j } = await adminApi.get(`/ai/brand-guide/${job_id}`);
        if (j.status === "done") { toast.success(`${j.file.name} saved to the Brand Vault`); load(); break; }
        if (j.status === "failed") { toast.error(j.error); break; }
      }
    } catch (e) { toast.error(errMsg(e)); }
    setGuideBusy(false);
  };

  return (
    <>
      <button onClick={() => setOpen(true)} data-testid="brand-vault-button"
        className="flex items-center gap-2 border border-[var(--gold)] px-3 py-2 font-mono text-[10px] uppercase tracking-widest text-gold hover:bg-[var(--gold)]/10">
        <FolderHeart size={13} /> Brand vault ({active})
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto border-[var(--line)] bg-[#0B0B0E]" data-testid="brand-vault-dialog">
          <DialogHeader><DialogTitle className="font-heading text-2xl font-black uppercase">Brand vault</DialogTitle></DialogHeader>
          <p className="font-mono text-xs text-[var(--ink2)]">Files here are shared with the AI in every conversation. Logos and design images (up to 4 active) go with each message; brand guides and docs are read as rules.</p>
          <button onClick={buildGuide} disabled={guideBusy} data-testid="brand-guide-build-button"
            className="flex w-full items-center justify-center gap-2 bg-[var(--gold)] py-3 font-heading text-xs font-black uppercase tracking-widest text-[#08080A] hover:bg-white disabled:opacity-60">
            {guideBusy ? <><Loader2 size={14} className="animate-spin" /> Writing your brand guide…</> : <><Sparkles size={14} /> Build my brand guide with AI</>}
          </button>
          <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); upload(e.dataTransfer.files); }}
            className="flex flex-col items-center gap-2 border border-dashed border-[var(--line)] p-6 text-center hover:border-[var(--gold)]" data-testid="brand-dropzone">
            {busy ? <Loader2 className="animate-spin text-gold" /> : <Upload className="text-gold" />}
            <p className="font-mono text-xs">Drop logos, design files or brand guides here</p>
            <Btn variant="ghost" onClick={() => input.current?.click()} disabled={busy} data-testid="brand-upload-button">Choose files</Btn>
            <input ref={input} type="file" multiple hidden accept=".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.txt,.csv" onChange={(e) => { upload(e.target.files); e.target.value = ""; }} data-testid="brand-file-input" />
            <p className="font-mono text-[10px] text-[var(--muted-ink)]">JPG · PNG · WEBP up to 10 MB · PDF · DOC · DOCX · TXT · CSV up to 20 MB</p>
          </div>
          <div className="space-y-2">
            {files.map((f) => <BrandRow key={f.id} f={f} onChange={load} />)}
            {!files.length && <p className="font-mono text-xs text-[var(--muted-ink)]" data-testid="brand-empty">No brand files yet.</p>}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
