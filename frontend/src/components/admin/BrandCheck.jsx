import { useCallback, useRef, useState } from "react";
import { Loader2, ShieldAlert, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { adminApi, errMsg } from "@/lib/api";
import { Btn } from "@/components/admin/kit";

export function useBrandCheck() {
  const [state, setState] = useState(null);
  const resolver = useRef(null);
  const last = useRef(null);

  const check = useCallback(async (kind, title, content, productId) => {
    setState({ loading: true, kind, title });
    last.current = null;
    let r;
    try {
      ({ data: r } = await adminApi.post("/ai/brand-check", { kind, title, content, product_id: productId || null }));
      if (["pass", "fix"].includes(r.verdict) && !r.skipped) last.current = { score: r.score, verdict: r.verdict, copy: content, at: new Date().toISOString() };
    }
    catch (e) {
      const mode = await adminApi.get("/settings").then((x) => x.data.ai.brand_check).catch(() => "block");
      r = { verdict: "error", error: errMsg(e), mode };
    }
    if (r.verdict === "error") {
      setState(null);
      toast.error(`Brand check couldn't run: ${r.error}`);
      return r.mode === "warn" ? window.confirm("Brand check couldn't run. Publish anyway?") : false;
    }
    if (r.skipped || r.verdict === "pass") {
      setState(null);
      r.skipped ? toast.message(`Brand check skipped: ${r.skipped}`) : toast.success(`Brand check passed · ${r.score}/100`);
      return true;
    }
    return new Promise((resolve) => { resolver.current = resolve; setState({ kind, title, result: r }); });
  }, []);

  const close = (ok) => { setState(null); resolver.current?.(ok); resolver.current = null; };
  const r = state?.result;

  const dialog = (
    <Dialog open={!!state} onOpenChange={(o) => !o && !state?.loading && close(false)}>
      <DialogContent className="max-h-[88vh] max-w-xl overflow-y-auto border-[var(--line)] bg-[#0B0B0E]" data-testid="brand-check-dialog">
        <DialogHeader><DialogTitle className="flex items-center gap-2 font-heading text-xl font-black uppercase">
          {state?.loading ? <Loader2 className="animate-spin text-gold" size={18} /> : <ShieldAlert className="text-accent" size={18} />}
          {state?.loading ? "Checking against your brand guide…" : "Brand check: needs fixes"}
        </DialogTitle></DialogHeader>
        {r && (
          <div className="space-y-4 font-mono text-xs">
            <p className="text-[var(--ink2)]">{state.title} · score <b className="text-accent" data-testid="brand-check-score">{r.score}/100</b></p>
            {r.issues.length > 0 && <div><p className="mb-1 uppercase tracking-widest text-accent">Issues</p><ul className="list-square space-y-1 pl-4" data-testid="brand-check-issues">{r.issues.map((x) => <li key={x}>{x}</li>)}</ul></div>}
            {r.suggestions.length > 0 && <div><p className="mb-1 uppercase tracking-widest text-volt">Suggestions</p><ul className="space-y-1 pl-4">{r.suggestions.map((x) => <li key={x}>{x}</li>)}</ul></div>}
            {r.rewrite && <div><p className="mb-1 uppercase tracking-widest text-gold">Suggested rewrite</p>
              <p className="whitespace-pre-wrap border border-[var(--line)] p-3 text-[var(--ink2)]">{r.rewrite}</p>
              <button onClick={() => { navigator.clipboard.writeText(r.rewrite); toast.success("Copied"); }} className="mt-1 underline">Copy rewrite</button></div>}
            <div className="flex justify-end gap-2 pt-2">
              <Btn variant="ghost" onClick={() => close(false)} data-testid="brand-check-fix-button">Go back and fix</Btn>
              {r.mode === "warn" ? <Btn onClick={() => close(true)} data-testid="brand-check-override-button">Publish anyway</Btn>
                : <span className="flex items-center gap-1 text-accent"><ShieldCheck size={14} /> Blocked by brand check (Settings → AI engine)</span>}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
  return [check, dialog, last];
}

export function BrandBadge({ p, onCheck }) {
  const b = p.brand_check;
  if (!b || b.score === undefined) return <button onClick={onCheck} className="border border-dashed border-[var(--line)] px-2 py-0.5 font-mono text-[10px] uppercase text-[var(--muted-ink)] hover:border-white hover:text-white" data-testid={`brand-badge-${p.id}`}>Not checked</button>;
  const stale = b.copy !== productCopy(p);
  const tone = stale ? "border-[var(--line)] text-[var(--ink2)]" : b.score >= 80 ? "border-[var(--acid)] text-[var(--acid)]" : b.score >= 60 ? "border-[var(--gold)] text-gold" : "border-[var(--accent)] text-accent";
  return (
    <button onClick={onCheck} title={stale ? "Copy changed since the last check — click to re-check" : `Checked ${new Date(b.at).toLocaleString()}`}
      className={`flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${tone}`} data-testid={`brand-badge-${p.id}`}>
      <ShieldCheck size={11} /> Brand {b.score}{stale ? " · re-check" : b.verdict === "fix" ? " · fix" : ""}
    </button>
  );
}

export const brandNeedsAttention = (p) => !p.brand_check?.at || p.brand_check.copy !== productCopy(p) || p.brand_check.verdict === "fix" || p.brand_check.score < 60;

export const productCopy = (p) => [`Name: ${p.name}`, `Description: ${p.description}`, `Materials: ${p.materials || ""}`, `Fit: ${p.fit_notes || ""}`,
  `Colours: ${(p.colors || []).map((c) => `${c.name} ${c.hex}`).join(", ")}`, `Tags: ${(Array.isArray(p.tags) ? p.tags.join(", ") : p.tags) || ""}`, `Drop label: ${p.drop_label || ""}`].join("\n");
