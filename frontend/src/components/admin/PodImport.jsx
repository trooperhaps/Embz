import { useEffect, useState } from "react";
import { Check, DownloadCloud, FileSpreadsheet, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { adminApi, errMsg } from "@/lib/api";
import { Btn } from "@/components/admin/kit";

const STORES = [["printful", "Printful"], ["yoycol", "Yoycol"], ["merchize", "Merchize"], ["printdoors", "Printdoors"]];

function RemoteList({ prov, onDone }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const [sel, setSel] = useState([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [errors, setErrors] = useState([]);
  const [summary, setSummary] = useState("");
  const load = () => adminApi.get(`/pod/${prov}/products`).then((r) => setRows(r.data)).catch((e) => setErr(errMsg(e)));
  useEffect(() => {
    setRows(null); setErr(""); setSel([]); setErrors([]); setSummary(""); setProgress(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prov]);
  const go = async (ids) => {
    const list = [...new Set(ids)].slice(0, 200);
    if (!list.length) return;
    setBusy(true); setErrors([]); setSummary("");
    let imported = 0, review = 0;
    const errs = [];
    // Chunked so progress is real and a failure doesn't lose the whole run.
    for (let i = 0; i < list.length; i += 20) {
      const chunk = list.slice(i, i + 20);
      setProgress({ done: i, total: list.length });
      try {
        const { data } = await adminApi.post(`/pod/${prov}/import`, { external_ids: chunk });
        imported += data.imported || 0;
        review += data.needs_price_review || 0;
        errs.push(...(data.errors || []));
      } catch (e) { errs.push(errMsg(e)); }
    }
    setProgress({ done: list.length, total: list.length });
    setErrors(errs);
    setSummary(`${imported} imported as drafts${review ? ` · ${review} need price review` : ""}${errs.length ? ` · ${errs.length} failed` : ""}`);
    toast.success(`${imported} product${imported === 1 ? "" : "s"} imported as drafts`);
    await load();
    onDone();
    setBusy(false);
  };
  if (err) return <p className="border border-[var(--accent)]/50 p-4 font-mono text-xs text-accent" data-testid="pod-import-error">{err}</p>;
  if (!rows) return <Loader2 className="animate-spin" size={18} />;
  if (!rows.length) return <p className="font-mono text-xs text-[var(--muted-ink)]" data-testid="pod-import-empty">No designed products found in this store yet — design one there first.</p>;
  const allIds = rows.map((r) => r.external_id);
  const importedCount = rows.filter((r) => r.imported_id).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Btn variant="ghost" onClick={() => setSel(sel.length === allIds.length ? [] : allIds)} disabled={busy} data-testid="pod-import-select-all">
          {sel.length === allIds.length ? "Clear selection" : `Select all (${allIds.length})`}
        </Btn>
        <Btn onClick={() => go(allIds)} disabled={busy} data-testid="pod-import-all">
          {busy && <Loader2 size={14} className="animate-spin" />} Import all {allIds.length} as drafts
        </Btn>
        <span className="font-mono text-[11px] uppercase tracking-widest text-[var(--muted-ink)]" data-testid="pod-import-counts">
          {rows.length} in store · {importedCount} already imported · {sel.length} selected
        </span>
      </div>
      {progress && (
        <div data-testid="pod-import-progress" aria-live="polite">
          <div className="h-2 border border-[var(--line)]"><div className="h-full bg-accent transition-all" style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }} /></div>
          <p className="mt-1 font-mono text-[11px] uppercase tracking-widest text-[var(--muted-ink)]">Importing {progress.done}/{progress.total}</p>
        </div>
      )}
      {summary && <p className="border border-[var(--line)] p-3 font-mono text-xs" data-testid="pod-import-summary">{summary}</p>}
      {errors.length > 0 && (
        <ul className="max-h-32 space-y-1 overflow-y-auto border border-[var(--accent)]/50 p-3 font-mono text-xs text-accent" data-testid="pod-import-errors">
          {errors.map((x, i) => <li key={i}>{x}</li>)}
        </ul>
      )}
      <div className="grid max-h-[50vh] gap-2 overflow-y-auto sm:grid-cols-2" data-testid="pod-import-list">
        {rows.map((r) => (
          <label key={r.external_id} className={`flex cursor-pointer items-center gap-3 border p-2 font-mono text-xs ${sel.includes(r.external_id) ? "border-[var(--accent)]" : "border-[var(--line)]"}`} data-testid={`pod-remote-${r.external_id}`}>
            <input type="checkbox" checked={sel.includes(r.external_id)} disabled={busy} aria-label={`Select ${r.name || r.external_id} for import`} onChange={() => setSel((s) => (s.includes(r.external_id) ? s.filter((x) => x !== r.external_id) : [...s, r.external_id]))} className="accent-[var(--accent)]" />
            {r.image ? <img src={r.image} alt="" className="h-12 w-12 object-cover" /> : <span className="h-12 w-12 bg-[var(--card)]" />}
            <span className="flex-1 truncate">{r.name}</span>
            {r.imported_id
              ? <span className="flex shrink-0 items-center gap-1 bg-[var(--acid)] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#08080A]" data-testid={`pod-imported-badge-${r.external_id}`}><Check size={12} /> Imported</span>
              : <span className="shrink-0 border border-[var(--line)] px-1.5 py-0.5 text-[10px] uppercase text-[var(--muted-ink)]">New</span>}
          </label>
        ))}
      </div>
      <Btn onClick={() => go(sel)} disabled={busy || !sel.length} data-testid="pod-import-confirm">{busy && <Loader2 size={14} className="animate-spin" />} Import selected {sel.length}</Btn>
      <p className="font-mono text-[11px] text-[var(--muted-ink)]">Imports land as drafts. Tees price at A$49.95 and hoodies at A$89.95; other categories are flagged for price review. Nothing publishes automatically.</p>
    </div>
  );
}

function PrintdoorsCsv({ onDone }) {
  const [busy, setBusy] = useState(false);
  const up = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData(); fd.append("file", file);
      const { data } = await adminApi.post("/pod/printdoors/csv", fd);
      toast.success(`${data.imported} product${data.imported === 1 ? "" : "s"} imported`); onDone();
    } catch (e) { toast.error(errMsg(e)); }
    setBusy(false);
  };
  return (
    <div className="space-y-3 font-mono text-xs text-[var(--ink2)]" data-testid="printdoors-csv">
      <p>Printdoors doesn't offer a public product API, so import its products with a spreadsheet exported from Printdoors. Columns: <b className="text-white">product_name, variant_id, size, color, image_url, price</b>. Paid orders are queued in Fulfilment for spreadsheet export.</p>
      <label className="inline-flex cursor-pointer items-center gap-2 border border-[var(--line)] px-4 py-2 uppercase hover:border-white">
        {busy ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />} Upload CSV
        <input type="file" accept=".csv" hidden onChange={(e) => { up(e.target.files[0]); e.target.value = ""; }} data-testid="printdoors-csv-input" />
      </label>
    </div>
  );
}

