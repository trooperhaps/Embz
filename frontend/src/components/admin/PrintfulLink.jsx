import { Link2 } from "lucide-react";
import { inputCls } from "@/components/admin/kit";

export const comboKeys = (sizes, colors) => {
  const ss = sizes.length ? sizes : [""];
  const cs = colors.length ? colors.map((c) => c.name) : [""];
  return ss.flatMap((s) => cs.map((c) => `${s}|${c}`));
};
const comboLabel = (k) => k.split("|").filter(Boolean).join(" / ") || "One size";
const vLabel = (v) => [v.size, v.color].filter(Boolean).join(" / ") || "Default";

export function PodVariantMap({ provider, variants, sizes, colors, value, onChange }) {
  const keys = comboKeys(sizes, colors);
  const linked = keys.filter((k) => value[k]).length;
  return (
    <div className="space-y-2" data-testid="pod-variant-map">
      <p className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-widest text-[var(--ink2)]">
        <Link2 size={12} /> {linked}/{keys.length} size + colour combos linked to {provider} — unlinked combos can't be fulfilled
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {keys.map((k) => (
          <label key={k} className="flex items-center gap-2 font-mono text-xs">
            <span className={`w-28 truncate uppercase ${value[k] ? "" : "text-accent"}`}>{comboLabel(k)}</span>
            <select className={inputCls} value={value[k] || ""} onChange={(e) => onChange({ ...value, [k]: e.target.value })} data-testid={`pod-variant-${k}`}>
              <option value="">Not linked</option>
              {(variants || []).map((v) => <option key={v.id} value={v.id}>{vLabel(v)}{v.cost_cents ? ` · cost ${(v.cost_cents / 100).toFixed(2)}` : ""}</option>)}
            </select>
          </label>
        ))}
      </div>
    </div>
  );
}
