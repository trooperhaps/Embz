import axios from "axios";

export const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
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
      window.location.href = "/admin/gate";
    }
    return Promise.reject(e);
  }
);

export const errMsg = (e) => e?.response?.data?.detail || e?.message || "Something went wrong";

export const mediaUrl = (path) => (!path ? "" : path.startsWith("http") ? path : `${API}/media/${path}`);

export const money = (cents, cur = "usd") =>
  new Intl.NumberFormat(undefined, { style: "currency", currency: (cur || "usd").toUpperCase() }).format((cents || 0) / 100);

export const visitor = (() => {
  let v = localStorage.getItem("embz_vid");
  if (!v) {
    v = Math.random().toString(36).slice(2) + Date.now().toString(36);
    localStorage.setItem("embz_vid", v);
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
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split("\n\n");
      buffer = events.pop();
      for (const e of events) {
        if (!e.startsWith("data: ")) continue;
        const msg = JSON.parse(e.slice(6));
        if (msg.delta) onDelta?.(msg.delta);
        if (msg.applied) onApplied?.(msg.applied);
        if (msg.done) onDone?.(msg.session_id);
        if (msg.error) onError?.(msg.error);
      }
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
