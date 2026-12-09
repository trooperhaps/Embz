import { useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Switch } from "@/components/ui/switch";
import { adminApi, errMsg } from "@/lib/api";
import { Btn, Field, Panel, inputCls } from "@/components/admin/kit";

export function MailchimpPanel({ cfg, set }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { adminApi.get("/mailchimp/status").then((r) => setSt(r.data)).catch(() => setSt({ connected: false })); }, []);
  const sync = async () => {
    setBusy(true);
    try { const { data } = await adminApi.post("/mailchimp/sync", null, { params: { list_id: cfg.list_id } }); toast.success(`Synced ${data.attempted - data.failed} of ${data.attempted} sign-ups`); }
    catch (e) { toast.error(errMsg(e)); }
    setBusy(false);
  };
  return (
    <Panel title="Mailchimp (optional, legacy) — EMBZ Mail is built in" className="lg:col-span-2" testid="integrations-mailchimp">
      {!st ? <Loader2 className="animate-spin" size={14} /> : !st.connected ? (
        <p className="font-mono text-xs text-accent" data-testid="mailchimp-status">● Not connected — not required. EMBZ Mail handles subscribers and campaigns in Marketing.{st.error ? ` — ${st.error}` : ""}</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-4">
          <p className="font-mono text-xs text-[var(--acid)] md:col-span-4" data-testid="mailchimp-status">● Connected (legacy sync only) — EMBZ Mail is the primary list; new sign-ups confirm through EMBZ Mail</p>
          <Field label="Audience">
            <select className={inputCls} value={cfg.list_id} onChange={(e) => set("mailchimp", "list_id", e.target.value)} data-testid="mailchimp-audience-select">
              <option value="">Choose…</option>
              {st.audiences.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.members})</option>)}
            </select>
          </Field>
          <Field label="Tag new sign-ups"><input className={inputCls} value={cfg.tag} onChange={(e) => set("mailchimp", "tag", e.target.value)} data-testid="mailchimp-tag-input" /></Field>
          <label className="flex items-center justify-between gap-3 border border-[var(--line)] p-3 font-mono text-[11px] uppercase">
            <span>Double opt-in<span className="block normal-case text-[10px] text-[var(--muted-ink)]">Mailchimp emails them to confirm first</span></span>
            <Switch checked={cfg.double_opt_in} onCheckedChange={(v) => set("mailchimp", "double_opt_in", v)} data-testid="mailchimp-double-optin" />
          </label>
          <label className="flex items-center justify-between gap-3 border border-[var(--line)] p-3 font-mono text-[11px] uppercase">
            <span>Auto-sync on</span>
            <Switch checked={cfg.enabled} onCheckedChange={(v) => set("mailchimp", "enabled", v)} data-testid="mailchimp-enabled" />
          </label>
          <div className="md:col-span-4"><Btn variant="ghost" onClick={sync} disabled={busy || !cfg.list_id} data-testid="mailchimp-sync-button">{busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} Sync existing sign-ups now</Btn></div>
        </div>
      )}
    </Panel>
  );
}
