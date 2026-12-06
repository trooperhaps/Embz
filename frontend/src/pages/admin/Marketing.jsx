import { useEffect, useState } from "react";
import { Copy, Loader2, Save, Sparkles, ExternalLink } from "lucide-react";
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
  const load = () => adminApi.get("/campaigns").then((r) => setCampaigns(r.data));
  useEffect(() => {
    load();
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
          right={out && !busy && <div className="flex gap-2"><Btn variant="ghost" onClick={() => { navigator.clipboard.writeText(out); toast.success("Copied"); }} data-testid="marketing-copy-button"><Copy size={12} /></Btn><Btn variant="ghost" onClick={mcDraft} data-testid="marketing-mailchimp-draft-button">Mailchimp draft</Btn><Btn onClick={save} data-testid="marketing-save-button"><Save size={12} /> Save</Btn></div>}>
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
