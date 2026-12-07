// Browser privacy mode, disabled storage, and stale JSON must not prevent shopping.
export function readBrowserStorage(scope, key) {
  try {
    return window[scope].getItem(key);
  } catch {
    return null;
  }
}

export function writeBrowserStorage(scope, key, value) {
  try {
    if (value === null) window[scope].removeItem(key);
    else window[scope].setItem(key, value);
  } catch { /* State remains available in memory. */ }
}

export function readStoredArray(scope, key) {
  try {
    const parsed = JSON.parse(readBrowserStorage(scope, key));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
