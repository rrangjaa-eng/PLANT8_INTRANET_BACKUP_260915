import { readAmount } from "./money";

export const str = (fd: FormData, k: string, max = 1000) => String(fd.get(k) ?? "").trim().slice(0, max);
/** 번호(ID)용: 숫자가 아니면 0 */
export const num = (fd: FormData, k: string) => idOf(fd.get(k));
export const all = (fd: FormData, k: string) => fd.getAll(k).map((v) => String(v ?? "").trim());

/** 주소·폼에서 온 번호: 양의 정수만 받고 나머지는 0 (주소에 글자가 들어와도 오류 화면이 나지 않게) */
export function idOf(v: unknown): number {
  const s = String(v ?? "").trim();
  if (!/^\d{1,9}$/.test(s)) return 0;
  return Number(s);
}

/** 사용자가 고칠 수 있는 입력 오류. 저장 동작이 이 오류를 던지면 원래 화면으로 돌아가 문구를 보여 준다. */
export class FormError extends Error {}

/** 글자 칸: DB 칸 길이를 넘으면 잘라 버리지 않고 알려 준다. */
export function text(fd: FormData, k: string, max: number, label: string): string {
  const v = String(fd.get(k) ?? "").trim();
  return checkLen(v, max, label);
}
export function checkLen(v: string, max: number, label: string): string {
  if (v.length > max) throw new FormError(`「${label}」 칸은 ${max}자까지 적을 수 있습니다. 지금 ${v.length}자입니다. 줄여서 다시 저장해 주세요.`);
  return v;
}

/**
 * 금액·수량 칸: 쉼표와 '원'만 허용하고, 소수점이나 글자가 섞이면 조용히 지우지 않고 알려 준다.
 * (예전에는 "1000000.50"이 100000050으로 저장됐다)
 */
export function intOf(raw: unknown, label: string, opt: { min?: number; max?: number; empty?: number } = {}): number {
  const n = readAmount(raw);
  if (n === null) return opt.empty ?? 0;
  if (Number.isNaN(n)) throw new FormError(`「${label}」 칸에는 숫자만 적어 주세요. 소수점이나 글자는 넣을 수 없습니다. (입력한 값: ${String(raw ?? "").trim().slice(0, 30)})`);
  const min = opt.min ?? 0;
  const max = opt.max ?? 999_999_999_999_999;
  if (!Number.isSafeInteger(n) || n > max) throw new FormError(`「${label}」 값이 너무 큽니다. ${max.toLocaleString("ko-KR")}까지 넣을 수 있습니다.`);
  if (n < min) throw new FormError(min === 0 ? `「${label}」 칸에는 0 이상의 숫자를 적어 주세요.` : `「${label}」 값은 ${min.toLocaleString("ko-KR")} 이상이어야 합니다.`);
  return n;
}
export const INT_MAX = 2_147_483_647;

/** 금액 표시. 글자 칸은 처음 나오는 숫자 덩어리만 읽는다 (money.toInt 와 같은 규칙. 점검 B-13). 숫자가 없으면 "" */
export const won = (v: number | string | null | undefined) => {
  const n = typeof v === "number" ? v : parseInt(/-?\d+/.exec(String(v ?? "").replace(/[,\s]/g, ""))?.[0] ?? "", 10);
  return Number.isFinite(n) ? n.toLocaleString("ko-KR") : "";
};

/** searchParams → 문자열 객체. 검색어 앞뒤의 빈칸은 뗀다 ("Reserve " 처럼 끝에 빈칸이 붙으면 한 건도 안 나왔다) */
export function sp(params: Record<string, string | string[] | undefined>) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) out[k] = (Array.isArray(v) ? v[0] ?? "" : v ?? "").trim();
  return out;
}

export function qs(params: Record<string, string | number | undefined | null>) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && String(v) !== "") u.set(k, String(v));
  const s = u.toString();
  return s ? `?${s}` : "";
}

/** 주소에서 안내 문구(msg·error)를 뗀다 */
export function stripMsg(path: string): string {
  const [p, q = ""] = path.split("#")[0].split("?");
  const u = new URLSearchParams(q);
  u.delete("msg");
  u.delete("error");
  const s = u.toString();
  return s ? `${p}?${s}` : p;
}

export const withMsg = (path: string, msg: string, kind: "msg" | "error" = "msg") => {
  const base = stripMsg(path);
  return `${base}${base.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}`;
};

/** 앱 안쪽 주소만 허용 (로그인 뒤 돌아갈 곳, back 값) */
export function safePath(v: string | null | undefined, fallback: string): string {
  const s = String(v ?? "");
  if (!s.startsWith("/") || s.startsWith("//") || s.includes("\\") || s.startsWith("/login")) return fallback;
  return s;
}

/** 저장·삭제 뒤 돌아갈 목록 주소: 폼의 back 값이 그 목록(base)의 주소일 때만 쓴다 (보던 정렬·검색을 유지) */
export function backTo(fd: FormData, base: string): string {
  const v = safePath(String(fd.get("back") ?? "").slice(0, 1000), base);
  return v === base || v.startsWith(base + "?") ? v : base;
}
