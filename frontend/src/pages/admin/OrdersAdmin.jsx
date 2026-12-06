import { Fragment, useCallback, useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import { adminApi, errMsg, money } from "@/lib/api";
import { Btn, PageTitle, inputCls } from "@/components/admin/kit";

const FILTERS = ["", "paid", "processing", "shipped", "delivered", "pending_payment", "cancelled"];
const STATUSES = ["paid", "processing", "fulfilled", "shipped", "delivered", "cancelled"];
const COLORS = { paid: "bg-[var(--acid)] text-[#08080A]", shipped: "bg-[var(--volt)] text-[#08080A]", delivered: "bg-white text-[#08080A]",
  pending_payment: "bg-[var(--line)]", refunded: "bg-[var(--gold)] text-[#08080A]", cancelled: "bg-accent text-[#08080A]" };

function OrderDetail({ o, onSaved }) {
  const [status, setStatus] = useState(o.status);
  const [tracking, setTracking] = useState(o.tracking_number || "");
  const [notes, setNotes] = useState(o.notes || "");
  const save = async () => {
    try { await adminApi.patch(`/orders/${o.id}`, { status: STATUSES.includes(status) ? status : undefined, tracking_number: tracking, notes }); toast.success("Order updated"); onSaved(); } catch (e) { toast.error(errMsg(e)); }
  };
  const refund = async () => {
    if (!window.confirm("Refund this order in full via Stripe?")) return;
    try { await adminApi.post(`/orders/${o.id}/refund`); toast.success("Refund requested"); onSaved(); } catch (e) { toast.error(errMsg(e)); }
  };
  const a = o.shipping_address || {};
  const resend = async (kind) => {
    try { await adminApi.post(`/orders/${o.id}/resend-email`, null, { params: { kind } }); toast.success("Email sent"); onSaved(); } catch (e) { toast.error(errMsg(e)); }
  };
  return (
    <div className="grid gap-6 bg-[#0B0B0E] p-5 lg:grid-cols-3" data-testid={`order-detail-${o.id}`}>
      <div className="space-y-1 font-mono text-xs">
        <p className="text-[10px] uppercase tracking-widest text-[var(--muted-ink)]">Items</p>
        {o.items.map((i) => <p key={`${i.product_id || i.name}-${i.size}-${i.color}`}>{i.quantity}× {i.name} {[i.size, i.color].filter(Boolean).join("/")} — {money(i.unit_cents * i.quantity, o.currency)}</p>)}
        <p className="pt-2 text-[var(--ink2)]">Shipping {money(o.shipping_cents, o.currency)}</p>
        {o.discount_code && <p className="text-gold">Code {o.discount_code} −{money(o.discount_cents, o.currency)}</p>}
        {o.tracking_url && <a href={o.tracking_url} target="_blank" rel="noreferrer" className="text-accent underline">Track package</a>}
        <p className="pt-2 text-[10px] uppercase tracking-widest text-[var(--muted-ink)]">Emails</p>
        <p data-testid={`order-email-status-${o.id}`}>Confirmation: {o.email_confirmation_sent ? <span className="text-[var(--acid)]">sent</span> : <span className="text-accent">{o.email_confirmation_error || "not sent"}</span>}
          {o.payment_status === "paid" && <button onClick={() => resend("confirmation")} className="ml-2 underline hover:text-white" data-testid={`order-resend-confirmation-${o.id}`}>resend</button>}</p>
        <p>Shipped: {o.email_shipped_sent ? <span className="text-[var(--acid)]">sent</span> : <span className="text-[var(--muted-ink)]">{o.email_shipped_error || "not yet"}</span>}</p>
        {o.printful_status && <p className={o.printful_status === "failed" ? "text-accent" : "text-volt"} data-testid={`order-printful-status-${o.id}`}>Printful: {o.printful_status}{o.printful_order_id ? ` #${o.printful_order_id}` : ""}{o.printful_error ? ` — ${o.printful_error}` : ""}</p>}
      </div>
      <div className="space-y-1 font-mono text-xs">
        <p className="text-[10px] uppercase tracking-widest text-[var(--muted-ink)]">Ship to</p>
        <p>{o.customer_name}</p><p>{o.customer_email}</p>
        <p className="text-[var(--ink2)]">{[a.line1, a.line2, a.city, a.state, a.postal_code, a.country].filter(Boolean).join(", ") || "—"}</p>
      </div>
      <div className="space-y-2">
        <select className={inputCls} value={status} onChange={(e) => setStatus(e.target.value)} data-testid={`order-status-select-${o.id}`}>
          {[...new Set([o.status, ...STATUSES])].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <input className={inputCls} placeholder="Tracking number" value={tracking} onChange={(e) => setTracking(e.target.value)} data-testid={`order-tracking-input-${o.id}`} />
        <input className={inputCls} placeholder="Internal notes" value={notes} onChange={(e) => setNotes(e.target.value)} data-testid={`order-notes-input-${o.id}`} />
        <div className="flex gap-2">
          <Btn onClick={save} data-testid={`order-save-button-${o.id}`}>Save</Btn>
          {o.payment_status === "paid" && <Btn variant="ghost" onClick={refund} data-testid={`order-refund-button-${o.id}`}>Refund</Btn>}
          {o.payment_status === "paid" && !["submitted", "shipped"].includes(o.printful_status) && (
            <Btn variant="ghost" onClick={async () => { try { const { data } = await adminApi.post(`/printful/send/${o.id}`); data.printful_status === "failed" ? toast.error(data.printful_error) : toast.success("Sent to Printful"); onSaved(); } catch (e) { toast.error(errMsg(e)); } }} data-testid={`order-printful-send-${o.id}`}>Send to Printful</Btn>
          )}
        </div>
      </div>
    </div>
  );
}

export default function OrdersAdmin() {
  const [orders, setOrders] = useState(null);
  const [filter, setFilter] = useState("");
  const [open, setOpen] = useState(null);
  const load = useCallback(() => adminApi.get("/orders", { params: filter ? { status: filter } : {} }).then((r) => setOrders(r.data)), [filter]);
  useEffect(() => { load(); }, [load]);

  return (
    <div data-testid="admin-orders-page">
      <PageTitle eyebrow="// Order terminal" title="Orders">
        {FILTERS.map((f) => (
          <button key={f || "all"} onClick={() => setFilter(f)} data-testid={`orders-filter-${f || "all"}`}
            className={`border px-3 py-2 font-mono text-[10px] uppercase tracking-widest ${filter === f ? "border-[var(--accent)] bg-accent text-[#08080A]" : "border-[var(--line)] hover:border-white"}`}>{(f || "all").replace("_", " ")}</button>
        ))}
      </PageTitle>
      <div className="overflow-x-auto border border-[var(--line)]">
        <table className="w-full font-mono text-xs">
          <thead className="bg-[#0F0F13] text-[10px] uppercase tracking-widest text-[var(--muted-ink)]">
            <tr>{["Order", "Date", "Customer", "Items", "Total", "Status", ""].map((h) => <th key={h} className="px-4 py-3 text-left">{h}</th>)}</tr>
          </thead>
          <tbody>
            {orders?.map((o) => (
              <Fragment key={o.id}>
                <tr className="cursor-pointer border-t border-[var(--line)] hover:bg-[var(--card)]" onClick={() => setOpen(open === o.id ? null : o.id)} data-testid={`order-row-${o.id}`}>
                  <td className="px-4 py-3 text-white">{o.number}</td>
                  <td className="px-4 py-3 text-[var(--ink2)]">{new Date(o.created_at).toLocaleString()}</td>
                  <td className="px-4 py-3">{o.customer_email || "—"}</td>
                  <td className="px-4 py-3">{o.items.reduce((a, i) => a + i.quantity, 0)}</td>
                  <td className="px-4 py-3">{money(o.total_cents, o.currency)}</td>
                  <td className="px-4 py-3"><span className={`px-2 py-0.5 text-[10px] font-bold uppercase ${COLORS[o.status] || "bg-[var(--line)]"}`}>{o.status.replace("_", " ")}</span></td>
                  <td className="px-4 py-3"><ChevronDown size={14} className={`transition-transform ${open === o.id ? "rotate-180" : ""}`} /></td>
                </tr>
                {open === o.id && <tr><td colSpan={7}><OrderDetail o={o} onSaved={load} /></td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
        {orders?.length === 0 && <p className="p-10 text-center font-mono text-sm text-[var(--muted-ink)]" data-testid="orders-empty">No orders yet. They'll land here the moment someone checks out.</p>}
      </div>
    </div>
  );
}
