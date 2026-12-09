import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { motion } from "framer-motion";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Loader2, Sparkles, Plus } from "lucide-react";
import { adminApi, money, streamAI } from "@/lib/api";
import { useStore } from "@/context/StoreContext";
import { Btn, Markdown, PageTitle, Panel } from "@/components/admin/kit";

function Kpi({ label, value, sub, i }) {
  return (
    <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.06 }}
      className="group border border-[var(--line)] bg-[#0F0F13] p-5 transition-colors hover:border-[var(--accent)]" data-testid={`kpi-${label.toLowerCase().replace(/\s/g, "-")}`}>
      <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--muted-ink)]">{label}</p>
      <p className="mt-2 font-display text-4xl">{value}</p>
      {sub && <p className="font-mono text-[10px] uppercase text-[var(--ink2)]">{sub}</p>}
    </motion.div>
  );
}

export default function Overview() {
  const { settings } = useStore();
  const cur = settings?.commerce?.currency;
  const [a, setA] = useState(null);
  const [brief, setBrief] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { adminApi.get("/analytics").then((r) => setA(r.data)); }, []);

  const runBrief = () => {
    setBusy(true); setBrief("");
    streamAI({ mode: "analytics", message: "Give me the brief executive summary of my store right now and the top 3 actions to grow sales this week.",
      onDelta: (d) => setBrief((b) => b + d), onDone: () => setBusy(false), onError: (e) => { setBrief(`**Error:** ${e}`); setBusy(false); } });
  };
  if (!a) return <div className="h-64 animate-pulse bg-[var(--card)]" />;
  const maxF = Math.max(1, ...a.funnel.map((f) => f.value));

  return (
    <div data-testid="admin-overview-page">
      <PageTitle eyebrow="// Telemetry · last 14 days" title="Overview">
        <Link to="/admin/products"><Btn variant="ghost" data-testid="overview-add-product-button"><Plus size={14} /> Product</Btn></Link>
        <Btn onClick={runBrief} disabled={busy} data-testid="overview-ai-brief-button">{busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} AI brief</Btn>
      </PageTitle>
      {a.products === 0 && (
        <div className="mb-6 border border-[var(--accent)] bg-[var(--accent)]/10 p-5 font-mono text-sm" data-testid="overview-onboarding">
          <b className="text-accent">Start here:</b> your store has no products yet. Add one in <Link className="underline" to="/admin/products">Products</Link>, or ask the <Link className="underline" to="/admin/ai">AI Agent</Link> to design your first drop. Check Integrations for verified payment status before taking orders.
        </div>
      )}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <Kpi i={0} label="Revenue" value={money(a.revenue_cents, cur)} sub="All time, paid" />
        <Kpi i={1} label="Orders" value={a.orders} sub={`AOV ${money(a.aov_cents, cur)}`} />
        <Kpi i={2} label="Visitors" value={a.visitors} sub="Unique, 14d" />
        <Kpi i={3} label="Conversion" value={`${a.conversion}%`} sub="Paid / visitors" />
        <Kpi i={4} label="Products" value={a.products} sub={`${a.active_products} live`} />
        <Kpi i={5} label="Subscribers" value={a.subscribers} sub="Drop alerts" />
      </div>
      {brief && <Panel title="AI executive brief" className="mt-6" testid="overview-ai-brief-output"><Markdown text={brief} /></Panel>}
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Panel title="Revenue" className="lg:col-span-2" testid="overview-revenue-chart">
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={a.series}>
                <defs><linearGradient id="rv" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity={0.5} /><stop offset="100%" stopColor="var(--accent)" stopOpacity={0} /></linearGradient></defs>
                <CartesianGrid stroke="#262630" strokeDasharray="3 3" />
                <XAxis dataKey="day" stroke="#71717A" fontSize={10} />
                <YAxis stroke="#71717A" fontSize={10} />
                <Tooltip contentStyle={{ background: "#111114", border: "1px solid #262630", fontFamily: "JetBrains Mono", fontSize: 12 }} />
                <Area type="monotone" dataKey="revenue" stroke="var(--accent)" strokeWidth={2} fill="url(#rv)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </Panel>
        <Panel title="Funnel" testid="overview-funnel">
          <div className="space-y-4">
            {a.funnel.map((f, i) => (
              <div key={f.stage}>
                <div className="mb-1 flex justify-between font-mono text-[11px] uppercase"><span className="text-[var(--ink2)]">{f.stage}</span><span>{f.value}</span></div>
                <div className="h-2 bg-[var(--line)]"><motion.div initial={{ width: 0 }} animate={{ width: `${(f.value / maxF) * 100}%` }} transition={{ delay: i * 0.1, duration: 0.8 }} className="h-full bg-accent" /></div>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Top products">
          {a.top_products.length ? a.top_products.map((t) => (
            <div key={t.name} className="flex justify-between border-b border-dashed border-[var(--line)] py-2 font-mono text-xs"><span>{t.name}</span><span>{t.units}u · {money(t.revenue, cur)}</span></div>
          )) : <p className="font-mono text-xs text-[var(--muted-ink)]">No sales yet.</p>}
        </Panel>
        <Panel title="Low stock" className="lg:col-span-2">
          {a.low_stock.length ? a.low_stock.map((t) => (
            <div key={t.id} className="flex justify-between border-b border-dashed border-[var(--line)] py-2 font-mono text-xs"><span>{t.name}</span><span className="text-gold">{t.stock} left</span></div>
          )) : <p className="font-mono text-xs text-[var(--muted-ink)]">Nothing running low.</p>}
        </Panel>
      </div>
    </div>
  );
}
