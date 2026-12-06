import { useEffect, useState } from "react";
import { Loader2, Webhook } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { adminApi, errMsg } from "@/lib/api";
import { Btn } from "@/components/admin/kit";

export function PrintfulCard({ cfg, onChange }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { adminApi.get("/printful/status").then((r) => setSt(r.data)).catch(() => setSt({ connected: false })); }, []);
  const hook = async () => {
    setBusy(true);
    try { await adminApi.post("/printful/webhook"); toast.success("Tracking updates switched on"); } catch (e) { toast.error(errMsg(e)); }
    setBusy(false);
  };
  return (
    <div className={`border p-4 transition-colors ${cfg?.enabled ? "border-[var(--accent)]" : "border-[var(--line)]"}`} data-testid="pod-card-printful">
      <div className="mb-3 flex items-center justify-between">
        <p className="font-heading font-black uppercase">Printful · live</p>
        <Switch checked={!!cfg?.enabled} onCheckedChange={(v) => onChange("enabled", v)} data-testid="pod-toggle-printful" />
      </div>
      {!st ? <Loader2 size={14} className="animate-spin" /> : st.connected ? (
        <p className="font-mono text-xs text-[var(--acid)]" data-testid="printful-status">● Connected{st.stores?.[0] ? ` — ${st.stores[0].name}` : ""}</p>
      ) : (
        <p className="font-mono text-xs text-accent" data-testid="printful-status">● Not connected{st.error ? ` — ${st.error}` : " — add your Printful token"}</p>
      )}
      <label className="mt-3 flex items-center justify-between gap-3 font-mono text-[11px] uppercase">
        <span>Auto-confirm orders <span className="block normal-case text-[10px] text-[var(--muted-ink)]">On: paid orders go straight to print (Printful bills you). Off: they wait as drafts in Printful.</span></span>
        <Switch checked={cfg?.auto_confirm !== false} onCheckedChange={(v) => onChange("auto_confirm", v)} data-testid="printful-auto-confirm" />
      </label>
      {st?.connected && <Btn variant="ghost" className="mt-3 w-full" onClick={hook} disabled={busy} data-testid="printful-webhook-button">{busy ? <Loader2 size={12} className="animate-spin" /> : <Webhook size={12} />} Switch on tracking updates</Btn>}
      <p className="mt-3 font-mono text-[10px] text-[var(--muted-ink)]">Link each product's sizes to Printful variants in the product editor.</p>
    </div>
  );
}
