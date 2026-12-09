import { ArtworkPreview } from "@/components/admin/ArtworkPreview";
import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Loader2, RefreshCw, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { adminApi, errMsg, mediaUrl } from "@/lib/api";
import { Btn, Field, inputCls } from "@/components/admin/kit";
import { PodVariantMap, comboKeys } from "@/components/admin/PrintfulLink";
import { productCopy, useBrandCheck } from "@/components/admin/BrandCheck";
import { CATEGORIES, DEFAULT_SECTION, SECTIONS, categoryOf, sectionOf } from "@/lib/shop";

const blank = (sizes) => ({ name: "", description: "", price: "", compare: "", stock: 0, section: DEFAULT_SECTION, category: "Accessories", sizes: sizes || [],
  colors: [], tags: "", materials: "", fit_notes: "", drop_label: "", status: "draft", featured: false, images: [], custom_images: [], size_stock: {}, supplier: "", variant_map: {}, print_files: {}, no_size: false });

const splitStock = (total, sizes) => Object.fromEntries(sizes.map((s, i) => [s, Math.floor(total / sizes.length) + (i < total % sizes.length ? 1 : 0)]));
export const toForm = (p) => ({ supplier: "", variant_map: {}, print_files: {}, custom_images: [], ...p,
  section: sectionOf(p), category: categoryOf(p),
  size_stock: p.size_stock && Object.keys(p.size_stock).length ? p.size_stock : p.sizes?.length ? splitStock(p.stock || 0, p.sizes) : {}, price: (p.price_cents / 100).toString(), compare: p.compare_at_cents ? (p.compare_at_cents / 100).toString() : "", tags: (p.tags || []).join(", ") });

