import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { adminApi, errMsg } from "@/lib/api";

export function PageTitle({ eyebrow, title, children }) {
  return (
    <div className="mb-8 flex flex-col gap-4 border-b border-[var(--line)] pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-accent">{eyebrow}</p>
        <h1 className="font-heading text-3xl font-black uppercase tracking-tight sm:text-4xl">{title}</h1>
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

export function Panel({ title, right, children, className = "", testid }) {
  return (
    <div className={`border border-[var(--line)] bg-[#0F0F13] ${className}`} data-testid={testid}>
      {title && (
        <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-3">
          <p className="font-mono text-[11px] uppercase tracking-[0.2em] text-[var(--ink2)]">{title}</p>
          {right}
        </div>
      )}
      <div className="p-5">{children}</div>
    </div>
  );
}

export function Btn({ children, variant = "primary", className = "", ...rest }) {
  const styles = {
    primary: "bg-accent text-[#08080A] hover:bg-white",
    ghost: "border border-[var(--line)] text-white hover:border-white",
    white: "bg-white text-[#08080A] hover:bg-accent",
  };
  return (
    <button {...rest} className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 font-mono text-[11px] font-bold uppercase tracking-widest transition-[background-color,border-color,transform] active:scale-95 disabled:opacity-50 ${styles[variant]} ${className}`}>
      {children}
    </button>
  );
}

export const inputCls = "w-full border border-[var(--line)] bg-[#0B0B0E] px-3 py-2.5 font-mono text-sm text-white outline-none transition-colors placeholder:text-[var(--muted-ink)] focus:border-[var(--accent)]";

export function Field({ label, hint, children }) {
  return (
    <label className="block space-y-1.5">
      <span className="font-mono text-[10px] uppercase tracking-[0.2em] text-[var(--ink2)]">{label}</span>
      {children}
      {hint && <span className="block font-mono text-[10px] text-[var(--muted-ink)]">{hint}</span>}
    </label>
  );
}

export function Markdown({ text }) {
  return <div className="prose-ai"><ReactMarkdown remarkPlugins={[remarkGfm]}>{text}</ReactMarkdown></div>;
}

export function useAdminSettings() {
  const [s, setS] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { adminApi.get("/settings").then((r) => setS(r.data)).catch((e) => toast.error(errMsg(e))); }, []);
  const set = useCallback((section, key, value) => setS((p) => ({ ...p, [section]: key === null ? value : { ...p[section], [key]: value } })), []);
  const save = async () => {
    setSaving(true);
    try {
      const { data } = await adminApi.put("/settings", s);
      setS(data);
      toast.success("Settings saved — live on the store");
    } catch (e) { toast.error(errMsg(e)); }
    setSaving(false);
  };
  return { s, setS, set, save, saving };
}
