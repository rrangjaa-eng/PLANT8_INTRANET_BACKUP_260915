/**
 * 페이먼트 표 줄(「수정」「등록」·일괄 저장)에 적던 내용을 새로고침 너머로 넘긴다(2026-12-28 사용자 결정 「새 버전 안내 + 입력 유지」).
 * 줄은 폼 전송이 아니라 FormKeeper 가 적던 내용을 갖고 있지 않다. 그래서 줄마다 「지금 적힌 것」을 돌려주는 함수를 걸어 두고(watchRow),
 * 새 버전이 나와 저장이 안 된 때(markStaleRows)부터 화면을 떠나는 순간까지 이 화면의 모든 줄을 브라우저(sessionStorage)에 적어 둔다.
 * 새로 열린 같은 화면의 줄이 자기 것을 찾아 채운다(takeLine·takeNews).
 *  - 채울 때 고치기 전 내용과 그 지문(ver)까지 되돌린다: 그사이 다른 사람이 고쳤으면 여느 때처럼 겹침으로 알려 준다(덮지 않는다).
 *  - 이 화면에 자리가 없는 것(검색 조건에 가려짐·그사이 삭제됨·잠김)은 지우지 않고 남겨, 표 아래에서 알린다(KeptRowsNote).
 *  - 저장이 됐는지 모르는 때(연결 끊김)에는 쓰지 않는다: 이미 등록된 새 항목이 되살아나 두 번 등록되지 않게.
 */
export type Vals = { c1: number; t1: string; t2: string; price: string; qty: string; days: string; exe: string; company: string; remark: string; adj: boolean };
export type KeptLine = { num: number; ver: string; base: Vals; vals: Vals };
/** sent: 이 표(once)로 마지막에 보낸 값. 되살린 뒤 값을 고쳐 다시 보내면 새 표를 쓰게 한다(같은 표면 고친 값이 「이미 등록」으로 버려진다) */
export type KeptNew = { vals: Vals; once: string; sent?: string };
type Row = { form: string; line?: KeptLine; fresh?: KeptNew };
type Rec = { at: number; lines: KeptLine[]; news: KeptNew[] };
/** 화면 주소마다 하나 */
type Box = Record<string, Rec>;

const KEY = "p8rows";
const MAX_AGE = 2 * 60 * 60 * 1000;

const watched = new Set<() => Row | null>();
/** 옛 화면이라 저장이 안 되는 화면인가(한 번 그러면 새로고침 전까지 계속 그렇다) */
let stale = false;
/** 화면이 열릴 때 읽어 낸 것. 줄마다 하나씩 꺼내 가고 남은 것은 저장 공간에도 남는다 */
let kept: Box | undefined;
const watchers = new Set<() => void>();

const isEmpty = (r: Rec | undefined) => !r || (!r.lines.length && !r.news.length);
const write = (box: Box) => {
  const all = Object.fromEntries(Object.entries(box).filter(([, r]) => !isEmpty(r)));
  try {
    if (Object.keys(all).length) sessionStorage.setItem(KEY, JSON.stringify(all));
    else sessionStorage.removeItem(KEY);
    return true;
  } catch {
    return false; // 저장 공간을 못 쓰는 브라우저: 떠날 때 「떠날까요?」가 그대로 묻는다
  }
};
function load(): Box {
  if (!kept) {
    try {
      kept = (JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Box | null) ?? {};
    } catch {
      kept = {};
    }
    for (const [p, r] of Object.entries(kept)) if (Date.now() - r.at > MAX_AGE) delete kept[p];
  }
  return kept;
}
const here = () => load()[location.pathname];
/** 꺼내 갔거나 버렸다: 남은 것만 저장 공간에 두고 알림 띠를 고친다 */
function took() {
  write(load());
  watchers.forEach((f) => f());
}

type Now = { lines: KeptLine[]; news: KeptNew[] };
const rowsNow = () => [...watched].map((f) => f()).filter((r) => r !== null);
const recOf = (rows: Row[]): Now => ({ lines: rows.flatMap((r) => (r.line ? [r.line] : [])), news: rows.flatMap((r) => (r.fresh ? [r.fresh] : [])) });
/** 지금 적힌 줄을 적어 둔다. 앞서 되살리지 못하고 남은 것도 함께 둔다 */
function keep(now: Now): boolean {
  const left = here();
  const lines = [...now.lines, ...(left?.lines ?? []).filter((l) => !now.lines.some((x) => x.num === l.num))];
  return write({ ...load(), [location.pathname]: { at: Date.now(), lines, news: [...now.news, ...(left?.news ?? [])] } });
}
const keepNow = () => keep(recOf(rowsNow()));

