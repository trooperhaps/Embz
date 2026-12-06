import { useState } from "react";
import { Loader2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { adminApi, errMsg } from "@/lib/api";
import { pollJob } from "@/lib/jobs";
import { Btn } from "@/components/admin/kit";

function FixRow({ it, on, toggle }) {
  if (it.error) return <p className="border border-[var(--line)] p-3 font-mono text-xs text-accent">{it.name}: {it.error}</p>;
  return (
    <label className={`block cursor-pointer border p-3 font-mono text-xs ${on ? "border-[var(--acid)]" : "border-[var(--line)]"}`} data-testid={`brand-fix-item-${it.product_id}`}>
      <div className="flex items-center gap-3">
        <input type="checkbox" checked={on} onChange={toggle} className="accent-[var(--acid)]" data-testid={`brand-fix-check-${it.product_id}`} />
        <p className="flex-1 font-heading text-sm font-black uppercase">{it.new.name}</p>
        <span className="text-accent">{it.old_score}</span>→<span className={it.new_score >= 60 ? "text-[var(--acid)]" : "text-gold"} data-testid={`brand-fix-score-${it.product_id}`}>{it.new_score}</span>
      </div>
      {it.why && <p className="mt-1 text-[var(--ink2)]">{it.why}</p>}
      <details className="mt-2"><summary className="cursor-pointer text-[var(--muted-ink)]">Before / after</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <p className="whitespace-pre-wrap border border-[var(--line)] p-2 text-[var(--muted-ink)]">{it.old.name}{"\n\n"}{it.old.description}</p>
          <p className="whitespace-pre-wrap border border-[var(--acid)]/40 p-2">{it.new.name}{"\n\n"}{it.new.description}</p>
        </div>
      </details>
    </label>
  );
}

export function BrandFixButton({ count, onDone }) {
  const [busy, setBusy] = useState("");
  const [res, setRes] = useState(null);
  const [sel, setSel] = useState([]);

  const run = async () => {
    setBusy("Starting…");
    try {
      const { data } = await adminApi.post("/ai/brand-fix");
      const r = await pollJob(data.job_id, setBusy);
      setRes({ ...r, job: data.job_id });
      setSel(r.items.filter((i) => !i.error && i.new_score > i.old_score).map((i) => i.product_id));
    } catch (e) { toast.error(errMsg(e)); }
    setBusy("");
  };
  const apply = async () => {
    setBusy("Applying…");
    try {
      const { data } = await adminApi.post("/ai/brand-fix/apply", { job_id: res.job, product_ids: sel });
      toast.success(`${data.applied} product${data.applied === 1 ? "" : "s"} rewritten in your brand voice`);
      setRes(null); onDone();
    } catch (e) { toast.error(errMsg(e)); }
    setBusy("");
  };

  return (
    <>
      <Btn variant="ghost" onClick={run} disabled={!!busy || !count} title={count ? "" : "No red-scored products"} data-testid="brand-fix-button">
        {busy && !res ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />} {busy && !res ? busy : `Fix red scores (${count})`}
      </Btn>
      <Dialog open={!!res} onOpenChange={(o) => !o && !busy && setRes(null)}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto border-[var(--line)] bg-[#0B0B0E]" data-testid="brand-fix-dialog">
          <DialogHeader><DialogTitle className="font-heading text-2xl font-black uppercase">Brand fix — {res?.items.length} rewrites</DialogTitle></DialogHeader>
          <p className="font-mono text-xs text-[var(--ink2)]">Each rewrite was re-checked against your brand guide. Facts like fabric, sizes and price are untouched.</p>
          <div className="space-y-2">{res?.items.map((it) => <FixRow key={it.product_id} it={it} on={sel.includes(it.product_id)} toggle={() => setSel((s) => (s.includes(it.product_id) ? s.filter((x) => x !== it.product_id) : [...s, it.product_id]))} />)}</div>
          <div className="flex justify-end gap-2">
            <Btn variant="ghost" onClick={() => setRes(null)} data-testid="brand-fix-cancel">Cancel</Btn>
            <Btn onClick={apply} disabled={!!busy || !sel.length} data-testid="brand-fix-apply">{busy && <Loader2 size={14} className="animate-spin" />} Apply {sel.length}</Btn>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
