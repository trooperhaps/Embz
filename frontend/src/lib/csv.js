// Quoting alone does not stop spreadsheet programs interpreting user data as formulas.
export function csvCell(value) {
  const text = String(value ?? "");
  const safe = typeof value === "string" && /^(?:\s*[=+\-@]|[\t\r\n])/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}
