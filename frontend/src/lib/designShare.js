export const DESIGN_ACCEPT = ".jpg,.jpeg,.png,.webp,.txt,.md,.csv,.json,image/jpeg,image/png,image/webp,text/plain,text/csv,application/json";
const INBOX = "embz-design-inbox-v1";
const IMAGE = /\.(?:jpe?g|png|webp)$/i;
const TEXT = /\.(?:txt|md|csv|json)$/i;
const MAX_FILE = 12 * 1024 * 1024;
const SHARE = /^#design-share=([0-9a-f-]{36}|format|size|unavailable)$/;

export function designShareId(hash) {
  return SHARE.exec(hash)?.[1] || "";
}

export async function takeDesignShare(id) {
  if (id === "format") throw new Error("Share one JPG, PNG, WebP, TXT, Markdown, CSV or JSON file.");
  if (id === "size") throw new Error("Choose a non-empty file up to 12 MB.");
  if (id === "unavailable" || !("caches" in window)) throw new Error("Couldn’t receive the share. Use Add reference or brief instead.");
  const cache = await caches.open(INBOX);
  const key = new URL("/admin/design-share/inbox/" + id, window.location.origin);
  const item = await cache.match(key);
  if (!item) throw new Error("This share is no longer available. Share the file again or select it below.");
  if (Date.now() >= Number(item.headers.get("X-EMBZ-Expires"))) {
    await cache.delete(key);
    throw new Error("This share expired. Share the file again or select it below.");
  }
  const file = new File([await item.blob()], decodeURIComponent(item.headers.get("X-EMBZ-Name") || ""));
  return { file, clear: () => cache.delete(key) };
}

export async function readDesignInput(file) {
  if (!file?.size || file.size > MAX_FILE) throw new Error("Choose a non-empty file up to 12 MB.");
  if (TEXT.test(file.name)) {
    const bytes = await file.slice(0, 8192).arrayBuffer();
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes, { stream: file.size > 8192 });
    if ([...raw].some(char => char.charCodeAt(0) < 32 && !["\n", "\r", "\t"].includes(char))) {
      throw new Error("Use a readable UTF-8 text brief.");
    }
    const text = raw.trim();
    if (!text) throw new Error("That brief has no readable text.");
    return { excerpt: text.slice(0, 1200), shortened: text.length > 1200 || file.size > 8192 };
  }
  if (!IMAGE.test(file.name)) throw new Error("Use JPG, PNG or WebP for artwork, or TXT, Markdown, CSV or JSON for a brief.");
  const bytes = new Uint8Array(await file.slice(0,12).arrayBuffer());
  const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b);
  const webp = String.fromCharCode(...bytes.slice(0,4)) === "RIFF" && String.fromCharCode(...bytes.slice(8,12)) === "WEBP";
  const mime = jpeg ? "image/jpeg" : png ? "image/png" : webp ? "image/webp" : "";
  if (!mime) throw new Error("That file isn’t a valid JPG, PNG or WebP image.");
  const bitmap = await createImageBitmap(file.slice(0, file.size, mime));
  try {
    if (file.size <= 1024 * 1024 && bitmap.width * bitmap.height <= 12_000_000) {
      return { reference: new File([file], file.name, { type: mime }) };
    }
    const canvas = document.createElement("canvas");
    const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height));
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.82));
    if (!blob || blob.size > 1024 * 1024) throw new Error("That image couldn’t be resized. Try a smaller export.");
    return { reference: new File([blob], "design-reference.jpg", { type: "image/jpeg" }), resized: true };
  } finally { bitmap.close(); }
}
