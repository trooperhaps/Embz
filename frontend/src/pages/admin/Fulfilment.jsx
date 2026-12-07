import { useCallback, useEffect, useState } from "react";
import { Check, Download, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { adminApi, errMsg } from "@/lib/api";
import { absoluteMediaUrl } from "@/lib/apiUrls";
import { csvCell } from "@/lib/csv";
import { Btn, PageTitle } from "@/components/admin/kit";

const SUP = {
  printdoors: { label: "Printdoors", url: "https://www.printdoors.com" },
  yoycol: { label: "Yoycol", url: "https://www.yoycol.com" },
  merchize: { label: "Merchize", url: "https://seller.merchize.com" },
  printful: { label: "Printful", url: "https://www.printful.com/dashboard" },
  manual: { label: "Other", url: "" },
};
const COLS = ["order_number", "first_name", "last_name", "email", "address1", "address2", "city", "state", "zip", "country", "sku", "quantity", "product", "size", "color", "design_url"];

function toCsv(rows) {
  const lines = [COLS.join(",")];
  rows.forEach((o) => {
    const a = o.shipping_address || {};
    const [first, ...rest] = (o.customer_name || "").split(" ");
    o.items.forEach((i) => lines.push([o.number, first, rest.join(" "), o.customer_email, a.line1, a.line2, a.city, a.state, a.postal_code, a.country,
      i.supplier_sku, i.quantity, i.name, i.size, i.color, absoluteMediaUrl(i.image)].map(csvCell).join(",")));
  });
  return lines.join("\n");
}

const API_SUP = ["yoycol", "merchize"];

export default function Fulfilment() {
  const [sup, setSup] = useState("merchize");
  const [rows, setRows] = useState(null);
  const [sel, setSel] = useState([]);
  const [error, setError] = useState("");
  const load = useCallback((signal) => {
    setSel([]); setRows(null); setError("");
    adminApi.get("/fulfilment", { params: { supplier: sup }, signal })
      .then((r) => setRows(r.data))
      .catch((e) => { if (!signal?.aborted) setError(errMsg(e)); });
  }, [sup]);
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const pending = (rows || []).filter((r) => r.state !== "sent");
  const sendNow = async (id) => {
    try { await adminApi.post(`/pod/send/${sup}/${id}`); toast.success("Sent to the print store"); } catch (e) { toast.error(errMsg(e)); }
    load();
  };
  const download = () => {
    const pick = (rows || []).filter((r) => (sel.length ? sel.includes(r.id) : r.state !== "sent"));
    if (!pick.length) return toast.error("Nothing to export");
    const missing = pick.flatMap((o) => o.items).filter((i) => !i.supplier_sku).length;
    if (missing) toast.warning(`${missing} line(s) have no ${SUP[sup].label} SKU — set them in the product editor`);
    const blob = new Blob([toCsv(pick)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `${sup}-orders-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  const mark = async (state) => {
    const ids = sel.length ? sel : pending.map((r) => r.id);
    if (!ids.length) return;
    try { await adminApi.post("/fulfilment/mark", { supplier: sup, order_ids: ids, state }); toast.success(`Marked ${ids.length} order(s) as ${state}`); load(); } catch (e) { toast.error(errMsg(e)); }
  };

  return (
    <div data-testid="admin-fulfilment-page">
      <PageTitle eyebrow="// Print-on-demand queue" title="Fulfilment">
        {Object.entries(SUP).map(([k, v]) => (
          <button key={k} onClick={() => setSup(k)} data-testid={`fulfilment-tab-${k}`}
            className={`border px-3 py-2 font-mono text-[10px] uppercase tracking-widest ${sup === k ? "border-[var(--accent)] bg-accent text-[#08080A]" : "border-[var(--line)] hover:border-white"}`}>{v.label}</button>
        ))}
      </PageTitle>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Btn onClick={download} data-testid="fulfilment-export-button"><Download size={14} /> Export CSV {sel.length ? `(${sel.length})` : `(${pending.length} pending)`}</Btn>
        <Btn variant="ghost" onClick={() => mark("sent")} data-testid="fulfilment-mark-sent-button"><Check size={14} /> Mark sent</Btn>
        {sel.length > 0 && <Btn variant="ghost" onClick={() => mark("pending")} data-testid="fulfilment-mark-pending-button">Back to pending</Btn>}
        {SUP[sup].url && <a href={SUP[sup].url} target="_blank" rel="noreferrer" className="ml-auto flex items-center gap-1 font-mono text-[11px] uppercase text-[var(--ink2)] hover:text-white" data-testid="fulfilment-supplier-link">Open {SUP[sup].label} <ExternalLink size={12} /></a>}
      </div>
      <p className="mb-4 font-mono text-[11px] text-[var(--muted-ink)]">
        {sup === "printful" ? "Printful orders are sent automatically once paid — this list is for checking them." : API_SUP.includes(sup) ? `${SUP[sup].label} orders are sent automatically by API once paid (when connected). Use Send now to retry a failed one; you still pay for production in your ${SUP[sup].label} dashboard.` : `Paid orders with ${SUP[sup].label} products land here. Export the CSV and upload it with ${SUP[sup].label}'s bulk / CSV order import, then mark them sent.`}
      </p>
      <div className="space-y-2">
        {error && <p role="alert" className="font-mono text-sm text-accent">{error}</p>}
        {rows?.map((o) => (
          <label key={o.id} className={`flex cursor-pointer flex-wrap items-start gap-3 border p-4 font-mono text-xs ${sel.includes(o.id) ? "border-[var(--accent)]" : "border-[var(--line)]"}`} data-testid={`fulfilment-row-${o.id}`}>
            <input type="checkbox" checked={sel.includes(o.id)} onChange={(e) => setSel(e.target.checked ? [...sel, o.id] : sel.filter((x) => x !== o.id))} className="mt-1 accent-[var(--accent)]" />
            <div className="min-w-0 flex-1 break-words">
              <p className="text-white">{o.number} · {o.customer_name} · {(o.shipping_address || {}).country}</p>
              {o.items.map((i) => <p key={`${i.product_id || i.name}-${i.size}-${i.color}`} className={i.supplier_sku ? "text-[var(--ink2)]" : "text-accent"}>{i.quantity}× {i.name} {[i.size, i.color].filter(Boolean).join("/")} — SKU {i.supplier_sku || "missing"}</p>)}
              {o.error && <p className="text-accent" data-testid={`fulfilment-error-${o.id}`}>{o.error}</p>}
              {o.ref && <p className="text-[var(--muted-ink)]">{SUP[sup].label} ref {o.ref}</p>}
            </div>
            {API_SUP.includes(sup) && o.state !== "submitted" && (
              <button onClick={(e) => { e.preventDefault(); sendNow(o.id); }} className="border border-[var(--line)] px-3 py-1 text-[10px] uppercase hover:border-white" data-testid={`fulfilment-send-${o.id}`}>Send now</button>
            )}
            <span className={`px-2 py-0.5 text-[10px] font-bold uppercase ${o.state === "sent" ? "bg-[var(--acid)] text-[#08080A]" : "bg-[var(--line)]"}`}>{o.state}</span>
          </label>
        ))}
        {rows?.length === 0 && <p className="border border-dashed border-[var(--line)] p-10 text-center font-mono text-sm text-[var(--muted-ink)]" data-testid="fulfilment-empty">No paid {SUP[sup].label} orders yet.</p>}
      </div>
    </div>
  );
}
