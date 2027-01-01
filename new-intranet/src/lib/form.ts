import { FLASH_KEYS } from "./flashParams";
import { flashOk, flashSig } from "./flashSign";
import { MAX_BIG, readAmount } from "./money";

/**
 * 여러 줄 표의 줄 이름과 칸 이름. 화면 읽기 프로그램이 「단가」를 줄마다 똑같이 읽지 않게, 칸 이름에 줄을 밝힌다.
 * 저장 오류 머리말(「3번째 줄: 단가를 적어 주세요」)도 같은 이름을 써서 화면의 칸 이름과 오류가 같은 줄을 가리킨다.
 *   rowName(2) → "3번째", rowName(0, "새 ") → "새 1번째" / rowLabel("3번째", "단가") → "3번째 줄 단가"
 */
export const rowName = (i: number, pre = "") => `${pre}${i + 1}번째`;
export const rowLabel = (row: string, what: string) => `${row} 항목 ${what}`;

/**
 * 고르는 값·지문처럼 사람이 길게 적을 일이 없는 칸. 길면 앞부분만 잘라 쓰지 않고 멈춘다:
 * 잘린 계좌번호·이름이 말없이 저장되거나, 잘린 값이 우연히 다른 선택지와 같아질 수 있었다. 사람이 적는 칸은 text(이름을 알려 준다)를 쓴다.
 */
export function str(fd: FormData, k: string, max = 1000): string {
  const v = String(fd.get(k) ?? "").trim();
  if (v.length > max) throw new FormError(`입력한 값 하나가 너무 깁니다(${max}자까지, 지금 ${v.length}자). 줄여서 다시 저장해 주세요.`);
  return v;
}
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
export class FormError extends Error {
  /** 틀린 칸들. 화면이 그 칸을 빨갛게 하고 첫 칸으로 간다. i: 같은 이름이 여러 줄이면 몇 번째(0부터) */
  at?: BadAt[];
  constructor(msg: string, at?: BadAt | BadAt[]) {
    super(msg);
    if (at) this.at = Array.isArray(at) ? at : [at];
  }
}
export type BadAt = { name: string; i?: number; /** 그 칸 아래에 적을 글. 없으면 표시만 */ why?: string };
/**
 * 틀린 칸을 주소에 싣는 꼴(bad)과 읽기. 까닭 글도 실으므로 안내 글과 함께 서명한다(flashSign): 주소로 아무 글이나 칸 아래에 띄울 수 없게.
 * 주소가 너무 길어지지 않게 까닭은 앞의 것부터 담을 수 있는 만큼만 담고, 나머지는 칸 표시만 한다
 */
export function writeBad(at: BadAt[] | undefined): string {
  let left = 300;
  return at?.length ? JSON.stringify(at.slice(0, 50).map(({ name, i = 0, why = "" }) => (why && (left -= why.length) >= 0 ? [name, i, why] : [name, i]))) : "";
}
export function readBad(v: string | undefined): BadAt[] {
  try {
    const list: unknown = JSON.parse(v || "[]");
    return Array.isArray(list) ? list.flatMap((x) => (Array.isArray(x) && typeof x[0] === "string" ? [{ name: x[0], i: Number(x[1]) || 0, ...(typeof x[2] === "string" ? { why: x[2] } : {}) }] : [])) : [];
  } catch {
    return [];
  }
}
/** 여러 칸을 한 번에 알린다: 칸마다 담고 끝에 한 번 던진다. 첫 잘못에서 멈추면 고칠 때마다 다음 것을 또 알렸다 */
export function formErrors() {
  const bad: BadAt[] = [], said: string[] = [];
  return {
    add: (why: string, at: Omit<BadAt, "why">) => { bad.push({ ...at, why }); said.push(why); },
    /** fn 이 던진 FormError 를 그 칸의 잘못으로 담는다. StaleForm 처럼 고쳐 적어도 안 되는 것은 그대로 던진다 */
    take<T>(at: Omit<BadAt, "why">, fn: () => T, empty: T): T {
      try { return fn(); } catch (e) {
        if (!(e instanceof FormError) || e.constructor !== FormError) throw e;
        bad.push({ ...at, why: e.message }); said.push(e.message);
        return empty;
      }
    },
    end: () => { if (bad.length) throw new FormError(said.length > 1 ? `${said[0]} (모두 ${said.length}곳)` : said[0], bad); },
  };
}
/** 적은 내용 탓이 아니라 지금 잠깐 안 되는 것(전환·되살리기 중, 앞선 요청 처리 중): 그대로 다시 해 볼 만하다 */
export class BusyError extends FormError {}
/**
 * 화면이 옛것이라 받지 않은 저장(그사이 지워짐·승인이 남·결재가 진행됨·고른 분류가 없어짐). 고쳐 적어도 이 화면에서는 저장되지 않는다.
 * 화면을 옮기지 않는 저장(action.reply)은 답에 stale 을 달아 화면이 새 내용을 받아 오게 한다. run 은 어차피 화면을 다시 그린다.
 */
