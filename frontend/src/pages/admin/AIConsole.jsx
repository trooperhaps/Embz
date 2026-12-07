import { ArtworkPreview } from "@/components/admin/ArtworkPreview";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { motion } from "framer-motion";
import { Bot, Check, FileText, Loader2, Plus, User } from "lucide-react";
import { toast } from "sonner";
import { adminApi, errMsg, money, parseActions, streamAI, stripActions } from "@/lib/api";
import { Markdown, PageTitle } from "@/components/admin/kit";
import { AuthImage, ChatComposer, fmtSize, openFile } from "@/components/admin/ChatComposer";
import { BrandVault } from "@/components/admin/BrandVault";

const QUICK = [
  "Rewrite my product descriptions in the brand voice",
  "Build me a full sales funnel for my next drop",
  "Write a 30-day Instagram + TikTok content calendar",
  "Analyse my store and tell me what to fix first",
  "Walk me through connecting Printful to sell print-on-demand",
  "Draft a press release for local media about my brand launch",
  "Plan a mobile app for my store — features and tech stack",
  "Write my shipping, returns and privacy policies",
];
const MODES = [["agent", "Full agent"], ["marketing", "Marketing"], ["analytics", "Analytics"], ["dev", "Dev agency"]];

function ActionCard({ a, i }) {
  const [state, setState] = useState("idle");
  const apply = async () => {
    setState("busy");
    try { await adminApi.post("/ai/apply", { action: a, approved: true }); setState("done"); toast.success("Product updated"); }
    catch (e) { toast.error(errMsg(e)); setState("idle"); }
  };
  const p = a.product || a.changes || {};
  const fields = Object.entries(p);
  return (
    <div className="mt-3 border border-[var(--volt)]/50 bg-[var(--volt)]/5 p-4" data-testid={`ai-action-card-${i}`}>
      <p className="font-mono text-[10px] uppercase tracking-widest text-volt">{a.type === "create_product" ? "Proposed product" : `Edit ${a.id}`}</p>
      <p className="mt-2 text-xs text-[var(--ink2)]">Published items may move to draft if Brand Check is set to Block.</p>
      <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
        <dl className="min-w-0 flex-1 space-y-2 break-words font-mono text-xs">
          {fields.map(([field, value]) => (
            <div key={field}>
              <dt className="uppercase text-[var(--muted-ink)]">{field.replace(/_/g, " ")}</dt>
              <dd className="whitespace-pre-wrap">{field === "price_cents" && Number.isSafeInteger(value)
                ? `${money(value)} (${value} cents)`
                : typeof value === "string" ? value : JSON.stringify(value)}</dd>
            </div>
          ))}
        </dl>
        <button onClick={apply} disabled={state !== "idle" || fields.length === 0} data-testid={`ai-action-apply-${i}`}
          className="flex items-center gap-2 bg-[var(--volt)] px-3 py-2 font-mono text-[10px] font-bold uppercase text-[#08080A] disabled:opacity-60">
          {state === "busy" ? <Loader2 size={12} className="animate-spin" /> : state === "done" ? <Check size={12} /> : null}{state === "done" ? "Applied" : "Approve & apply"}
        </button>
      </div>
    </div>
  );
}

