/* Receive Android shares locally. No API calls, navigation caching or background AI. */
const CACHE = "embz-design-inbox-v1";
const LIMIT = 12 * 1024 * 1024;
const TTL = 15 * 60 * 1000;
const TYPES = /\.(?:jpe?g|png|webp|txt|md|csv|json)$/i;

self.addEventListener("activate", event => event.waitUntil(self.clients.claim()));

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "POST" || url.origin !== self.location.origin || url.pathname !== "/admin/design-share") return;
  const redirect = value => Response.redirect(new URL("/admin/ai#design-share=" + value, self.location.origin), 303);
  event.respondWith((async () => {
    try {
      const length = Number(request.headers.get("Content-Length"));
      if (length > LIMIT + 65536) return redirect("size");
      // Cap allocation before parsing multipart, including requests with no Content-Length.
      const reader = request.body.getReader();
      const parts = [];
      let total = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > LIMIT + 65536) { await reader.cancel().catch(() => {}); return redirect("size"); }
        parts.push(value);
      }
      const fields = await new Response(new Blob(parts), { headers: { "Content-Type": request.headers.get("Content-Type") || "" } }).formData();
      const files = fields.getAll("designFile");
      const file = files[0];
      if (files.length !== 1 || !(file instanceof File) || !TYPES.test(file.name)) return redirect("format");
      if (!file.size || file.size > LIMIT) return redirect("size");
      const cache = await caches.open(CACHE);
      const id = crypto.randomUUID();
      const key = new URL("/admin/design-share/inbox/" + id, self.location.origin);
      // Keep just the most recent share. Expired items are never consumed.
      for (const prior of await cache.keys()) await cache.delete(prior);
      await cache.put(key, new Response(file, { headers: {
        "Content-Type": "application/octet-stream",
        "X-EMBZ-Name": encodeURIComponent(file.name.slice(0, 250)),
        "X-EMBZ-Expires": String(Date.now() + TTL),
      }}));
      return redirect(id);
    } catch {
      return redirect("unavailable");
    }
  })());
});