/** 줄이 떠 있는 동안 걸어 둔다. 저장할 것이 없으면(고친 것 없음) null 을 돌려주는 함수를 받는다. 돌려준 함수로 뗀다 */
export function watchRow(get: () => Row | null): () => void {
  watched.add(get);
  return () => void watched.delete(get);
}

/** 옛 화면이라 저장이 안 됐다: 지금 적힌 줄을 모두 적어 둔다. 뒤에 더 적은 것은 화면을 떠날 때 다시 적는다 */
export function markStaleRows() {
  stale = true;
  keepNow();
}

/** 이 폼의 적던 내용이 줄뿐이고 모두 적어 두었나(그러면 새로고침 때 「떠날까요?」를 묻지 않는다) */
export const rowsKept = (form: string) => stale && rowsNow().some((r) => r.form === form) && keepNow();

/** 화면을 떠나는 순간(pagehide). 오류 화면으로 바뀌어 줄이 하나도 없으면 앞서 적어 둔 것을 그대로 둔다 */
export function keepOnLeave() {
  if (stale && watched.size) keepNow();
}

/**
 * 「떠날까요?」에 떠나기로 했다: 지금 표에 적힌 줄은 버린다(뒤이은 pagehide 가 다시 적지 않게 stale 도 푼다).
 * 표에 자리가 없어 알리기만 한 것은 남긴다: 검색 「초기화」로 자리를 찾아 주려는 참일 수 있다
 */
export function leaveRows() {
  stale = false;
  write(load());
}

/** 남은 것 알림에서 「지우기」 */
export function dropLeft() {
  delete load()[location.pathname];
  took();
}

/**
 * 폼 전송(「일괄 저장」·항목 삭제 등)이 옛 화면이라 안 되면 표가 통째로 오류 화면으로 바뀐다(줄이 사라진 뒤에 안다). 그래서 이 화면의 어떤 폼이든
 * 보내는 순간마다 적던 줄을 새로 적어 두고(앞서 저장된 것이 남아 되살아나지 않게 늘 바꿔 적고, 전송이 끝나면 버린다),
 * 오류 화면이 저장되지 않았다고 알려 주면(confirmSent) 그때 쓸 것으로 삼는다
 */
let sent: (Now & { path: string }) | null = null;
export function rememberSent() {
  // 표가 있으면 고친 줄이 없어도 적어 둔다: 그래야 고치지 않은 줄을 FormKeeper 가 옛 값으로 채우지 않는다
  sent = watched.size ? { path: location.pathname, ...recOf(rowsNow()) } : null;
}
/** 보낸 것이 끝났다(화면이 돌아왔거나, 저장된 것을 확인했다): 되살릴 것이 아니다 */
export function forgetSent() {
  sent = null;
}
/** 이 화면에서 보낸 것이 새 버전 탓에 저장되지 않았다. 표가 있던 화면이면 적던 줄을 되살리기로 하고 true(그러면 FormKeeper 는 같은 칸을 채우지 않는다) */
export function confirmSent(): boolean {
  stale = true;
  const mine = sent?.path === location.pathname ? sent : null;
  sent = null;
  if (!mine || !keep(mine)) return false;
  kept = undefined; // 표가 사라졌으니 새로고침하지 않고 돌아와도 방금 적어 둔 것부터 꺼내 간다
  return true;
}

/** 이 줄에 적던 내용(있으면 꺼내 간다) */
export function takeLine(num: number): KeptLine | null {
  const rec = here();
  const i = rec?.lines.findIndex((l) => l.num === num) ?? -1;
  if (!rec || i < 0) return null;
  const [hit] = rec.lines.splice(i, 1);
  took();
  return hit;
}
/** 새로 더해 적던 항목들(max 개까지 꺼내 간다) */
export function takeNews(max: number): KeptNew[] {
  const got = here()?.news.splice(0, max) ?? [];
  if (got.length) took();
  return got;
}
/** 이 화면에 적던 것 가운데 아직 자리를 찾지 못한 것 */
export const leftRows = (): Now => ({ lines: [...(here()?.lines ?? [])], news: [...(here()?.news ?? [])] });
export function watchLeft(f: () => void): () => void {
  watchers.add(f);
  return () => void watchers.delete(f);
}
