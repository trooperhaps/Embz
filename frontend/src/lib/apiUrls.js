// Production requests always use the site's own API. Developers can run a
// separate API server by setting an HTTP(S) origin in their local CRA env.
export function getApiBase(backend, environment) {
  if (environment !== "development" || !backend) return "/api";
  try {
    const url = new URL(backend.trim());
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "/api";
    return `${url.origin}/api`;
  } catch {
    return "/api";
  }
}

export const API = getApiBase(process.env.REACT_APP_BACKEND_URL, process.env.NODE_ENV);

export function mediaUrl(path, api = API) {
  if (typeof path !== "string" || !path) return "";
  if (/^https?:\/\//i.test(path)) {
    try {
      const url = new URL(path);
      return url.username || url.password ? "" : url.href;
    } catch {
      return "";
    }
  }
  if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(path)) return "";
  const segments = path.replace(/^\/+/, "").split("/");
  if (segments.some((segment) => segment === "." || segment === "..")) return "";
  return `${api}/media/${segments.map(encodeURIComponent).join("/")}`;
}

export function absoluteMediaUrl(path, origin = window.location.origin, api = API) {
  const url = mediaUrl(path, api);
  return url ? new URL(url, origin).href : "";
}
