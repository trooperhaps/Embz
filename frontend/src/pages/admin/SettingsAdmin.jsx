import { useEffect, useMemo, useState } from "react";
import { Loader2, Save, Search } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Slider } from "@/components/ui/slider";
import { adminApi } from "@/lib/api";
import { useStore } from "@/context/StoreContext";
import { Btn, Field, PageTitle, Panel, inputCls, useAdminSettings } from "@/components/admin/kit";

const MODELS = {
  openai: ["gpt-5.4", "gpt-5.5", "gpt-5.4-mini", "gpt-5.2", "gpt-5.1", "gpt-4.1", "gpt-4o"],
  anthropic: ["claude-sonnet-4-6", "claude-sonnet-4-5-20250929", "claude-sonnet-5", "claude-haiku-4-5-20251001"],
  gemini: ["gemini-3-flash-preview", "gemini-3.1-pro-preview", "gemini-2.5-pro", "gemini-2.5-flash"],
};
const TABS = [["brand", "Brand"], ["hero", "Storefront hero"], ["motion", "Motion & FX"], ["theme", "Colours"], ["commerce", "Commerce & shipping"],
  ["ai", "AI engine"], ["features", "AI features (67)"], ["seo", "SEO"], ["notifications", "Notifications"], ["security", "Security"]];
const CATS = { catalog: "Catalog & Design", funnel: "Funnel & Conversion", marketing: "Marketing, Social & Viral", pod: "Print-on-Demand & Supply", analytics: "Analytics & Intelligence", ops: "Operations, Security & Autonomy" };

const Txt = ({ s, set, sec, k, label, hint, area }) => (
  <Field label={label} hint={hint}>
    {area ? <textarea rows={3} className={inputCls} value={s[sec][k] ?? ""} onChange={(e) => set(sec, k, e.target.value)} data-testid={`setting-${sec}-${k}`} />
      : <input className={inputCls} value={s[sec][k] ?? ""} onChange={(e) => set(sec, k, e.target.value)} data-testid={`setting-${sec}-${k}`} />}
  </Field>
);
const Tog = ({ s, set, sec, k, label, hint }) => (
  <label className="flex items-start justify-between gap-4 border border-[var(--line)] p-4">
    <span><span className="block font-mono text-xs uppercase tracking-wider">{label}</span>{hint && <span className="font-mono text-[10px] text-[var(--muted-ink)]">{hint}</span>}</span>
    <Switch checked={!!s[sec][k]} onCheckedChange={(v) => set(sec, k, v)} data-testid={`setting-${sec}-${k}`} />
  </label>
);
const Money = ({ s, set, sec, k, label, hint }) => (
  <Field label={label} hint={hint}><input type="number" step="0.01" className={inputCls} value={(s[sec][k] || 0) / 100} onChange={(e) => set(sec, k, Math.round(parseFloat(e.target.value || 0) * 100))} data-testid={`setting-${sec}-${k}`} /></Field>
);
const Num = ({ s, set, sec, k, label }) => (
  <Field label={label}><input type="number" className={inputCls} value={s[sec][k]} onChange={(e) => set(sec, k, parseInt(e.target.value || 0))} data-testid={`setting-${sec}-${k}`} /></Field>
);

