import { useCallback, useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Eye, EyeOff, Pencil } from "lucide-react";
import { BrandBadge, brandNeedsAttention, productCopy, useBrandCheck } from "@/components/admin/BrandCheck";
import { BrandFixButton } from "@/components/admin/BrandFix";
import { PodImportButton } from "@/components/admin/PodImport";
import { toast } from "sonner";
import { adminApi, errMsg, mediaUrl, money } from "@/lib/api";
import { useStore } from "@/context/StoreContext";
import { PageTitle } from "@/components/admin/kit";
import { DeleteButton, ProductForm } from "@/components/admin/ProductForm";

export default function ProductsAdmin() {
  const { settings } = useStore();
  const [items, setItems] = useState(null);
  const [edit, setEdit] = useState(null);
  const [open, setOpen] = useState(false);
  const load = useCallback(() => adminApi.get("/products").then((r) => setItems(r.data)), []);
  useEffect(() => { load(); }, [load]);
  const cur = settings?.commerce?.currency;

  const [brandCheck, brandDialog] = useBrandCheck();
  const [attention, setAttention] = useState(false);
  const toggle = async (p) => {
    if (p.status !== "active" && !(await brandCheck("product", p.name, productCopy(p), p.id))) { load(); return; }
    try { await adminApi.put(`/products/${p.id}`, { ...p, status: p.status === "active" ? "draft" : "active" }); load(); } catch (e) { toast.error(errMsg(e)); }
  };
  const remove = async (p) => { await adminApi.delete(`/products/${p.id}`); toast.success("Product archived"); load(); };
  const [assigning, setAssigning] = useState(false);
  const assignHeritage = async () => {
    setAssigning(true);
    try {
      const { data } = await adminApi.post("/products/assign-heritage");
      toast.success(`${data.matched} products in Heritage (${data.updated} updated)`);
      load();
    } catch (e) { toast.error(errMsg(e)); }
    setAssigning(false);
  };

  return (
    <div data-testid="admin-products-page">
      <PageTitle eyebrow="// Catalog" title="Products">
        <button onClick={() => { setEdit(null); setOpen(true); }} className="border border-[var(--accent)] px-3 py-1.5 font-mono text-[11px] font-bold uppercase hover:bg-[var(--accent)] hover:text-[#08080A]" data-testid="admin-product-new-button">+ New product</button>
        <button onClick={assignHeritage} disabled={assigning} className="border border-[var(--line)] px-3 py-1.5 font-mono text-[11px] font-bold uppercase hover:border-white disabled:opacity-50" data-testid="admin-assign-heritage-button">{assigning ? "Assigning…" : "Assign all to Heritage"}</button>
        <BrandFixButton count={(items || []).filter((p) => p.brand_check?.score < 60).length} onDone={load} />
        <PodImportButton onDone={load} />
      </PageTitle>
      {items?.length > 0 && (
        <label className="mb-4 flex w-fit items-center gap-2 font-mono text-[11px] uppercase text-[var(--ink2)]" data-testid="products-attention-filter">
          <input type="checkbox" checked={attention} onChange={(e) => setAttention(e.target.checked)} className="accent-[var(--accent)]" />
          Only show listings needing brand attention ({items.filter(brandNeedsAttention).length})
        </label>
      )}
      {items?.length === 0 && <p className="border border-dashed border-[var(--line)] p-10 text-center font-mono text-sm text-[var(--muted-ink)]" data-testid="products-empty">No products yet. Create one manually with + New product, or import from your print store.</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {items?.filter((p) => !attention || brandNeedsAttention(p)).map((p, i) => (
          <motion.div key={p.id} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }}
            className="group border border-[var(--line)] bg-[#0F0F13] transition-colors hover:border-[var(--accent)]" data-testid={`admin-product-${p.id}`}>
            <div className="relative aspect-[4/3] overflow-hidden bg-[var(--card)]">
              {(p.custom_images?.[0] || p.images?.[0]) ? <img src={mediaUrl(p.custom_images?.[0] || p.images[0])} alt={p.name} className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" /> : <div className="grid-lines h-full" />}
              <span className={`absolute left-2 top-2 px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${p.status === "active" ? "bg-[var(--acid)] text-[#08080A]" : "bg-[var(--line)]"}`}>{p.status === "active" ? "Live" : "Draft"}</span>
              {p.needs_price && <span className="absolute bottom-2 left-2 bg-[var(--gold)] px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-[#08080A]" data-testid={`admin-product-needs-price-${p.id}`}>Price review needed</span>}
              {p.source?.provider && <span className="absolute right-2 top-2 bg-[var(--volt)] px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-[#08080A]" data-testid={`admin-product-source-${p.id}`}>{p.source.provider}</span>}
            </div>
            <div className="space-y-3 p-4">
              <div className="flex justify-between gap-2"><p className="font-heading font-black uppercase">{p.name}</p><p className="font-mono text-sm">{money(p.price_cents, cur)}</p></div>
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-[11px] uppercase text-[var(--muted-ink)]">Stock {p.stock} · {p.section || "Heritage"} · {p.category}</p>
                <BrandBadge p={p} onCheck={async () => { await brandCheck("product", p.name, productCopy(p), p.id); load(); }} />
              </div>
              <div className="flex gap-2">
                <button onClick={() => { setEdit(p); setOpen(true); }} className="flex items-center gap-1 border border-[var(--line)] px-2 py-1.5 font-mono text-[10px] uppercase hover:border-white" data-testid={`admin-product-edit-${p.id}`}><Pencil size={12} /> Edit</button>
                <button onClick={() => toggle(p)} className="flex items-center gap-1 border border-[var(--line)] px-2 py-1.5 font-mono text-[10px] uppercase hover:border-white" data-testid={`admin-product-toggle-${p.id}`}>{p.status === "active" ? <><EyeOff size={12} /> Hide</> : <><Eye size={12} /> Publish</>}</button>
                <DeleteButton onConfirm={() => remove(p)} testid={`admin-product-delete-${p.id}`} />
              </div>
            </div>
          </motion.div>
        ))}
      </div>
      {brandDialog}
      {open && <ProductForm key={edit?.id || "new"} open={open} onClose={() => setOpen(false)} initial={edit} onSaved={load} defaultSizes={settings?.commerce?.default_sizes} />}
    </div>
  );
}
