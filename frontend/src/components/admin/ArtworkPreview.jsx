import { useEffect, useState } from "react";
import { toast } from "sonner";
import { adminApi } from "@/lib/api";
import { Btn, Field, inputCls } from "@/components/admin/kit";

export function ArtworkPreview() {
  const [available, setAvailable] = useState(false);
  const [brief, setBrief] = useState("");
  const [reference, setReference] = useState(null);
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

  const generate = async () => {
    if (!brief.trim() || busy) return;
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

  if (!available) return null;
  const ext = image?.type === "image/jpeg" ? "jpg" : image?.type === "image/webp" ? "webp" : "png";
  return (
    <details className="mb-4 border border-[var(--line)] bg-[#0B0B0E] p-3">
      <summary className="cursor-pointer font-mono text-sm uppercase">Design artwork · FLUX</summary>
      <div className="mt-3 space-y-3">
        <Field label="Artwork brief" hint="Describe your design and placement. Don’t include customer details.">
          <textarea value={brief} maxLength={1600} rows={3} className={inputCls}
            placeholder="Bold single-colour back print, sharp lines, no mockup or watermark"
            onChange={(e) => setBrief(e.target.value)} />
        </Field>
        <Field label="Optional image to edit" hint="PNG, JPEG or WebP, up to 1 MB. Choose artwork you can share with Cloudflare.">
          <input type="file" accept="image/png,image/jpeg,image/webp" className={inputCls}
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file && file.size > 1024 * 1024) {
                e.target.value = "";
                setReference(null);
                toast.error("Choose an image smaller than 1 MB.");
              } else setReference(file ?? null);
            }} />
        </Field>
        <Btn variant="ghost" disabled={busy || !brief.trim()} onClick={generate}>
          {busy ? "Generating…" : "Generate preview"}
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
