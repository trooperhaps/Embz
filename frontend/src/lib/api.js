import axios from "axios";

import { API } from "./apiUrls";
import { designShareId } from "./designShare";

export { API, mediaUrl } from "./apiUrls";
const TOKEN_KEY = "embz_admin_token";

export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

export const api = axios.create({ baseURL: API });
export const adminApi = axios.create({ baseURL: `${API}/admin` });
adminApi.interceptors.request.use((c) => {
  c.headers["X-Admin-Token"] = getToken() || "";
  return c;
});
adminApi.interceptors.response.use(
  (r) => r,
  (e) => {
    if (e.response?.status === 401 && !window.location.pathname.startsWith("/admin/gate")) {
      setToken(null);
      const { pathname, hash } = window.location;
      window.location.href = "/admin/gate" + (pathname === "/admin/ai" && designShareId(hash) ? hash : "");
    }
    return Promise.reject(e);
  }
);

export const errMsg = (e) => {
  const detail = e?.response?.data?.detail;
  if (typeof detail === "string" && detail) return detail;
  if (Array.isArray(detail)) return "Check the information and try again.";
  return e?.message || "Something went wrong";
};


export const money = (cents, cur = "aud") =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: (cur || "aud").toUpperCase() }).format((cents || 0) / 100);

export const visitor = (() => {
  let v;
  try { v = localStorage.getItem("embz_vid"); } catch { /* Private storage is optional. */ }
  if (!v) {
    v = Math.random().toString(36).slice(2) + Date.now().toString(36);
    try { localStorage.setItem("embz_vid", v); } catch { /* Keep in memory. */ }
  }
  return v;
})();

export const track = (type, extra = {}) =>
  api.post("/track", { type, visitor, path: window.location.pathname, ...extra }).catch(() => {});

export async function streamAI({ message, mode = "agent", sessionId, attachments = [], onDelta, onDone, onError, onApplied }) {
  try {
    const res = await fetch(`${API}/admin/ai/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Admin-Token": getToken() || "" },
      body: JSON.stringify({ message, mode, session_id: sessionId || null, attachments }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).detail || `Error ${res.status}`);
    if (!res.body) throw new Error("AI response did not include a stream.");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) throw new Error("The AI response ended early. Try again.");
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop();
        for (const event of events) {
          const data = event.split(/\r?\n/)
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n");
          if (!data) continue;
          const msg = JSON.parse(data);
          if (msg.delta) onDelta?.(msg.delta);
          if (msg.applied) onApplied?.(msg.applied);
          if (msg.error) throw new Error(msg.error);
          if (msg.done) {
            onDone?.(msg.session_id);
            return;
          }
        }
      }
    } finally {
      reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  } catch (e) {
    onError?.(e.message);
  }
}

export const ACTION_RE = /```action\s*(\{[\s\S]*?\})\s*```/g;
export const parseActions = (text) => {
  const out = [];
  for (const m of text.matchAll(ACTION_RE)) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {
      /* incomplete while streaming */
    }
  }
  return out;
};
export const stripActions = (text) => text.replace(ACTION_RE, "").replace(/```action[\s\S]*$/, "");
