import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, FileText, Image as ImageIcon, Loader2, Paperclip, RotateCw, Send, X } from "lucide-react";
import { adminApi, errMsg, getToken, API } from "@/lib/api";

const ACCEPT = ".jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.txt,.csv";
const IMG = ["jpg", "jpeg", "png", "webp"];
const DOC = ["pdf", "doc", "docx", "txt", "csv"];
const MB = 1024 * 1024;
const MAX = 5;
export const fmtSize = (b) => (b >= MB ? `${(b / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function precheck(f) {
  const ext = (f.name.split(".").pop() || "").toLowerCase();
  if (![...IMG, ...DOC].includes(ext)) return "Unsupported file type";
  if (IMG.includes(ext) && f.size > 10 * MB) return "Too large — images up to 10 MB";
  if (DOC.includes(ext) && f.size > 20 * MB) return "Too large — documents up to 20 MB";
  return null;
}

export function AuthImage({ url, alt, className }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let u = "";
    fetch(`${API.replace(/\/api$/, "")}${url}`, { headers: { "X-Admin-Token": getToken() || "" } })
      .then((r) => r.blob()).then((b) => { u = URL.createObjectURL(b); setSrc(u); }).catch(() => {});
    return () => u && URL.revokeObjectURL(u);
  }, [url]);
  return src ? <img src={src} alt={alt} className={className} /> : <div className={`${className} animate-pulse bg-[var(--card)]`} />;
}

export function openFile(url) {
  fetch(`${API.replace(/\/api$/, "")}${url}`, { headers: { "X-Admin-Token": getToken() || "" } })
    .then((r) => r.blob()).then((b) => window.open(URL.createObjectURL(b), "_blank"));
}

function Chip({ a, onRemove, onRetry }) {
  const isImg = a.file ? a.file.type.startsWith("image/") : a.meta?.type === "image";
  return (
    <motion.div layout initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.8 }}
      className={`relative flex max-w-[240px] items-center gap-2 overflow-hidden border px-2 py-1.5 font-mono text-[11px] ${a.error ? "border-[var(--accent)] text-accent" : "border-[var(--line)] bg-[var(--card)]"}`}
      data-testid={`attachment-chip-${a.key}`}>
      {a.preview ? <img src={a.preview} alt="" className="h-8 w-8 object-cover" /> : isImg ? <ImageIcon size={16} /> : <FileText size={16} className="text-volt" />}
      <div className="min-w-0">
        <p className="truncate text-white">{a.name}</p>
        <p className="text-[10px] uppercase text-[var(--muted-ink)]">{a.error || `${a.name.split(".").pop()} · ${fmtSize(a.size)}`}</p>
      </div>
      {a.error && a.file && !a.fatal && <button onClick={onRetry} className="hover:text-white" data-testid={`attachment-retry-${a.key}`}><RotateCw size={12} /></button>}
      {a.status === "uploading" ? <Loader2 size={12} className="animate-spin" /> : a.error ? <AlertCircle size={12} /> : null}
      <button onClick={onRemove} className="text-[var(--ink2)] hover:text-white" data-testid={`attachment-remove-${a.key}`}><X size={12} /></button>
      {a.status === "uploading" && <div className="absolute bottom-0 left-0 h-0.5 bg-accent transition-[width]" style={{ width: `${a.progress}%` }} />}
    </motion.div>
  );
}

export function ChatComposer({ busy, onSend, initial = "", textOnly = false }) {
  const [text, setText] = useState(initial);
  const [items, setItems] = useState([]);
  const [drag, setDrag] = useState(false);
  const input = useRef(null);
  const patch = (key, p) => setItems((xs) => xs.map((x) => (x.key === key ? { ...x, ...p } : x)));

  const upload = async (it) => {
    patch(it.key, { status: "uploading", progress: 0, error: "" });
    const fd = new FormData(); fd.append("file", it.file);
    try {
      const { data } = await adminApi.post("/chat/upload", fd, { onUploadProgress: (e) => patch(it.key, { progress: Math.round((e.loaded / (e.total || 1)) * 100) }) });
      patch(it.key, { status: "done", meta: data.file });
    } catch (e) { patch(it.key, { status: "error", error: errMsg(e) }); }
  };

  const add = (files) => {
    if (textOnly) return;
    const list = [...files];
    setItems((cur) => {
      const room = MAX - cur.length;
      const next = list.slice(0, Math.max(0, room)).map((f) => {
        const err = precheck(f);
        return { key: Math.random().toString(36).slice(2), file: f, name: f.name, size: f.size, status: err ? "error" : "queued", error: err, fatal: !!err, progress: 0,
          preview: f.type.startsWith("image/") && !err ? URL.createObjectURL(f) : "" };
      });
      if (list.length > room) next.push({ key: "max" + Date.now(), name: `${list.length - room} file(s) skipped`, size: 0, status: "error", error: `Max ${MAX} files per message`, fatal: true });
      next.filter((n) => n.status === "queued").forEach((n) => setTimeout(() => upload(n), 0));
      return [...cur, ...next];
    });
  };

  const uploading = items.some((i) => i.status === "uploading" || i.status === "queued");
  const ready = items.filter((i) => i.status === "done");
  const failed = items.some((i) => i.error);
  const send = async () => {
    if (busy || uploading || failed || (!text.trim() && !ready.length)) return;
    const snapshot = { text, items };
    setText(""); setItems([]);
    const ok = await onSend(snapshot.text.trim(), ready.map((i) => i.meta));
    if (ok === false) { setText(snapshot.text); setItems(snapshot.items); }
    else snapshot.items.forEach((i) => i.preview && URL.revokeObjectURL(i.preview));
  };

  return (
    <div className={`relative border-t border-[var(--line)] p-3 transition-colors ${drag ? "bg-[var(--accent)]/10" : ""}`}
      onDragOver={(e) => { e.preventDefault(); if (!textOnly) setDrag(true); }} onDragLeave={() => setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); add(e.dataTransfer.files); }} data-testid="chat-composer">
      {drag && <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center border-2 border-dashed border-[var(--accent)] font-mono text-xs uppercase tracking-widest text-accent">Drop files to attach</div>}
      <AnimatePresence>{items.length > 0 && <motion.div className="mb-2 flex flex-wrap gap-2" data-testid="attachment-preview">
        {items.map((a) => <Chip key={a.key} a={a} onRemove={() => setItems((xs) => xs.filter((x) => x.key !== a.key))} onRetry={() => upload(a)} />)}
      </motion.div>}</AnimatePresence>
      {failed && <p className="mb-2 font-mono text-[10px] uppercase tracking-widest text-accent" data-testid="attachment-error-hint">Remove or retry the failed file(s) to send</p>}
      <div className="flex items-end gap-2">
        {!textOnly && <button type="button" onClick={() => input.current?.click()} title="Attach" disabled={items.length >= MAX}
          className="group relative flex h-[52px] w-12 flex-shrink-0 items-center justify-center border border-[var(--line)] text-[var(--ink2)] transition-colors hover:border-[var(--accent)] hover:text-accent disabled:opacity-40" data-testid="chat-attach-button">
          <Paperclip size={17} />
          <span className="pointer-events-none absolute -top-7 left-0 whitespace-nowrap bg-white px-2 py-0.5 font-mono text-[10px] uppercase text-[#08080A] opacity-0 transition-opacity group-hover:opacity-100">Attach</span>
        </button>}
        <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} data-testid="chat-file-input" />
        <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); add(f); } }}
          placeholder={textOnly ? "Ask the agent a question…" : "Command the store… drop or paste files to attach"}
          className="w-full flex-1 resize-none border border-[var(--line)] bg-[#0B0B0E] px-3 py-2.5 font-mono text-sm text-white outline-none placeholder:text-[var(--muted-ink)] focus:border-[var(--accent)]" data-testid="ai-chat-input" />
        <button onClick={send} disabled={busy || uploading || failed || (!text.trim() && !ready.length)} title={failed ? "Remove or retry failed files first" : "Send"}
          className="flex h-[52px] w-14 flex-shrink-0 items-center justify-center bg-accent text-[#08080A] transition-colors hover:bg-white disabled:opacity-40" data-testid="ai-chat-send-button">
          {busy || uploading ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
        </button>
      </div>
    </div>
  );
}
