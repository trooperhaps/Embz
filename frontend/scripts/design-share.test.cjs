const fs = require("node:fs");
const path = require("node:path");
const { webcrypto } = require("node:crypto");
const vm = require("node:vm");
const test = require("node:test");
const assert = require("node:assert/strict");
const frontend = path.resolve(__dirname, "..");
const fixture = process.env.EMBZ_DESIGN_TEST_IMAGE || path.join(frontend, "public/embz-design-192.png");
const sample = () => new File([fs.readFileSync(fixture)], path.basename(fixture));
const root = "https://embz.test";
const inbox = new Map();
const cache = {
  keys: async () => [...inbox.keys()],
  put: async (key, value) => inbox.set(String(key), value),
  match: async key => inbox.get(String(key)),
  delete: async key => inbox.delete(String(key)),
};
const caches = { open: async () => cache };

async function handles() {
  const listeners = {};
  vm.runInNewContext(fs.readFileSync(path.join(frontend, "public/embz-design-share.js"), "utf8"), {
    self: { location: { origin: root }, addEventListener: (e, cb) => { listeners[e] = cb; } },
    URL, caches, Blob, File, Response, crypto: webcrypto, Date, encodeURIComponent,
  });
  global.window = { location: { origin: root }, caches };
  global.caches = caches;
  global.createImageBitmap = async () => ({ width: 1313, height: 1198, close() {} });
  const src = fs.readFileSync(path.join(frontend, "src/lib/designShare.js"));
  return [listeners.fetch, await import("data:text/javascript;base64," + src.toString("base64"))];
}

async function share(handler, files) {
  const fd = new FormData();
  for (const file of files) fd.append("designFile", file);
  const request = new Request(root + "/admin/design-share", { method: "POST", body: fd });
  let response;
  handler({ request, respondWith: value => { response = value; } });
  return await response;
}

test("actual design reference stays local through share and is consumed once", async () => {
  const [onShare, helper] = await handles();
  const response = await share(onShare, [sample()]);
  assert.equal(response.status, 303);
  const { pathname, hash } = new URL(response.headers.get("Location"));
  assert.equal(pathname, "/admin/ai");
  assert.ok(!hash.includes(path.basename(fixture)));
  const id = helper.designShareId(hash);
  const shared = await helper.takeDesignShare(id);
  const prepared = await helper.readDesignInput(shared.file);
  assert.ok(["image/jpeg", "image/png"].includes(prepared.reference.type));
  assert.deepEqual(Buffer.from(await prepared.reference.arrayBuffer()), fs.readFileSync(fixture));
  await shared.clear();
  await assert.rejects(helper.takeDesignShare(id), /no longer available/);
});

test("unsupported documents and multi-file shares never enter the inbox", async () => {
  const [onShare, helper] = await handles();
  assert.equal(new URL((await share(onShare, [new File(["x"], "archive.zip")])).headers.get("Location")).hash, "#design-share=format");
  assert.equal(new URL((await share(onShare, [sample(), sample()])).headers.get("Location")).hash, "#design-share=format");
  assert.equal(inbox.size, 0);
  assert.equal(helper.designShareId("#design-share=https://evil.test"), "");
  assert.equal(helper.designShareId("#design-share=../../anything"), "");
});

test("plain text provides a bounded editable brief; mislabeled image data is rejected", async () => {
  const [, helper] = await handles();
  const phr = await helper.readDesignInput(new File(["a".repeat(1400)], "brief.txt"));
  assert.equal(phr.excerpt.length, 1200);
  assert.equal(phr.shortened, true);
  await assert.rejects(helper.readDesignInput(new File(["<svg onload='x'/>"], "mock.jpg")), /isn’t a valid/);
  await assert.rejects(helper.readDesignInput(new File(["\0invalid"], "brief.txt")), /readable UTF/);
});

test("expired shares are not imported and the worker does not intercept other routes", async () => {
  const [onShare, helper] = await handles();
  let intercepted = false;
  onShare({ request: new Request(root + "/admin/ai"), respondWith: () => { intercepted = true; } });
  assert.equal(intercepted, false);
  const { hash } = new URL((await share(onShare, [sample()])).headers.get("Location"));
  const id = helper.designShareId(hash);
  const key = [...inbox.keys()][0];
  inbox.set(key, new Response(sample(), { headers: { "X-EMBZ-Expires": "1" } }));
  await assert.rejects(helper.takeDesignShare(id), /expired/);
  assert.equal(inbox.size, 0);
});
