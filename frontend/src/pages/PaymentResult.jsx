import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { Check, Loader2, X } from "lucide-react";
import { api, money } from "@/lib/api";
import { useStore } from "@/context/StoreContext";

function Frame({ children, testid }) {
  return (
    <div className="grid-lines flex min-h-screen items-center justify-center p-6" data-testid={testid}>
      <motion.div initial={{ opacity: 0, y: 30 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-lg border border-[var(--line)] bg-[#0B0B0E] p-8 sm:p-10">
        {children}
        <Link to="/" className="mt-8 block bg-white py-4 text-center font-heading text-sm font-black uppercase tracking-widest text-[#08080A] transition-colors hover:bg-accent" data-testid="back-to-store-button">Back to the store</Link>
      </motion.div>
    </div>
  );
}

export function PaymentSuccess() {
  const [params] = useSearchParams();
  const { clearCart } = useStore();
  const [state, setState] = useState("checking");
  const [order, setOrder] = useState(null);
  const id = params.get("session_id");
  useEffect(() => {
    const controller = new AbortController();
    let tries = 0, timer;
    setState("checking");
    setOrder(null);
    const schedule = () => {
      if (++tries < 10) timer = setTimeout(poll, 2000);
      else setState("pending");
    };
    const poll = async () => {
      let data;
      try {
        ({ data } = await api.get(`/payments/status/${encodeURIComponent(id)}`, {
          signal: controller.signal,
          timeout: 7000,
        }));
      } catch (e) {
        if (controller.signal.aborted) return;
        if (e.response?.status === 404) setState("failed");
        else schedule();
        return;
      }
      if (controller.signal.aborted) return;
      setOrder(data);
      if (data.payment_status === "paid") { clearCart(); setState("paid"); return; }
      if (["failed", "expired"].includes(data.payment_status)) { setState(data.payment_status); return; }
      schedule();
    };
    if (id) poll();
    else setState("failed");
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, clearCart]);

  return (
    <Frame testid="payment-success-page">
      {state === "checking" && <div className="flex items-center gap-3 font-mono text-sm" data-testid="payment-checking"><Loader2 className="animate-spin" size={16} /> Confirming your payment…</div>}
      {state === "paid" && (
        <div data-testid="payment-paid">
          <div className="mb-6 flex h-14 w-14 items-center justify-center bg-[var(--acid)] text-[#08080A]"><Check /></div>
          <p className="font-mono text-[11px] uppercase tracking-[0.3em] text-accent">Order {order?.number}</p>
          <h1 className="font-display text-5xl uppercase leading-none">It's yours.</h1>
          <div className="mt-6 space-y-2 border-t border-dashed border-[var(--line)] pt-4 font-mono text-sm">
            {order?.items.map((i) => (
              <div key={`${i.name}-${i.size}-${i.color}`} className="flex justify-between"><span>{i.quantity}× {i.name} <span className="text-[var(--muted-ink)]">{[i.size, i.color].filter(Boolean).join("/")}</span></span><span>{money(i.unit_cents * i.quantity, order.currency)}</span></div>
            ))}
            <div className="flex justify-between border-t border-[var(--line)] pt-2 text-white"><span>Total paid</span><span data-testid="payment-total">{money(order?.total_cents, order?.currency)}</span></div>
          </div>
          <p className="mt-4 font-mono text-xs text-[var(--ink2)]">A confirmation is on its way to your inbox.</p>
          {order?.track_token && <Link to={`/track/${order.track_token}`} className="mt-3 block border border-[var(--line)] py-3 text-center font-mono text-xs uppercase tracking-widest hover:border-white" data-testid="payment-track-link">Track this order</Link>}
        </div>
      )}
      {state === "pending" && <p className="font-mono text-sm" data-testid="payment-pending">Your payment is still processing. Refresh this page in a moment.</p>}
      {["failed", "expired"].includes(state) && <p className="font-mono text-sm text-accent" data-testid="payment-failed">We couldn't confirm this payment. If you see a charge or receipt, contact support before retrying.</p>}
    </Frame>
  );
}

export function PaymentCancel() {
  return (
    <Frame testid="payment-cancel-page">
      <div className="mb-6 flex h-14 w-14 items-center justify-center border border-[var(--line)]"><X /></div>
      <h1 className="font-display text-5xl uppercase leading-none">Checkout cancelled</h1>
      <p className="mt-4 font-mono text-sm text-[var(--ink2)]">Nothing was charged. Your bag is still saved.</p>
    </Frame>
  );
}
