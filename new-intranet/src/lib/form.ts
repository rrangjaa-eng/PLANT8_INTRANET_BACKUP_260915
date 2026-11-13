export const str = (fd: FormData, k: string, max = 1000) => String(fd.get(k) ?? "").trim().slice(0, max);
export const num = (fd: FormData, k: string) => {
  const n = parseInt(String(fd.get(k) ?? "").replace(/[^0-9-]/g, ""), 10);
  return Number.isFinite(n) ? n : 0;
};
export const all = (fd: FormData, k: string) => fd.getAll(k).map((v) => String(v ?? "").trim());

export const won = (v: number | string | null | undefined) => {
  const n = typeof v === "number" ? v : parseInt(String(v ?? "").replace(/[^0-9-]/g, ""), 10);
  return Number.isFinite(n) ? n.toLocaleString("ko-KR") : "";
};

/** searchParams → 문자열 객체 */
export function sp(params: Record<string, string | string[] | undefined>) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) out[k] = Array.isArray(v) ? v[0] ?? "" : v ?? "";
  return out;
}

export function qs(params: Record<string, string | number | undefined | null>) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && String(v) !== "") u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}

export const withMsg = (path: string, msg: string, kind: "msg" | "error" = "msg") =>
  `${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`;
