import { useEffect, useState } from "react";
import { Copy, Loader2, Save, Sparkles, ExternalLink, Mail, Send, Download } from "lucide-react";
import { toast } from "sonner";
import { adminApi, errMsg, streamAI } from "@/lib/api";
import { Btn, Field, Markdown, PageTitle, Panel, inputCls } from "@/components/admin/kit";
import { DeleteButton } from "@/components/admin/ProductForm";
import { useBrandCheck } from "@/components/admin/BrandCheck";

const CHANNELS = ["Instagram post + carousel", "Instagram Reel script", "TikTok video script", "X / Twitter thread", "Facebook / Meta ad set", "Google Search ads",
  "Pinterest pins", "YouTube Shorts script", "Email launch campaign", "SMS drop alert", "Local media press release", "Influencer outreach DM", "30-day content calendar", "Billboard / street poster slogans"];

export default function Marketing() {
  const [products, setProducts] = useState([]);
  const [campaigns, setCampaigns] = useState([]);
  const [social, setSocial] = useState({});
  const [channel, setChannel] = useState(CHANNELS[0]);
  const [product, setProduct] = useState("");
  const [goal, setGoal] = useState("");
  const [out, setOut] = useState("");
  const [busy, setBusy] = useState(false);
  const [mailStats, setMailStats] = useState(null);
  const [emailCampaigns, setEmailCampaigns] = useState([]);
  const [draftId, setDraftId] = useState("");
  const [subject, setSubject] = useState("");
  const [preheader, setPreheader] = useState("");
  const [body, setBody] = useState("");
  const [testEmail, setTestEmail] = useState("");
  const [mailBusy, setMailBusy] = useState(false);
  const load = () => adminApi.get("/campaigns").then((r) => setCampaigns(r.data.filter((c) => c.kind !== "email")));
  const loadMail = () => {
    adminApi.get("/subscribers/stats").then((r) => setMailStats(r.data)).catch(() => setMailStats(null));
    adminApi.get("/campaigns", { params: { kind: "email" } }).then((r) => setEmailCampaigns(r.data)).catch(() => {});
  };
  useEffect(() => {
    load(); loadMail();
    adminApi.get("/products").then((r) => setProducts(r.data));
    adminApi.get("/settings").then((r) => setSocial(r.data.social));
  }, []);

  const generate = () => {
    setBusy(true); setOut("");
    const p = products.find((x) => x.id === product);
    const msg = `Create a ready-to-post ${channel} campaign${p ? ` for the product "${p.name}" (id ${p.id})` : " for the brand"}. Goal: ${goal || "drive sales and hype"}. Include hooks, copy, CTA and hashtags where relevant.`;
    streamAI({ message: msg, mode: "marketing", onDelta: (d) => setOut((o) => o + d), onDone: () => setBusy(false), onError: (e) => { toast.error(e); setBusy(false); } });
  };
  const [brandCheck, brandDialog] = useBrandCheck();
  const save = async () => {
    if (!(await brandCheck("campaign", channel, out))) return;
    try { await adminApi.post("/campaigns", { title: `${channel}${goal ? " — " + goal : ""}`.slice(0, 120), channel, content: out }); toast.success("Campaign saved"); load(); } catch (e) { toast.error(errMsg(e)); }
  };

  const saveDraft = async () => {
    if (!subject.trim() || !body.trim()) { toast.error("Subject and body are required"); return null; }
    setMailBusy(true);
    try {
      const payload = { subject, preheader, body };
      const { data } = draftId
        ? await adminApi.put(`/campaigns/${draftId}`, payload)
        : await adminApi.post("/campaigns", payload);
      setDraftId(data.id); toast.success("EMBZ Mail draft saved"); loadMail();
      return data;
    } catch (e) { toast.error(errMsg(e)); return null; } finally { setMailBusy(false); }
  };
  const testSend = async () => {
    const draft = draftId ? { id: draftId } : await saveDraft();
    if (!draft) return;
    if (!testEmail.trim()) { toast.error("Enter a test email address"); return; }
    setMailBusy(true);
    try {
      await adminApi.post(`/campaigns/${draft.id}/test`, { email: testEmail.trim() });
      toast.success(`Test sent to ${testEmail.trim()}`);
    } catch (e) { toast.error(errMsg(e)); } finally { setMailBusy(false); }
  };
  const sendCampaign = async () => {
    const draft = draftId ? { id: draftId } : await saveDraft();
    if (!draft) return;
    const confirmed = mailStats?.confirmed ?? 0;
    if (!window.confirm(`Send "${subject}" to ${confirmed} confirmed subscriber${confirmed === 1 ? "" : "s"}? Pending and unsubscribed addresses are excluded.`)) return;
    setMailBusy(true);
    try {
      const { data } = await adminApi.post(`/campaigns/${draft.id}/send`);
      toast.success(`Campaign ${data.status}: ${data.counts.sent} sent, ${data.counts.failed} failed, ${data.counts.skipped} skipped`);
      loadMail();
    } catch (e) { toast.error(errMsg(e)); } finally { setMailBusy(false); }
  };
  const exportCsv = async () => {
    try {
      const { data } = await adminApi.get("/subscribers/export.csv", { responseType: "blob" });
      const url = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = url; a.download = "embz-subscribers.csv"; a.click();
      URL.revokeObjectURL(url);
    } catch (e) { toast.error(errMsg(e)); }
  };
  const openDraft = (c) => { setDraftId(c.id); setSubject(c.subject || ""); setPreheader(c.preheader || ""); setBody(c.body || ""); };
  const links = Object.entries(social).filter(([, v]) => v);
  const mcDraft = async () => {
    if (!(await brandCheck("campaign", `Mailchimp: ${channel}`, out))) return;
    try {
      const subject = (out.match(/subject(?: line)?[:*\s]+(.+)/i)?.[1] || goal || `New drop`).replace(/[*_#`]/g, "").slice(0, 140);
      const { data } = await adminApi.post("/mailchimp/draft", { subject, content: out.replace(/[*_#`]/g, "") });
      toast.success("Draft created in Mailchimp — review and send it there");
      window.open(data.edit_url, "_blank");
    } catch (e) { toast.error(errMsg(e)); }
  };

  return (
    <div data-testid="admin-marketing-page">
      <PageTitle eyebrow="// Growth studio" title="Marketing" />
      {brandDialog}

      <Panel title="EMBZ Mail — subscribers & campaigns (Mailchimp replacement)" className="mb-6" testid="marketing-embz-mail"
        right={<Btn variant="ghost" onClick={exportCsv} data-testid="mail-export-button"><Download size={12} /> Export CSV</Btn>}>
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-3 font-mono text-xs">
            <p data-testid="mail-provider-status">
              {mailStats?.provider?.configured
                ? <span className="text-[var(--acid)]">● Sending via {mailStats.provider.provider}{mailStats.provider.environment_blocked ? " (blocked in Preview)" : ""}</span>
                : <span className="text-accent">● No sending provider configured — set RESEND_API_KEY or BREVO_API_KEY plus EMBZ_EMAIL_FROM. Nothing will be sent until then.</span>}
            </p>
            <p className="text-[var(--ink2)]" data-testid="mail-subscriber-stats">
              {mailStats ? `${mailStats.confirmed} confirmed · ${mailStats.pending} pending confirmation · ${mailStats.unsubscribed} unsubscribed` : "Loading subscriber stats…"}
            </p>
            <p className="text-[var(--muted-ink)]">Double opt-in is on: only confirmed subscribers receive campaigns. Mailchimp is optional/legacy.</p>
            <div className="space-y-2 border-t border-[var(--line)] pt-3">
              <p className="uppercase tracking-widest text-[var(--muted-ink)]">Email campaigns</p>
              {emailCampaigns.map((c) => (
                <button key={c.id} onClick={() => openDraft(c)} className="block w-full border border-[var(--line)] px-3 py-2 text-left hover:border-white" data-testid={`mail-campaign-${c.id}`}>
                  <span className="block truncate">{c.subject}</span>
                  <span className="text-[10px] uppercase text-[var(--muted-ink)]">{c.status} · {c.counts?.sent || 0} sent · {c.counts?.failed || 0} failed</span>
                </button>
              ))}
              {!emailCampaigns.length && <p className="text-[var(--muted-ink)]">No email campaigns yet.</p>}
            </div>
          </div>
          <div className="space-y-4 lg:col-span-2">
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Subject"><input className={inputCls} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Drop 01 is live" data-testid="mail-subject-input" /></Field>
              <Field label="Preheader (optional)"><input className={inputCls} value={preheader} onChange={(e) => setPreheader(e.target.value)} placeholder="First look inside" data-testid="mail-preheader-input" /></Field>
            </div>
            <Field label="Body (markdown: # heading, **bold**, - list, [link](https://…))">
              <textarea rows={8} className={inputCls} value={body} onChange={(e) => setBody(e.target.value)} placeholder={"# It's here\n\nHeavyweight. Limited. No restocks."} data-testid="mail-body-input" />
            </Field>
            <div className="flex flex-wrap items-end gap-2">
              <Btn variant="ghost" onClick={saveDraft} disabled={mailBusy} data-testid="mail-save-draft-button"><Save size={12} /> Save draft</Btn>
              {out && <Btn variant="ghost" onClick={() => setBody(out.replace(/[*_#`]/g, ""))} data-testid="mail-use-ai-button"><Sparkles size={12} /> Use AI output</Btn>}
              <div className="flex gap-2">
                <input className={inputCls} type="email" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="test@example.com" data-testid="mail-test-email-input" />
                <Btn variant="ghost" onClick={testSend} disabled={mailBusy} data-testid="mail-test-send-button"><Mail size={12} /> Test send</Btn>
              </div>
              <Btn onClick={sendCampaign} disabled={mailBusy} data-testid="mail-send-button">
                {mailBusy ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Send to {mailStats?.confirmed ?? 0} confirmed
              </Btn>
            </div>
          </div>
        </div>
      </Panel>
      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="Campaign generator" testid="marketing-generator">
          <div className="space-y-4">
            <Field label="Channel"><select className={inputCls} value={channel} onChange={(e) => setChannel(e.target.value)} data-testid="marketing-channel-select">{CHANNELS.map((c) => <option key={c}>{c}</option>)}</select></Field>
            <Field label="Product (optional)"><select className={inputCls} value={product} onChange={(e) => setProduct(e.target.value)} data-testid="marketing-product-select"><option value="">Whole brand</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
            <Field label="Goal / angle"><textarea rows={3} className={inputCls} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="e.g. Launch week hype, target 18-30 skaters in my city" data-testid="marketing-goal-input" /></Field>
            <Btn onClick={generate} disabled={busy} className="w-full" data-testid="marketing-generate-button">{busy ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />} Generate campaign</Btn>
          </div>
          {links.length > 0 && (
            <div className="mt-6 space-y-2 border-t border-[var(--line)] pt-4">
              <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--muted-ink)]">Post it now</p>
              {links.map(([k, v]) => <a key={k} href={v} target="_blank" rel="noreferrer" className="flex items-center justify-between font-mono text-xs uppercase text-[var(--ink2)] hover:text-white" data-testid={`marketing-social-link-${k}`}>{k} <ExternalLink size={12} /></a>)}
            </div>
          )}
        </Panel>
        <Panel title="Output" className="lg:col-span-2" testid="marketing-output"
          right={out && !busy && <div className="flex gap-2"><Btn variant="ghost" onClick={() => { navigator.clipboard.writeText(out); toast.success("Copied"); }} data-testid="marketing-copy-button"><Copy size={12} /></Btn><Btn variant="ghost" onClick={mcDraft} data-testid="marketing-mailchimp-draft-button">Mailchimp draft (legacy)</Btn><Btn onClick={save} data-testid="marketing-save-button"><Save size={12} /> Save</Btn></div>}>
          {out ? <Markdown text={out} /> : <p className="font-mono text-sm text-[var(--muted-ink)]">Pick a channel and hit generate. Copy is written from your real catalog and brand voice.</p>}
        </Panel>
      </div>
      <Panel title={`Saved campaigns (${campaigns.length})`} className="mt-6" testid="marketing-saved">
        <div className="grid gap-4 md:grid-cols-2">
          {campaigns.map((c) => (
            <details key={c.id} className="border border-[var(--line)] p-4" data-testid={`campaign-${c.id}`}>
              <summary className="flex cursor-pointer items-center justify-between gap-2 font-mono text-xs uppercase">
                <span className="truncate">{c.title}</span>
                <span className="flex gap-2" onClick={(e) => e.preventDefault()}>
                  <button className="border border-[var(--line)] p-1.5 hover:border-white" onClick={() => { navigator.clipboard.writeText(c.content); toast.success("Copied"); }}><Copy size={12} /></button>
                  <DeleteButton testid={`campaign-delete-${c.id}`} onConfirm={async () => { await adminApi.delete(`/campaigns/${c.id}`); load(); }} />
                </span>
              </summary>
              <div className="mt-3 max-h-80 overflow-y-auto"><Markdown text={c.content} /></div>
            </details>
          ))}
          {!campaigns.length && <p className="font-mono text-xs text-[var(--muted-ink)]">Nothing saved yet.</p>}
        </div>
      </Panel>
    </div>
  );
}