export default function AIConsole() {
  const [params] = useSearchParams();
  const [sessions, setSessions] = useState([]);
  const [sid, setSid] = useState(null);
  const [msgs, setMsgs] = useState([]);
  const [mode, setMode] = useState("agent");
  const [busy, setBusy] = useState(false);
  const [cfg, setCfg] = useState(null);
  const [freeMode, setFreeMode] = useState(null);
  const end = useRef(null);
  const loadSessions = () => adminApi.get("/ai/sessions").then((r) => setSessions(r.data));
  useEffect(() => {
    adminApi.get("/ai/free-mode").then(({ data }) => {
      setFreeMode(data);
      if (!data.enabled) {
        loadSessions();
        adminApi.get("/settings").then((r) => setCfg(r.data.ai)).catch(() => {});
      }
    }).catch(() => toast.error("Could not check AI availability. Reload to retry."));
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ behavior: "smooth" }); }, [msgs]);

  const open = async (id) => { setSid(id); const { data } = await adminApi.get(`/ai/sessions/${id}`); setMsgs(data); };
  const send = (text, files = []) => {
    const m = (text || "").trim();
    if (!freeMode || (freeMode.enabled && files.length) || (!m && !files.length) || busy) return Promise.resolve(false);
    setBusy(true);
    const cid = Date.now().toString(36);
    setMsgs((p) => [...p, { cid: `u${cid}`, role: "user", content: m, text: m, attachments: files }, { cid: `a${cid}`, role: "assistant", content: "" }]);
    return new Promise((resolve) => streamAI({ message: m, mode, sessionId: sid, attachments: files.map((f) => f.id),
      onDelta: (d) => setMsgs((p) => { const c = [...p]; c[c.length - 1] = { ...c[c.length - 1], content: c[c.length - 1].content + d }; return c; }),
      onApplied: (ap) => toast.success(`AI applied ${ap.length} action(s) automatically`),
      onDone: (id) => { setSid(id); setBusy(false); if (!freeMode.enabled) loadSessions(); resolve(true); },
      onError: (e) => {
        setMsgs((p) => { const c = [...p]; c[c.length - 1] = { ...c[c.length - 1], content: `**Error:** ${e} — your message was put back in the box, try again.` }; return c; });
        setBusy(false); toast.error(e); resolve(false);
      } }));
  };

  return (
    <div data-testid="admin-ai-page">
      <PageTitle eyebrow={`// ${freeMode?.enabled ? "Groq · GPT-OSS 120B · read-only" : cfg ? `${cfg.provider} · ${cfg.model} · ${cfg.autonomy}` : "AI core"}`} title="AI Agent">
        {freeMode && !freeMode.enabled && <BrandVault />}
        {freeMode && !freeMode.enabled && MODES.map(([k, l]) => (
          <button key={k} onClick={() => setMode(k)} data-testid={`ai-mode-${k}`}
            className={`border px-3 py-2 font-mono text-[10px] uppercase tracking-widest ${mode === k ? "border-[var(--accent)] bg-accent text-[#08080A]" : "border-[var(--line)] hover:border-white"}`}>{l}</button>
        ))}
      </PageTitle>
      <ArtworkPreview />
      <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
        <div className="hidden max-h-[70vh] space-y-1 overflow-y-auto border border-[var(--line)] bg-[#0F0F13] p-2 lg:block">
          <button onClick={() => { setSid(null); setMsgs([]); }} className="flex w-full items-center gap-2 bg-[var(--card)] px-3 py-2 font-mono text-[10px] uppercase hover:text-accent" data-testid="ai-new-session-button"><Plus size={12} /> New session</button>
          {sessions.map((s) => (
            <button key={s.id} onClick={() => open(s.id)} className={`block w-full truncate px-3 py-2 text-left font-mono text-[11px] ${sid === s.id ? "text-accent" : "text-[var(--ink2)] hover:text-white"}`} data-testid={`ai-session-${s.id}`}>{s.title}</button>
          ))}
        </div>
        <div className="flex h-[72vh] flex-col border border-[var(--line)] bg-[#0B0B0E]">
          <div className="flex-1 space-y-5 overflow-y-auto p-5" data-testid="ai-messages">
            {!msgs.length && (
              <div className="flex h-full flex-col justify-center">
                <motion.div initial={{ scale: 0.8, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="mb-6 flex h-14 w-14 items-center justify-center bg-accent text-[#08080A]"><Bot /></motion.div>
                <h2 className="font-display text-4xl uppercase">Your store operator is online.</h2>
                <p className="mb-6 mt-2 max-w-xl font-mono text-sm text-[var(--ink2)]">{freeMode?.enabled ? "Ask for copy, ideas or a plan. Each message stands alone. No store records, attachments or history are sent. Don’t enter customer details." : "Ask for help with products, campaigns or store planning."}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {QUICK.map((q, i) => <button key={q} onClick={() => send(q)} className="border border-[var(--line)] p-3 text-left font-mono text-xs text-[var(--ink2)] transition-colors hover:border-[var(--accent)] hover:text-white" data-testid={`ai-quick-${i}`}>{q}</button>)}
                </div>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={m.cid || `${m.at}-${m.role}`} className="flex gap-3" data-testid={`ai-message-${m.role}-${i}`}>
                <div className={`flex h-7 w-7 flex-shrink-0 items-center justify-center ${m.role === "user" ? "bg-white text-[#08080A]" : "bg-accent text-[#08080A]"}`}>{m.role === "user" ? <User size={14} /> : <Bot size={14} />}</div>
                <div className="min-w-0 flex-1">
                  {m.role === "user" ? (
                    <div>
                      {(m.text ?? m.content) && <p className="whitespace-pre-wrap font-mono text-sm">{m.text ?? m.content}</p>}
                      {m.attachments?.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2" data-testid={`ai-message-attachments-${i}`}>
                          {m.attachments.map((a) => a.type === "image" ? (
                            <button key={a.id} onClick={() => openFile(a.url)} className="border border-[var(--line)] hover:border-[var(--accent)]"><AuthImage url={a.url} alt={a.name} className="h-28 w-28 object-cover" /></button>
                          ) : (
                            <button key={a.id} onClick={() => openFile(a.url)} className="flex items-center gap-2 border border-[var(--line)] px-3 py-2 font-mono text-[11px] hover:border-[var(--accent)]">
                              <FileText size={14} className="text-volt" /><span className="max-w-[180px] truncate">{a.name}</span><span className="text-[var(--muted-ink)]">{fmtSize(a.size)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {m.content ? <Markdown text={stripActions(m.content)} /> : <Loader2 size={14} className="animate-spin text-accent" />}
                      {freeMode && !freeMode.enabled && parseActions(m.content).map((a, k) => <ActionCard key={`${a.type}-${a.id || a.product?.name || ""}-${k}`} a={a} i={`${i}-${k}`} />)}
                    </>
                  )}
                </div>
              </div>
            ))}
            <div ref={end} />
          </div>
          <ChatComposer busy={busy || !freeMode} onSend={send} textOnly={freeMode?.enabled ?? true} initial={params.get("prompt") || ""} />
        </div>
      </div>
    </div>
  );
}