export function ProductForm({ open, onClose, initial, onSaved, defaultSizes }) {
  const [f, setF] = useState(blank(defaultSizes));
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [color, setColor] = useState({ name: "", hex: "#111111" });
  const [sizeIn, setSizeIn] = useState("");
  const [freeAI, setFreeAI] = useState(false);
  const [brief, setBrief] = useState("");
  const [suggestion, setSuggestion] = useState(null);
  const [drafting, setDrafting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [created, setCreated] = useState(null);
  const effective = created || initial;
  useEffect(() => {
    if (!open) return;
    let active = true;
    setFreeAI(false);
    setBrief("");
    setSuggestion(null);
    adminApi.get("/ai/free-mode").then(({ data }) => {
      if (active) setFreeAI(data.enabled === true);
    }).catch(() => {});
    return () => { active = false; };
  }, [open, initial?.id]);

  const [brandCheck, brandDialog, lastCheck] = useBrandCheck();
  useEffect(() => { if (open) { setCreated(null); setF(initial ? toForm(initial) : blank(defaultSizes)); } }, [open, initial, defaultSizes]);
  const up = (k, v) => setF((p) => ({ ...p, [k]: v }));

  const requestListingDraft = async () => {
    if (!f.name.trim() || !brief.trim()) return;
    setSuggestion(null);
    setDrafting(true);
    try {
      const { data } = await adminApi.post("/ai/listing-draft", {
        name: f.name.trim().slice(0, 120),
        description: f.description.trim().slice(0, 1600),
        brief: brief.trim(),
      });
      setSuggestion(data);
    } catch (e) { toast.error(errMsg(e)); }
    finally { setDrafting(false); }
  };

  const resync = async () => {
    setSyncing(true);
    try { const { data } = await adminApi.post(`/pod/resync/${effective.id}`); setF((p) => ({ ...p, images: data.images, pod_variants: data.pod_variants, variant_map: data.variant_map })); toast.success("Images and variants refreshed from the print store"); }
    catch (e) { toast.error(errMsg(e)); }
    setSyncing(false);
  };
  const uploadCustom = async (files) => {
    const list = [...(files || [])];
    if (!list.length || !effective?.id) return;
    setUploading(true);
    try {
      let custom = f.custom_images || [];
      for (const file of list) {
        const fd = new FormData(); fd.append("file", file);
        const { data } = await adminApi.post(`/products/${effective.id}/custom-images`, fd);
        custom = data.custom_images || custom;
      }
      up("custom_images", custom);
      toast.success("Custom image uploaded — it now shows first in the shop");
    } catch (e) { toast.error(errMsg(e)); }
    setUploading(false);
  };
  const moveCustom = (i, dir) => {
    const next = [...(f.custom_images || [])];
    const j = i + dir;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j], next[i]];
    up("custom_images", next);
  };
  const save = async () => {
    const price_cents = Math.round(parseFloat(f.price) * 100);
    if (!f.name || !price_cents || price_cents < 50) return toast.error("Name and a price of at least 0.50 are required");
    const size_stock = Object.fromEntries(f.sizes.map((s) => [s, parseInt(f.size_stock[s]) || 0]));
    const keys = comboKeys(f.sizes, f.colors);
    const variant_map = Object.fromEntries(Object.entries(f.variant_map || {}).filter(([k, v]) => v && keys.includes(k)));
    const body = { ...f, size_stock, variant_map, price_cents, compare_at_cents: f.compare ? Math.round(parseFloat(f.compare) * 100) : null, stock: parseInt(f.stock) || 0,
      tags: f.tags.split(",").map((t) => t.trim()).filter(Boolean) };
    setBusy(true);
    const goingLive = body.status === "active" && (!effective?.id || effective.status !== "active");
    const liveEdit = body.status === "active" && effective?.id && productCopy(body) !== productCopy({ ...effective, tags: effective.tags || [] });
    if ((goingLive || liveEdit) && !(await brandCheck("product", body.name, productCopy(body), effective?.id))) { setBusy(false); return; }
    if (!effective?.id && lastCheck.current) body.brand_check = lastCheck.current;
    try {
      if (!effective?.id) {
        const { data } = await adminApi.post("/products", body);
        setCreated(data); setF(toForm(data)); onSaved();
        toast.success("Product created — now upload custom images below, then save");
      } else {
        await adminApi.put(`/products/${effective.id}`, body);
        toast.success("Product saved"); onSaved(); onClose();
      }
    } catch (e) { toast.error(errMsg(e)); }
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto border-[var(--line)] bg-[#0B0B0E]" data-testid="product-form-dialog">
        <DialogHeader><DialogTitle className="font-heading text-2xl font-black uppercase">{effective?.id ? "Edit product" : "New product"}</DialogTitle></DialogHeader>
        {brandDialog}
        <ArtworkPreview />
        <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--volt)]/40 bg-[var(--volt)]/5 p-3 font-mono text-[11px] text-[var(--ink2)]" data-testid="product-form-source">
          <span>{f.source?.provider && f.source.provider !== "manual" ? <>Designed in <b className="uppercase text-volt">{f.source.provider}</b> · images and variants come from there</> : effective?.id ? "Manual product — your custom images are the shop images" : "Manual product — fill in the details, create it, then upload custom images"}</span>
          {f.source?.provider && f.source.provider !== "printdoors" && <Btn variant="ghost" onClick={resync} disabled={syncing} data-testid="product-form-resync">{syncing ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />} Re-sync</Btn>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="Name"><input className={inputCls} value={f.name} onChange={(e) => up("name", e.target.value)} data-testid="product-form-name-input" /></Field></div>
          <div className="sm:col-span-2"><Field label="Description"><textarea rows={4} className={inputCls} value={f.description} onChange={(e) => up("description", e.target.value)} data-testid="product-form-description-input" /></Field></div>
          {freeAI && (
            <section className="space-y-3 border border-[var(--line)] p-3 sm:col-span-2" aria-label="AI listing draft">
              <Field label="Draft listing copy with AI" hint="Only this brief, the name and the description are sent to Groq. Don’t include private information.">
                <textarea rows={2} maxLength={600} className={inputCls} value={brief}
                  placeholder="Make it minimal and premium. Keep the facts the same."
                  onChange={(e) => { setBrief(e.target.value); setSuggestion(null); }} />
              </Field>
              <Btn variant="ghost" disabled={drafting || !f.name.trim() || !brief.trim()} onClick={requestListingDraft}>
                {drafting ? "Drafting…" : "Preview AI draft"}
              </Btn>
              {suggestion && (
                <div className="space-y-2" aria-live="polite">
                  <p className="font-mono text-sm">{suggestion.name}</p>
                  <p className="whitespace-pre-wrap font-mono text-xs">{suggestion.description}</p>
                  <Btn variant="ghost" onClick={() => {
                    setF((current) => ({ ...current, name: suggestion.name, description: suggestion.description }));
                    setSuggestion(null);
                  }}>Use draft in form</Btn>
                  <p className="font-mono text-xs text-[var(--ink2)]">Review and save the product separately. Nothing has changed yet.</p>
                </div>
              )}
            </section>
          )}
          <Field label="Price"><input type="number" step="0.01" className={inputCls} value={f.price} onChange={(e) => up("price", e.target.value)} data-testid="product-form-price-input" /></Field>
          <Field label="Compare-at price" hint="Optional, shows a strikethrough"><input type="number" step="0.01" className={inputCls} value={f.compare} onChange={(e) => up("compare", e.target.value)} data-testid="product-form-compare-input" /></Field>
          <Field label="Stock" hint={f.sizes.length ? "Total of all sizes — set stock per size below" : ""}>
            <input type="number" className={inputCls} disabled={f.sizes.length > 0} value={f.sizes.length ? f.sizes.reduce((a, s) => a + (parseInt(f.size_stock[s]) || 0), 0) : f.stock} onChange={(e) => up("stock", e.target.value)} data-testid="product-form-stock-input" />
          </Field>
          <Field label="Section" hint="Heritage is the current range; Collections for later drops">
            <select className={inputCls} value={f.section || DEFAULT_SECTION} onChange={(e) => up("section", e.target.value)} data-testid="product-form-section-select">
              {SECTIONS.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </Field>
          <Field label="Category">
            <select className={inputCls} value={f.category} onChange={(e) => up("category", e.target.value)} data-testid="product-form-category-select">
              {CATEGORIES.map((name) => <option key={name} value={name}>{name}</option>)}
            </select>
          </Field>
          <Field label="Drop label" hint="e.g. DROP 01, NEW, LIMITED"><input className={inputCls} value={f.drop_label} onChange={(e) => up("drop_label", e.target.value)} data-testid="product-form-drop-input" /></Field>
          <Field label="Tags (comma separated)"><input className={inputCls} value={f.tags} onChange={(e) => up("tags", e.target.value)} data-testid="product-form-tags-input" /></Field>
          <Field label="Materials"><input className={inputCls} value={f.materials} onChange={(e) => up("materials", e.target.value)} data-testid="product-form-materials-input" /></Field>
          <Field label="Fit notes"><input className={inputCls} value={f.fit_notes} onChange={(e) => up("fit_notes", e.target.value)} data-testid="product-form-fit-input" /></Field>
          <div className="sm:col-span-2">
            <Field label="Sizes">
              <div className="flex flex-wrap gap-2">
                {f.sizes.map((s) => <button key={s} type="button" onClick={() => up("sizes", f.sizes.filter((x) => x !== s))} className="flex items-center gap-1 border border-[var(--line)] px-2 py-1 font-mono text-xs hover:border-[var(--accent)]">{s} <X size={10} /></button>)}
                <input value={sizeIn} onChange={(e) => setSizeIn(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && sizeIn) { e.preventDefault(); up("sizes", [...f.sizes, sizeIn.toUpperCase()]); setSizeIn(""); } }}
                  placeholder="Add + Enter" className="w-28 border border-[var(--line)] bg-transparent px-2 py-1 font-mono text-xs outline-none" data-testid="product-form-size-input" />
              </div>
            </Field>
            {f.sizes.length > 0 && (
              <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6" data-testid="product-form-size-stock">
                {f.sizes.map((s) => (
                  <label key={s} className={`border p-2 ${(parseInt(f.size_stock[s]) || 0) === 0 ? "border-dashed border-[var(--accent)]" : "border-[var(--line)]"}`}>
                    <span className="block font-mono text-[10px] uppercase text-[var(--ink2)]">{s} {(parseInt(f.size_stock[s]) || 0) === 0 && <span className="text-accent">· sold out</span>}</span>
                    <input type="number" min="0" value={f.size_stock[s] ?? 0} onChange={(e) => up("size_stock", { ...f.size_stock, [s]: e.target.value })}
                      className="w-full bg-transparent font-mono text-sm outline-none" data-testid={`product-form-size-stock-${s}`} />
                  </label>
                ))}
              </div>
            )}
          </div>
          <label className="flex items-center gap-3 font-mono text-xs uppercase sm:col-span-2"><Switch checked={!!f.no_size} onCheckedChange={(v) => up("no_size", v)} data-testid="product-form-no-size-switch" /> No size (cup, blanket, bag…)</label>
          <div className="sm:col-span-2">
            <Field label="Colours">
              <div className="flex flex-wrap items-center gap-2">
                {f.colors.map((c) => <button key={c.name} type="button" onClick={() => up("colors", f.colors.filter((x) => x.name !== c.name))} className="flex items-center gap-2 border border-[var(--line)] px-2 py-1 font-mono text-xs"><span className="h-3 w-3" style={{ background: c.hex }} />{c.name} <X size={10} /></button>)}
                <input value={color.name} onChange={(e) => setColor({ ...color, name: e.target.value })} placeholder="Name" className="w-24 border border-[var(--line)] bg-transparent px-2 py-1 font-mono text-xs outline-none" data-testid="product-form-color-name-input" />
                <input type="color" value={color.hex} onChange={(e) => setColor({ ...color, hex: e.target.value })} className="h-7 w-10 bg-transparent" data-testid="product-form-color-hex-input" />
                <button type="button" onClick={() => { if (color.name) { up("colors", [...f.colors, color]); setColor({ name: "", hex: "#111111" }); } }} className="border border-[var(--line)] px-2 py-1 font-mono text-xs hover:border-white" data-testid="product-form-add-color-button">Add</button>
              </div>
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Custom images (shown first in the shop)" hint="Upload your own mockups/designs. They override the order — supplier images follow. Re-sync never removes these.">
              <div className="flex flex-wrap gap-3" data-testid="product-form-custom-images">
                {(f.custom_images || []).map((im, i) => (
                  <figure key={im} className="relative">
                    <img src={mediaUrl(im)} alt="" className="h-28 w-24 border border-[var(--volt)] object-cover" />
                    {i === 0 && <figcaption className="absolute left-0 top-0 bg-accent px-1 font-mono text-[9px] font-bold uppercase text-[#08080A]">Main</figcaption>}
                    <div className="mt-1 flex justify-between">
                      <button type="button" aria-label="Move image earlier" disabled={i === 0} onClick={() => moveCustom(i, -1)} className="border border-[var(--line)] px-1 py-0.5 disabled:opacity-30" data-testid={`custom-image-left-${i}`}><ArrowLeft size={11} /></button>
                      <button type="button" aria-label="Remove custom image" onClick={() => up("custom_images", f.custom_images.filter((x) => x !== im))} className="border border-[var(--line)] px-1 py-0.5 hover:border-[var(--accent)]" data-testid={`custom-image-remove-${i}`}><Trash2 size={11} /></button>
                      <button type="button" aria-label="Move image later" disabled={i === f.custom_images.length - 1} onClick={() => moveCustom(i, 1)} className="border border-[var(--line)] px-1 py-0.5 disabled:opacity-30" data-testid={`custom-image-right-${i}`}><ArrowRight size={11} /></button>
                    </div>
                  </figure>
                ))}
                <label className="flex h-28 w-24 cursor-pointer flex-col items-center justify-center gap-2 border border-dashed border-[var(--line)] font-mono text-[10px] uppercase hover:border-[var(--volt)]" data-testid="custom-image-upload-label">
                  {uploading ? <Loader2 size={16} className="animate-spin" /> : <Upload size={16} />} Upload
                  <input type="file" multiple hidden accept=".jpg,.jpeg,.png,.gif,.webp" disabled={uploading || !effective?.id}
                    onChange={(e) => { uploadCustom(e.target.files); e.target.value = ""; }} data-testid="custom-image-upload-input" />
                </label>
              </div>
              <p className="mt-2 font-mono text-[11px] text-[var(--muted-ink)]">{effective?.id ? "Reorder/remove takes effect when you save the product. Uploads apply immediately." : "Create the product first (Save below), then upload images here."}</p>
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="Supplier images (from the print store)">
              <div className="flex flex-wrap gap-3" data-testid="product-form-images">
                {f.images.map((im) => <img key={im} src={mediaUrl(im)} alt="" className="h-28 w-24 border border-[var(--line)] object-cover" />)}
                {!f.images.length && <p className="font-mono text-[11px] text-[var(--muted-ink)]">No supplier images yet — add mockups in your print store and re-sync.</p>}
              </div>
            </Field>
          </div>
          {f.supplier === "merchize" && (
            <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
              <Field label="Merchize print file — front (link)"><input className={inputCls} value={f.print_files.front || ""} onChange={(e) => up("print_files", { ...f.print_files, front: e.target.value.trim() })} placeholder="https://…" data-testid="product-form-print-front" /></Field>
              <Field label="Merchize print file — back (link)"><input className={inputCls} value={f.print_files.back || ""} onChange={(e) => up("print_files", { ...f.print_files, back: e.target.value.trim() })} placeholder="https://…" data-testid="product-form-print-back" /></Field>
            </div>
          )}
          {f.supplier && f.pod_variants?.length > 0 && (
            <div className="border border-[var(--line)] p-3 sm:col-span-2">
              <PodVariantMap provider={f.supplier} variants={f.pod_variants} sizes={f.sizes} colors={f.colors} value={f.variant_map || {}} onChange={(v) => up("variant_map", v)} />
            </div>
          )}
          <Field label="Status">
            <select className={inputCls} value={f.status} onChange={(e) => up("status", e.target.value)} data-testid="product-form-status-select">
              <option value="draft">Draft (hidden)</option><option value="active">Live on store</option>
            </select>
          </Field>
          <label className="flex items-center gap-3 pt-6 font-mono text-xs uppercase"><Switch checked={f.featured} onCheckedChange={(v) => up("featured", v)} data-testid="product-form-featured-switch" /> Featured (hero tile)</label>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <Btn variant="ghost" onClick={onClose} data-testid="product-form-cancel-button">Cancel</Btn>
          <Btn onClick={save} disabled={busy} data-testid="product-form-save-button">{busy ? <Loader2 size={14} className="animate-spin" /> : null} {effective?.id ? "Save product" : "Create product"}</Btn>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteButton({ onConfirm, testid }) {
  const [arm, setArm] = useState(false);
  return (
    <button onClick={() => (arm ? onConfirm() : setArm(true))} onMouseLeave={() => setArm(false)} data-testid={testid}
      className={`flex items-center gap-1 border px-2 py-1.5 font-mono text-[10px] uppercase transition-colors ${arm ? "border-[var(--accent)] bg-accent text-[#08080A]" : "border-[var(--line)] hover:border-[var(--accent)]"}`}>
      <Trash2 size={12} /> {arm ? "Confirm" : ""}
    </button>
  );
}