function FeatureMatrix({ s, setS }) {
  const [feats, setFeats] = useState([]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  useEffect(() => { adminApi.get("/features").then((r) => setFeats(r.data)); }, []);
  const flags = s.ai_features || {};
  const on = (id) => flags[id] !== false;
  const shown = useMemo(() => feats.filter((f) => (cat === "all" || f.category === cat) && (f.name + f.description).toLowerCase().includes(q.toLowerCase())), [feats, q, cat]);
  const setAll = (v) => setS((p) => ({ ...p, ai_features: { ...p.ai_features, ...Object.fromEntries(shown.map((f) => [f.id, v])) } }));
  const count = feats.filter((f) => on(f.id)).length;
  return (
    <div data-testid="ai-features-matrix">
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <span className="mr-2 font-display text-3xl" data-testid="ai-features-count">{count}<span className="text-[var(--muted-ink)]">/{feats.length}</span></span>
        <div className="flex items-center border border-[var(--line)] px-3"><Search size={14} className="text-[var(--muted-ink)]" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search features" className="bg-transparent px-2 py-2 font-mono text-xs outline-none" data-testid="ai-features-search" /></div>
        <select value={cat} onChange={(e) => setCat(e.target.value)} className={`${inputCls} w-auto`} data-testid="ai-features-category"><option value="all">All categories</option>{Object.entries(CATS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <Btn variant="ghost" onClick={() => setAll(true)} data-testid="ai-features-enable-all">Enable shown</Btn>
        <Btn variant="ghost" onClick={() => setAll(false)} data-testid="ai-features-disable-all">Disable shown</Btn>
      </div>
      {Object.entries(CATS).map(([ck, cl]) => {
        const list = shown.filter((f) => f.category === ck);
        if (!list.length) return null;
        return (
          <div key={ck} className="mb-6">
            <p className="mb-2 font-mono text-[11px] uppercase tracking-[0.25em] text-accent">{cl} · {list.filter((f) => on(f.id)).length}/{list.length}</p>
            <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {list.map((f) => (
                <label key={f.id} className={`flex items-start justify-between gap-3 border p-3 transition-colors ${on(f.id) ? "border-[var(--line)] bg-[#0F0F13]" : "border-dashed border-[var(--line)] opacity-50"}`}>
                  <span><span className="block font-heading text-sm font-bold uppercase">{f.name}</span><span className="font-mono text-[10px] text-[var(--muted-ink)]">{f.description}</span></span>
                  <Switch checked={on(f.id)} onCheckedChange={(v) => setS((p) => ({ ...p, ai_features: { ...p.ai_features, [f.id]: v } }))} data-testid={`ai-feature-toggle-${f.id}`} />
                </label>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function SettingsAdmin() {
  const { s, setS, set, save, saving } = useAdminSettings();
  const { refreshSettings } = useStore();
  const [tab, setTab] = useState("brand");
  if (!s) return <div className="h-64 animate-pulse bg-[var(--card)]" />;
  const p = { s, set };
  const doSave = async () => { await save(); refreshSettings(); };

  return (
    <div data-testid="admin-settings-page">
      <PageTitle eyebrow="// Control everything" title="Settings">
        <Btn onClick={doSave} disabled={saving} data-testid="settings-save-button">{saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />} Save settings</Btn>
      </PageTitle>
      <div className="grid gap-6 lg:grid-cols-[220px_1fr]">
        <div className="flex gap-1 overflow-x-auto lg:flex-col">
          {TABS.map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} data-testid={`settings-tab-${k}`}
              className={`whitespace-nowrap border-l-2 px-4 py-2.5 text-left font-mono text-[11px] uppercase tracking-widest transition-colors ${tab === k ? "border-[var(--accent)] bg-[#0F0F13] text-white" : "border-transparent text-[var(--ink2)] hover:text-white"}`}>{l}</button>
          ))}
        </div>
        <Panel title={TABS.find((t) => t[0] === tab)[1]}>
          {tab === "brand" && <div className="grid gap-4 md:grid-cols-2">
            <Txt {...p} sec="brand" k="name" label="Brand name" /><Txt {...p} sec="brand" k="logo_text" label="Logo text" />
            <Txt {...p} sec="brand" k="slogan" label="Slogan" /><Txt {...p} sec="brand" k="support_email" label="Support email" />
            <div className="md:col-span-2"><Txt {...p} sec="brand" k="manifesto" label="Manifesto" area /></div>
            <div className="md:col-span-2"><Txt {...p} sec="brand" k="announcement" label="Announcement / drop-alert line" /></div>
          </div>}
          {tab === "hero" && <div className="grid gap-4 md:grid-cols-2">
            <Txt {...p} sec="hero" k="eyebrow" label="Eyebrow" /><Txt {...p} sec="hero" k="headline" label="Headline" hint="Last word is outlined" />
            <div className="md:col-span-2"><Txt {...p} sec="hero" k="tagline" label="Tagline" area /></div>
            <Txt {...p} sec="hero" k="cta_label" label="Button label" /><Txt {...p} sec="hero" k="image_url" label="Hero image URL" hint="Paste any image link, or a product image" />
            <div className="md:col-span-2"><Txt {...p} sec="hero" k="ticker" label="Ticker messages" hint="Separate with //" /></div>
            <Field label={`Ticker speed: ${s.hero.marquee_speed}s per loop`}><Slider min={8} max={80} step={1} value={[s.hero.marquee_speed]} onValueChange={([v]) => set("hero", "marquee_speed", v)} data-testid="setting-hero-marquee_speed" /></Field>
            <div />
            <Tog {...p} sec="hero" k="show_countdown" label="Drop countdown" hint="Shows a live timer in the hero" />
            <Field label="Countdown to"><input type="datetime-local" className={inputCls} value={s.hero.countdown_to} onChange={(e) => set("hero", "countdown_to", e.target.value)} data-testid="setting-hero-countdown_to" /></Field>
          </div>}
          {tab === "motion" && <div className="grid gap-3 md:grid-cols-2">
            <Tog {...p} sec="motion" k="game_mode" label="Video-game mode" hint="Press-start intro, HUD score, level gates, particles, HDR glow" /><Tog {...p} sec="motion" k="custom_cursor" label="Kinetic crosshair cursor" /><Tog {...p} sec="motion" k="tilt_cards" label="3D tilt product cards" />
            <Tog {...p} sec="motion" k="grain_overlay" label="Film grain overlay" /><Tog {...p} sec="motion" k="glitch_headline" label="Glitch headline on hover" />
            <Tog {...p} sec="motion" k="magnetic_buttons" label="Magnetic buttons" /><Tog {...p} sec="motion" k="page_transitions" label="Page transitions" />
            <Tog {...p} sec="game" k="reward_enabled" label="Boss fight reward" hint="Visitors who scroll the full run get a one-use discount code" />
            <div className="grid grid-cols-2 gap-3"><Num {...p} sec="game" k="reward_percent" label="Reward % off" /><Num {...p} sec="game" k="reward_days_valid" label="Valid for (days)" /></div>
            <Tog {...p} sec="rewards" k="enabled" label="XP rewards shop" hint="Players trade game XP for codes emailed to them — one per email per reward" />
            <div className="grid grid-cols-3 gap-3"><Num {...p} sec="rewards" k="max_stack_percent" label="Max stacked % off" /><Num {...p} sec="rewards" k="cashback_percent" label="Cashback credit %" /><Num {...p} sec="rewards" k="days_valid" label="Code valid (days)" /></div>
            <div className="space-y-2 border border-[var(--line)] p-4 md:col-span-2" data-testid="setting-rewards-tiers">
              <p className="font-mono text-[10px] uppercase tracking-widest text-[var(--ink2)]">Reward tiers — XP cost and value</p>
              {s.rewards.tiers.map((t, i) => (
                <div key={t.id} className="grid grid-cols-[1fr_110px_110px] items-center gap-2 font-mono text-xs">
                  <input className={inputCls} value={t.label} onChange={(e) => set("rewards", "tiers", s.rewards.tiers.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} data-testid={`setting-tier-label-${t.id}`} />
                  <input type="number" className={inputCls} value={t.xp} onChange={(e) => set("rewards", "tiers", s.rewards.tiers.map((x, j) => (j === i ? { ...x, xp: parseInt(e.target.value || 0) } : x)))} title="XP cost" data-testid={`setting-tier-xp-${t.id}`} />
                  {t.kind === "percent" ? <input type="number" className={inputCls} value={t.value} onChange={(e) => set("rewards", "tiers", s.rewards.tiers.map((x, j) => (j === i ? { ...x, value: parseInt(e.target.value || 0) } : x)))} title="% off" data-testid={`setting-tier-value-${t.id}`} /> : <span className="text-[var(--muted-ink)]">free ship</span>}
                </div>
              ))}
            </div>
            <Tog {...p} sec="motion" k="scroll_reveals" label="Scroll reveal animations" /><Tog {...p} sec="motion" k="reduced_motion_respect" label="Respect reduced-motion" hint="Calmer for visitors who ask for it" />
          </div>}
          {tab === "theme" && <div className="grid gap-4 md:grid-cols-3">
            {[["accent", "Primary accent"], ["secondary_accent", "Secondary accent"], ["highlight", "Highlight"]].map(([k, l]) => (
              <Field key={k} label={l}><div className="flex gap-2"><input type="color" value={s.theme[k]} onChange={(e) => set("theme", k, e.target.value)} className="h-11 w-14 bg-transparent" data-testid={`setting-theme-${k}`} /><input className={inputCls} value={s.theme[k]} onChange={(e) => set("theme", k, e.target.value)} /></div></Field>
            ))}
            <div className="md:col-span-3 flex gap-3">{["#FF3B30", "#FF6B00", "#E5FF00", "#00F0FF", "#10B981", "#FF2E93", "#FFFFFF"].map((c) => <button key={c} onClick={() => set("theme", "accent", c)} className="h-10 w-10 border border-[var(--line)] transition-transform hover:scale-110" style={{ background: c }} data-testid={`theme-preset-${c}`} />)}</div>
          </div>}
          {tab === "commerce" && <div className="grid gap-4 md:grid-cols-2">
            <Field label="Currency"><select className={inputCls} value={s.commerce.currency} onChange={(e) => set("commerce", "currency", e.target.value)} data-testid="setting-commerce-currency">{["usd", "eur", "gbp", "aud", "cad", "nzd", "zar", "jpy"].map((c) => <option key={c} value={c}>{c.toUpperCase()}</option>)}</select></Field>
            <Money {...p} sec="commerce" k="shipping_flat_cents" label="Flat shipping rate" />
            <Money {...p} sec="commerce" k="free_shipping_threshold_cents" label="Free shipping over" hint="0 = never free" />
            <Num {...p} sec="commerce" k="low_stock_threshold" label="Low-stock badge at" />
            <Num {...p} sec="commerce" k="max_qty_per_item" label="Max quantity per item" />
            <Field label="Default sizes" hint="Comma separated"><input className={inputCls} value={s.commerce.default_sizes.join(", ")} onChange={(e) => set("commerce", "default_sizes", e.target.value.split(",").map((x) => x.trim()).filter(Boolean))} data-testid="setting-commerce-default_sizes" /></Field>
            <div className="md:col-span-2"><Field label="Ship to countries" hint="2-letter codes, comma separated"><input className={inputCls} value={s.commerce.shipping_countries.join(", ")} onChange={(e) => set("commerce", "shipping_countries", e.target.value.toUpperCase().split(",").map((x) => x.trim()).filter(Boolean))} data-testid="setting-commerce-shipping_countries" /></Field></div>
            <Tog {...p} sec="commerce" k="allow_backorder" label="Allow backorders" /><Tog {...p} sec="commerce" k="show_compare_price" label="Show compare-at prices" />
            <Tog {...p} sec="commerce" k="show_stock_badges" label="Show 'last X' badges" /><Tog {...p} sec="commerce" k="collect_phone" label="Collect phone at checkout" />
          </div>}
          {tab === "ai" && <div className="grid gap-4 md:grid-cols-2">
            <Field label="AI provider"><select className={inputCls} value={s.ai.provider} onChange={(e) => setS((x) => ({ ...x, ai: { ...x.ai, provider: e.target.value, model: MODELS[e.target.value][0] } }))} data-testid="setting-ai-provider"><option value="openai">OpenAI</option><option value="anthropic">Anthropic Claude</option><option value="gemini">Google Gemini</option></select></Field>
            <Field label="Model" hint="Pick from the list or type any newer model name"><input list="models" className={inputCls} value={s.ai.model} onChange={(e) => set("ai", "model", e.target.value)} data-testid="setting-ai-model" /><datalist id="models">{MODELS[s.ai.provider]?.map((m) => <option key={m} value={m} />)}</datalist></Field>
            <Field label="Autonomy level"><select className={inputCls} value={s.ai.autonomy} onChange={(e) => set("ai", "autonomy", e.target.value)} data-testid="setting-ai-autonomy"><option value="assist">Assist — advice only</option><option value="copilot">Co-pilot — proposes, you click apply</option><option value="autonomous">Autonomous — applies product actions itself</option></select></Field>
            <Field label="Brand style check" hint="Checks products before they go live and campaigns before saving, against your Brand Vault guides">
              <select className={inputCls} value={s.ai.brand_check} onChange={(e) => set("ai", "brand_check", e.target.value)} data-testid="setting-ai-brand_check">
                <option value="warn">Warn — show issues, allow publish anyway</option><option value="block">Block — must fix before publishing</option><option value="off">Off</option>
              </select>
            </Field>
            <Tog {...p} sec="ai" k="use_brand_logo" label="Brand logo on AI product images" hint="Uses the Brand Vault logo as a reference" />
            <Field label="Default logo placement"><select className={inputCls} value={s.ai.logo_position} onChange={(e) => set("ai", "logo_position", e.target.value)} data-testid="setting-ai-logo_position">
              {[["auto", "Auto"], ["chest", "Chest"], ["left_chest", "Left chest badge"], ["back", "Back"], ["sleeve", "Sleeve"], ["label", "Label / tag"]].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select></Field>
            <div className="md:col-span-2"><Txt {...p} sec="ai" k="persona" label="Agent persona" area /></div>
            <Txt {...p} sec="ai" k="tone" label="Brand tone of voice" />
            <Txt {...p} sec="ai" k="custom_api_key" label="Your own provider API key (optional)" hint="Leave empty to use the built-in key. Paste your own OpenAI / Anthropic / Google key to bill your account." />
            <div className="md:col-span-2"><Txt {...p} sec="ai" k="image_style" label="AI image style" area /></div>
          </div>}
          {tab === "features" && <FeatureMatrix s={s} setS={setS} />}
          {tab === "seo" && <div className="grid gap-4">
            <Txt {...p} sec="seo" k="title" label="Page title" /><Txt {...p} sec="seo" k="description" label="Meta description" area /><Txt {...p} sec="seo" k="keywords" label="Keywords" />
          </div>}
          {tab === "notifications" && <div className="grid gap-3 md:grid-cols-2">
            <Txt {...p} sec="notifications" k="order_email" label="Order alert email" hint="Saved for when email sending is switched on" />
            <div /><Tog {...p} sec="notifications" k="daily_brief" label="Daily AI brief" /><Tog {...p} sec="notifications" k="low_stock_alerts" label="Low stock alerts" />
            <Tog {...p} sec="notifications" k="customer_confirmation_email" label="Order confirmation email to buyer" hint="Branded email with items, total and tracking link" />
            <Tog {...p} sec="notifications" k="customer_shipped_email" label="Shipped email to buyer" hint="Sent when an order is marked shipped or Printful ships it" />
          </div>}
          {tab === "security" && <div className="space-y-3 font-mono text-sm text-[var(--ink2)]">
            <p>Admin vault is protected by your 6-digit access code. Sessions last 7 days; use "Lock vault" to end yours.</p>
            <p>After 8 wrong codes from the same device, the vault locks for 10 minutes.</p>
            <p>Payment details never touch this server — checkout runs on Stripe's secure hosted page.</p>
            <p>API keys you store are masked and never sent to the storefront.</p>
          </div>}
        </Panel>
      </div>
    </div>
  );
}
