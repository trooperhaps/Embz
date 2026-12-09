import { useState } from "react";
import { Link } from "react-router-dom";
import { Bot, Loader2, Plus, Save, X } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Btn, Field, PageTitle, Panel, inputCls, useAdminSettings } from "@/components/admin/kit";
import { PrintfulCard } from "@/components/admin/PrintfulCard";
import { MailchimpPanel } from "@/components/admin/MailchimpPanel";

const SOCIAL = [["instagram", "Instagram URL"], ["tiktok", "TikTok URL"], ["x", "X / Twitter URL"], ["facebook", "Facebook page"], ["youtube", "YouTube channel"],
  ["pinterest", "Pinterest"], ["snapchat", "Snapchat"], ["threads", "Threads"], ["discord", "Discord invite"], ["whatsapp", "WhatsApp link"], ["linkedin", "LinkedIn"], ["website_press", "Press / blog page"]];
const POD = {
  printdoors: { label: "Printdoors", fields: [["account_email", "Printdoors account email"]], note: "Map SKUs per product, export orders from Fulfilment and import them in Printdoors." },
  yoycol: { label: "Yoycol", fields: [["store_name", "Yoycol API store name"]], note: "Use print_sku from Print Guide → Download SKU list. Export from Fulfilment." },
  merchize: { label: "Merchize", fields: [["store_url", "Merchize store / dashboard URL"]], note: "Use Variant SKU from Merchize. Export from Fulfilment and upload in Orders → CSV Import." },
  printify: { label: "Printify", fields: [["api_key", "API token"], ["shop_id", "Shop ID"]] },
  gelato: { label: "Gelato", fields: [["api_key", "API key"]] },
  gooten: { label: "Gooten", fields: [["api_key", "Recipe ID / key"]] },
  custom: { label: "Any other POD (custom API)", fields: [["name", "Provider name"], ["api_base", "API base URL"], ["api_key", "API key"]] },
};
const MEDIA_TYPES = ["Newspaper", "Radio", "TV", "Blog / Magazine", "Podcast", "Influencer", "Event / Venue", "Community group"];

export default function Integrations() {
  const { s, set, save, saving } = useAdminSettings();
  const [m, setM] = useState({ name: "", type: MEDIA_TYPES[0], url: "", contact: "" });
  if (!s) return <div className="h-64 animate-pulse bg-[var(--card)]" />;
  const setPod = (k, f, v) => set("pod", k, { ...s.pod[k], [f]: v });

  return (
    <div data-testid="admin-integrations-page">
      <PageTitle eyebrow="// Network" title="Integrations">
        <Btn onClick={save} disabled={saving} data-testid="integrations-save-button">{saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save all</Btn>
      </PageTitle>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Payments" testid="integrations-payments">
          <p className="font-mono text-sm"><span className="mr-2 inline-block h-2 w-2 rounded-full bg-[var(--gold)]" />Stripe status is not verified on this page — check Stripe and deployment configuration.</p>
          <p className="mt-2 font-mono text-xs text-[var(--muted-ink)]">Live payments require a verified Stripe account, production keys and a signed webhook configured in the deployment environment. Nothing switches to live automatically.</p>
        </Panel>
        <Panel title="Social & sales channels" testid="integrations-social">
          <div className="grid gap-3 sm:grid-cols-2">
            {SOCIAL.map(([k, l]) => <Field key={k} label={l}><input className={inputCls} value={s.social[k] || ""} onChange={(e) => set("social", k, e.target.value)} placeholder="https://" data-testid={`social-input-${k}`} /></Field>)}
          </div>
        </Panel>
        <MailchimpPanel cfg={s.mailchimp} set={set} />
        <Panel title="Print-on-demand providers" className="lg:col-span-2" testid="integrations-pod"
          right={<Link to="/admin/ai?prompt=Help%20me%20set%20up%20print-on-demand%20for%20my%20store%20step%20by%20step"><Btn variant="ghost" data-testid="pod-ai-help-button"><Bot size={12} /> AI setup help</Btn></Link>}>
          <p className="mb-4 font-mono text-xs text-[var(--muted-ink)]">Keys are stored securely on the server and never shown in full. Automatic product sync and order fulfilment for a provider is switched on once you choose which one to go live with.</p>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <PrintfulCard cfg={s.pod.printful} onChange={(k, v) => setPod("printful", k, v)} />
            {Object.entries(POD).map(([k, cfg]) => (
              <div key={k} className={`border p-4 transition-colors ${s.pod[k]?.enabled ? "border-[var(--accent)]" : "border-[var(--line)]"}`} data-testid={`pod-card-${k}`}>
                <div className="mb-3 flex items-center justify-between"><p className="font-heading font-black uppercase">{cfg.label}</p><Switch checked={!!s.pod[k]?.enabled} onCheckedChange={(v) => setPod(k, "enabled", v)} data-testid={`pod-toggle-${k}`} /></div>
                {cfg.note && <p className="mb-2 font-mono text-[10px] text-[var(--muted-ink)]">{cfg.note}</p>}
                <div className="space-y-2">{cfg.fields.map(([f, l]) => <Field key={f} label={l}><input className={inputCls} value={s.pod[k]?.[f] || ""} onChange={(e) => setPod(k, f, e.target.value)} data-testid={`pod-input-${k}-${f}`} /></Field>)}</div>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title={`Local media & networks (${s.local_media.length})`} className="lg:col-span-2" testid="integrations-media">
          <div className="grid gap-2 md:grid-cols-5">
            <input className={inputCls} placeholder="Name" value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} data-testid="media-name-input" />
            <select className={inputCls} value={m.type} onChange={(e) => setM({ ...m, type: e.target.value })} data-testid="media-type-select">{MEDIA_TYPES.map((t) => <option key={t}>{t}</option>)}</select>
            <input className={inputCls} placeholder="Website" value={m.url} onChange={(e) => setM({ ...m, url: e.target.value })} data-testid="media-url-input" />
            <input className={inputCls} placeholder="Contact email / phone" value={m.contact} onChange={(e) => setM({ ...m, contact: e.target.value })} data-testid="media-contact-input" />
            <Btn onClick={() => { if (m.name) { set("local_media", null, [...s.local_media, m]); setM({ name: "", type: MEDIA_TYPES[0], url: "", contact: "" }); } }} data-testid="media-add-button"><Plus size={14} /> Add</Btn>
          </div>
          <div className="mt-4 space-y-2">
            {s.local_media.map((x, i) => (
              <div key={`${x.name}-${x.url}-${x.contact}`} className="flex items-center justify-between border border-[var(--line)] px-4 py-2 font-mono text-xs" data-testid={`media-row-${i}`}>
                <span><b className="text-white">{x.name}</b> · <span className="text-accent">{x.type}</span> · {x.url} · {x.contact}</span>
                <button onClick={() => set("local_media", null, s.local_media.filter((_, j) => j !== i))} className="hover:text-accent"><X size={14} /></button>
              </div>
            ))}
            {!s.local_media.length && <p className="font-mono text-xs text-[var(--muted-ink)]">Add your local newspapers, radio, blogs and influencers. The AI agent can then write a press release or pitch for each.</p>}
          </div>
        </Panel>
      </div>
    </div>
  );
}