export class StaleForm extends FormError {}
/**
 * 고치던 자료 자체가 지워졌다. page(그 자료의 화면)에서 온 저장이면 run 이 처음부터 to(목록)로 보낸다.
 * 지워진 화면으로 되돌리면 그 화면이 다시 목록으로 옮겨, 두 번 옮기는 사이 적던 내용을 알리지 못했다(5차 검토 81).
 */
export class GoneForm extends StaleForm {
  constructor(msg: string, readonly page: string, readonly to: string) {
    super(msg);
  }
  backFrom(back: string) {
    const [path, query] = this.page.split("?");
    const b = new URL(back, "http://in.app");
    if (b.pathname !== path) return back;
    if (!query) return this.to;
    // 주소 조건(open=번호)으로 여는 화면: 그 조건까지 같아야 그 자료의 화면이고, 나머지 조건(보던 달)은 그대로 둔다
    const own = [...new URLSearchParams(query)], to = new URL(this.to, b);
    if (own.some(([k, v]) => b.searchParams.get(k) !== v)) return back;
    b.searchParams.forEach((v, k) => { if (!own.some(([o]) => o === k)) to.searchParams.set(k, v); });
    return to.pathname + to.search;
  }
}

/** 글자 칸: DB 칸 길이를 넘으면 잘라 버리지 않고 알려 준다. */
export function text(fd: FormData, k: string, max: number, label: string): string {
  const v = String(fd.get(k) ?? "").trim();
  return checkLen(v, max, label);
}
export function checkLen(v: string, max: number, label: string): string {
  if (v.length > max) throw new FormError(`「${label}」 칸은 ${max}자까지 입력할 수 있습니다. 지금 ${v.length}자입니다. 줄여서 다시 저장해 주세요.`);
  return v;
}

/**
 * 금액·수량 칸: 쉼표와 '원'만 허용하고, 소수점이나 글자가 섞이면 조용히 지우지 않고 알려 준다.
 * (예전에는 "1000000.50"이 100000050으로 저장됐다)
 */
export function intOf(raw: unknown, label: string, opt: { min?: number; max?: number; empty?: number } = {}): number {
  const n = readAmount(raw);
  if (n === null) return opt.empty ?? 0;
  if (Number.isNaN(n)) throw new FormError(`「${label}」 칸에는 숫자만 입력해 주세요. 소수점이나 글자는 입력할 수 없습니다. (입력한 값: ${String(raw ?? "").trim().slice(0, 30)})`);
  const min = opt.min ?? 0;
  const max = opt.max ?? MAX_BIG;
  if (!Number.isSafeInteger(n) || n > max) throw new FormError(`「${label}」 값이 너무 큽니다. ${max.toLocaleString("ko-KR")}까지 입력할 수 있습니다.`);
  if (n < min) throw new FormError(min === 0 ? `「${label}」 칸에는 0 이상의 숫자를 입력해 주세요.` : `「${label}」 값은 ${min.toLocaleString("ko-KR")} 이상이어야 합니다.`);
  return n;
}
export const INT_MAX = 2_147_483_647;

/**
 * searchParams → 문자열 객체. 검색어 앞뒤의 빈칸은 뗀다 ("Reserve " 처럼 끝에 빈칸이 붙으면 한 건도 안 나왔다).
 * 안내 글(msg·error)과 틀린 칸(bad)은 서버가 만든 것만 남긴다(flashSign): 화면은 주소를 늘 이것으로 읽는다
 */
export function sp(params: Record<string, string | string[] | undefined>) {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) out[k] = (Array.isArray(v) ? v[0] ?? "" : v ?? "").trim();
  if ((out.msg || out.error) && !flashOk(out.msg, out.error, out.sig, out.bad)) (delete out.msg, delete out.error);
  if (!out.error) delete out.bad;
  delete out.sig;
  return out;
}

