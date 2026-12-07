import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { toast } from "sonner";
import { adminApi } from "@/lib/api";
import { Btn, Field, inputCls } from "@/components/admin/kit";

import { DESIGN_ACCEPT, designShareId, readDesignInput, takeDesignShare } from "@/lib/designShare";

export function ArtworkPreview() {
  const { pathname, hash } = useLocation();
  const incoming = pathname === "/admin/ai" ? designShareId(hash) : "";
  const details = useRef(null);
  const input = useRef(null);
  const [fileNote, setFileNote] = useState("");
  const [reading, setReading] = useState(false);
  const [available, setAvailable] = useState(false);
  const [brief, setBrief] = useState("");
  const [reference, setReference] = useState(null);
  const [referenceUrl, setReferenceUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [image, setImage] = useState(null);
  const [url, setUrl] = useState("");
  useEffect(() => {
    let active = true;
    adminApi.get("/ai/artwork-preview").then(({ data }) => {
      if (active) setAvailable(data.enabled === true);
    }).catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!image) { setUrl(""); return; }
    const next = URL.createObjectURL(image);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [image]);

  useEffect(() => {
    if (!reference) { setReferenceUrl(""); return; }
    const local = URL.createObjectURL(reference);
    setReferenceUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [reference]);
  useEffect(() => {
    if (!incoming) return;
    let current = true;
    if (details.current) details.current.open = true;
    setReading(true);
    (async () => {
      let shared;
      try {
        shared = await takeDesignShare(incoming);
        const result = await readDesignInput(shared.file);
        if (!current) return;
        if (result.excerpt) setBrief(result.excerpt);
        setReference(result.reference || null);
        setFileNote(shared.file.name + (result.shortened ? " (first 1,200 characters)" : result.resized ? " (resized for FLUX)" : ""));
        if (typeof shared.clear === "function") await shared.clear();
      } catch (error) {
        if (current) toast.error(error.message || "Couldn’t read the shared file.");
      } finally {
        if (current) {
          setReading(false);
          // No filenames or file contents in the route. Remove the consumed receipt ID.
          if (window.location.hash === hash) window.history.replaceState(window.history.state, "", pathname + window.location.search);
        }
      }
    })();
    return () => { current = false; };
  }, [hash, incoming, pathname]);

  const selectFile = async (file) => {
    if (!file) return;
    setReading(true);
    try {
      const result = await readDesignInput(file);
      if (result.excerpt) setBrief(result.excerpt);
      setReference(result.reference || null);
      setFileNote(file.name + (result.shortened ? " (first 1,200 characters)" : result.resized ? " (resized for FLUX)" : ""));
    } catch (error) {
      toast.error(error.message || "Couldn’t read the file.");
    } finally {
      if (input.current) input.current.value = "";
      setReading(false);
    }
  };

  const generate = async () => {
    if (!available || !brief.trim() || busy || reading) return;
    setBusy(true);
    const form = new FormData();
    form.append("prompt", brief.trim());
    if (reference) form.append("reference", reference);
    try {
      const { data } = await adminApi.post("/ai/artwork-preview", form, { responseType: "blob" });
      if (!["image/png", "image/jpeg", "image/webp"].includes(data?.type)) {
        throw new Error("Unexpected image type");
      }
      setImage(data);
    } catch (err) {
      let message = "Couldn’t generate a preview. Try again or use ChatGPT.";
      try {
        const body = JSON.parse(await err.response?.data?.text());
        if (typeof body.detail === "string") message = body.detail;
      } catch {}
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  if (!available && !incoming && pathname !== "/admin/ai") return null;
  const ext = image?.type === "image/jpeg" ? "jpg" : image?.type === "image/webp" ? "webp" : "png";
  return (
    <details ref={details} className="mb-4 border border-[var(--line)] bg-[#0B0B0E] p-3">
      <summary className="cursor-pointer font-mono text-sm uppercase">Design artwork · FLUX</summary>
      <div className="mt-3 space-y-3">
        <Field label="Artwork brief" hint="Describe your design and placement. Don’t include customer details.">
          <textarea value={brief} maxLength={1600} rows={3} className={inputCls}
            placeholder="Bold single-colour back print, sharp lines, no mockup or watermark"
            onChange={(e) => setBrief(e.target.value)} />
        </Field>
        <Field label="Add reference or brief" hint="JPG, PNG, WebP, TXT, Markdown, CSV or JSON, up to 12 MB. Review it here first.">
          <input ref={input} type="file" accept={DESIGN_ACCEPT} className={inputCls}
            disabled={reading || busy} onChange={(e) => selectFile(e.target.files?.[0])} />
        </Field>
        <p className="font-mono text-xs text-[var(--ink2)]">
          Android: Install EMBZ Design in Chrome, then use Share → EMBZ Design from your Gallery or Files app.
          Only tap Generate if you want to send the brief and selected image to Cloudflare.
        </p>
        {fileNote && <p role="status" className="break-all font-mono text-xs">
          Ready for review: {fileNote}{reference && <>{" "}<button type="button" className="underline"
            onClick={() => { setReference(null); setFileNote(""); }}>Remove image</button></>}
        </p>}
        {referenceUrl && <img src={referenceUrl} alt="Selected design reference"
          className="max-h-48 max-w-full object-contain" />}
        {!available && <p role="status" className="font-mono text-xs">Image generation isn’t enabled on this deployment.</p>}
        <Btn variant="ghost" disabled={!available || busy || reading || !brief.trim()} onClick={generate}>
          {busy ? "Generating…" : reading ? "Reading file…" : "Generate preview"}
        </Btn>
        <a href="https://chatgpt.com/" target="_blank" rel="noreferrer"
          className="ml-3 font-mono text-xs underline">Use ChatGPT instead</a>
        {url && <div className="space-y-2">
          <img src={url} alt="Generated artwork preview" className="max-h-96 max-w-full object-contain" />
          <a href={url} download={`embz-artwork-preview.${ext}`} className="font-mono text-xs underline">Download preview</a>
          <p className="font-mono text-xs text-[var(--ink2)]">Preview only. Check print size and your supplier’s requirements before uploading. Nothing has been published.</p>
        </div>}
      </div>
    </details>
  );
}