export function PodImportButton({ onDone }) {
  const [open, setOpen] = useState(false);
  const [prov, setProv] = useState("printful");
  const [status, setStatus] = useState({});
  useEffect(() => { if (open) adminApi.get("/pod/status").then((r) => setStatus(r.data)).catch(() => {}); }, [open]);
  const done = () => { onDone(); };
  return (
    <>
      <Btn onClick={() => setOpen(true)} data-testid="products-import-button"><DownloadCloud size={14} /> Import from print store</Btn>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-3xl border-[var(--line)] bg-[#0B0B0E]" data-testid="pod-import-dialog">
          <DialogHeader><DialogTitle className="font-heading text-2xl font-black uppercase">Import from your print store</DialogTitle></DialogHeader>
          <p className="font-mono text-xs text-[var(--ink2)]">Design products in your print-on-demand store, then import them here. Images and variants come from the store; you set words, prices, sizes, colours and materials.</p>
          <div className="flex flex-wrap gap-2">
            {STORES.map(([k, n]) => (
              <button key={k} onClick={() => setProv(k)} className={`border px-4 py-2 font-mono text-[11px] uppercase tracking-widest ${prov === k ? "border-[var(--accent)] bg-accent text-[#08080A]" : "border-[var(--line)] hover:border-white"}`} data-testid={`pod-tab-${k}`}>
                {n} <span className="ml-1 opacity-70">{k === "printdoors" ? "· CSV" : status[k] ? "· connected" : "· not connected"}</span>
              </button>
            ))}
          </div>
          {prov === "printdoors" ? <PrintdoorsCsv onDone={done} /> : status[prov] === false
            ? <p className="border border-dashed border-[var(--line)] p-4 font-mono text-xs text-[var(--ink2)]" data-testid="pod-not-connected">{STORES.find((s) => s[0] === prov)[1]} isn't connected yet. Ask the AI agent or me to connect it — you'll add the API keys in a secure card.</p>
            : <RemoteList prov={prov} onDone={done} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