export function qs(params: Record<string, string | number | undefined | null>) {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && String(v) !== "") u.set(k, String(v));
  const sig = flashSig(u.get("msg") ?? "", u.get("error") ?? "", u.get("bad") ?? "");
  if (sig) u.set("sig", sig);
  const s = u.toString();
  return s ? `?${s}` : "";
}

/** 주소에서 안내 문구(msg·error)를 뗀다 */
export function stripMsg(path: string): string {
  const [p, q = ""] = path.split("#")[0].split("?");
  const u = new URLSearchParams(q);
  for (const k of FLASH_KEYS) u.delete(k);
  const s = u.toString();
  return s ? `${p}?${s}` : p;
}

/** 주소에 안내와 그 서명을 붙인다. 앞서 붙은 안내 칸(FLASH_KEYS)은 모두 떼므로, 묶음 자리(sec)나 항목(showline)은 path 에 적지 말고 결과 뒤에 붙인다 */
export const withMsg = (path: string, msg: string, kind: "msg" | "error" = "msg", /** 틀린 칸(FormError.at) */ at?: BadAt[]) => {
  const base = stripMsg(path), bad = writeBad(at), sig = kind === "msg" ? flashSig(msg) : flashSig("", msg, bad);
  return `${base}${base.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(msg)}${bad && `&bad=${encodeURIComponent(bad)}`}${sig && `&sig=${sig}`}`;
};

/** 앱 안쪽 주소만 허용 (로그인 뒤 돌아갈 곳, back 값). 글자 모양이 아니라 브라우저가 주소를 읽은 결과로 본다: 브라우저는 탭·줄바꿈을 버리고 읽어 「/(탭)/밖」도 바깥 주소가 된다 */
export function safePath(v: string | null | undefined, fallback: string): string {
  const s = String(v ?? "");
  // eslint-disable-next-line no-control-regex
  if (!s.startsWith("/") || s.includes("\\") || /[\x00-\x1f\x7f]/.test(s)) return fallback;
  const base = "http://in.app";
  const u = URL.canParse(s, base) ? new URL(s, base) : null;
  if (!u || u.origin !== base || u.pathname.startsWith("//") || u.pathname.startsWith("/login")) return fallback;
  return s;
}

/** 받는 주소의 한도 */
export const PATH_MAX = 8000;
/**
 * 폼의 back 값(저장 뒤 돌아갈 주소). 로그인 화면은 next 칸이다. 길다고 자르지 않는다: 한글은 주소에서 한 글자가 아홉 자라 60자짜리 검색어 둘이면 1,000자를 넘고,
 * 자르면 뒤쪽 조건·정렬·쪽이 말없이 풀렸다. 터무니없이 길면(브라우저 주소 한도) 통째로 버린다.
 */
export function backOf(fd: FormData, fallback: string, key: "back" | "next" = "back"): string {
  const v = String(fd.get(key) ?? "").trim();
  return v.length > PATH_MAX ? fallback : safePath(v, fallback);
}

/** 저장·삭제 뒤 돌아갈 목록 주소: 폼의 back 값이 그 목록(base)의 주소일 때만 쓴다 (보던 정렬·검색을 유지) */
export function backTo(fd: FormData, base: string): string {
  const v = backOf(fd, base);
  return v === base || v.startsWith(base + "?") ? v : base;
}

/**
 * 위에 등록·수정 양식이 열리는 목록 화면에서, 목록의 줄 단추(삭제·사용 중지·잠금 풀기 …)가 돌아올 주소를 만드는 함수.
 * 열려 있는 양식(edit·new)을 주소에 남긴다: 목록 주소로만 돌아오면 양식이 닫혀 적던 내용이 사라졌다.
 * editing: 고치는 중인 것의 번호(없으면 undefined), open: 양식이 열려 있는지. gone: 그 줄을 지우는 단추면 true — 고치던 것을 지웠으면 양식을 닫는다
 */
export const rowBack = (base: string, keep: Parameters<typeof qs>[0], editing: number | undefined, open: boolean) =>
  (id: number, gone = false) =>
    base + qs({ ...keep, ...(!open || (gone && id === editing) ? {} : editing === undefined ? { new: 1 } : { edit: editing }) });
