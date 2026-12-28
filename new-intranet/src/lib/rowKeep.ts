/**
 * 페이먼트 표에 적던 내용(고친 항목·새 항목)을 새로고침·오류 화면·다시 로그인 너머로 넘기는 **하나뿐인 길**(2026-12-28 사용자 결정 「새 버전 안내 + 입력 유지」).
 * FormKeeper 는 표의 칸을 적어 두지도 채우지도 않는다(data-keep-own): 두 곳이 채우면 고치지 않은 항목까지 옛 값으로 바뀌어 남이 고친 것을 덮는다.
 *
 * 항목마다 「지금 적힌 것」을 돌려주는 함수를 걸어 두고(watchRow) 두 때에 브라우저(sessionStorage)에 적는다.
 *  1) 무엇이든 보내는 순간(rememberSent): **보내기 전에** 보낸 표(once)와 함께 sent 로 적는다. 저장됐는지 알기 전에는 되살리지도 버리지도 않는다.
 *     - 완료 안내로 돌아오면 버린다(arrive).
 *     - 그 밖(오류 안내·오류 화면·새로고침·다시 로그인)에는 서버에 묻는다(askPending → /submit-check). 답을 못 받으면 그대로 두고 표 아래에서 알린다.
 *     - 새 항목은 하나하나 따로 묻는다: 항목마다 표(once)가 하나이고 「등록」과 「일괄 저장」이 같은 표를 보낸다(repo/itemOnce.ts).
 *       이미 등록된 것은 되살리지 않는다. 보낸 뒤 고친 것이 있으면 버리지 않고 표 아래에서 알린다(dup).
 *  2) 옛 화면이라 저장이 안 된 때(markStaleRows)부터 화면을 떠나는 순간까지.
 * 되살릴 때는 고친 칸만 채운다(LineCells): 고치기 전 내용(base)과 그 지문(ver)을 함께 적어 두어 그사이 다른 사람이 고친 것을 안다.
 * 자리가 없는 것(검색 조건에 가려짐·그사이 삭제됨·잠김·뜻이 달라짐)은 지우지 않고 남겨 표 아래에서 알린다(KeptRowsNote).
 * 저장은 이 화면에서 한 번에 하나만 보낸다(lockTable): 답을 기다리는 동안 표를 고치거나 다른 저장을 보내면, 어느 것이 저장됐는지 가를 수 없다.
 * 적은 사람(who)을 함께 적어, 다른 사람이 로그인하면 보이지 않고 지운다. 로그아웃하면 모두 지운다(clearRows).
 */
import type { Clash, Vals } from "@/lib/lineMerge";
import { whoNow } from "@/lib/who";

export type { Vals };
/** open: 다른 사람과 겹쳐 아직 정하지 않은 칸. told: 저장이 거절되어 돌아온 것이다(새 지문을 써야 한 번 더 눌러 저장된다) */
export type KeptLine = { num: number; ver: string; base: Vals; vals: Vals; open?: Clash; told?: boolean };
/**
 * once: 이 항목의 한 번용 표. 등록될 때까지 바꾸지 않는다.
 * sent: 이 표로 처음 보낸 값(valsKey). 그 뒤 고쳤는지 이것으로 안다: 여러 번 보냈으면 어느 것이 등록됐는지 모르므로 처음 것과 견준다. dup: 이미 등록된 항목인데 그 뒤에 고친 내용이다(채우지 않고 알린다)
 * adj: 적던 때 조정 항목이었나(고른 것·마이너스 실행가·조정만 더하는 화면 모두). adjustOnly: 조정 항목만 더할 수 있는 화면(승인으로 잠긴 프로젝트)에서 적었나
 */
export type KeptNew = { vals: Vals; once: string; sent?: string; adj: boolean; adjustOnly: boolean; dup?: boolean };
export const valsKey = (v: Vals) => JSON.stringify(v);
type Row = { form: string; line?: KeptLine; fresh?: KeptNew };
type Now = { lines: KeptLine[]; news: KeptNew[] };
/** token: 「일괄 저장」이 보낸 한 번용 표. 없으면 표가 아닌 다른 폼(항목 삭제 등)을 보낸 것이라 표에 적던 것은 저장됐을 리 없다. del: 그 폼이 지우는 항목. flash: 함께 돌아온 안내 */
type Sent = Now & { id: string; at: number; token?: string; del?: number; flash?: "msg" | "error" };
type Rec = Now & { who: string; at: number; sent: Sent[] };
/** 화면 주소마다 하나 */
type Box = Record<string, Rec>;

const KEY = "p8rows";
const MAX_AGE = 2 * 60 * 60 * 1000;

const watched = new Set<() => Row | null>();
/** 옛 화면이라 저장이 안 되는 화면인가(한 번 그러면 새로고침 전까지 계속 그렇다) */
let stale = false;
/** 화면이 열릴 때 읽어 낸 것. 항목마다 하나씩 꺼내 가고 남은 것은 저장 공간에도 남는다 */
let kept: Box | undefined;
/** 이 창에서 방금 보내 답을 기다리는 것. 새로고침하면 없어져, 그때는 돌아온 안내 대신 서버에 묻는다 */
let live: { path: string; id: string } | null = null;
const watchers = new Set<() => void>();
/** 서버에 묻는 중인 것. 답은 저장이 끝난 표들, 답을 못 받으면 null */
const asking = new Map<string, Promise<Set<string> | null>>();
/** 보낸 적이 있어 이미 등록됐을 수 있는 새 항목 가운데, 등록되지 않았다고 서버가 답한 것 */
const sure = new WeakSet<KeptNew>();
const unsure = (k: KeptNew) => k.sent !== undefined && !k.dup && !sure.has(k);

/* ───── 이 화면에서 저장은 한 번에 하나 ───── */
/** 페이먼트 표가 떠 있나(KeptRowsNote) */
let atTable = false;
let lock: object | null = null;
const lockWatchers = new Set<() => void>();
const setLock = (to: object | null) => {
  if (lock === to) return;
  lock = to;
  lockWatchers.forEach((f) => f());
};
export const tableLocked = () => lock !== null;
export function watchLock(f: () => void): () => void {
  lockWatchers.add(f);
  return () => void lockWatchers.delete(f);
}
/** 저장을 보내기 전에 잡는다. 다른 저장이 답을 기다리는 중이면 null(보내지 않는다). 돌려준 함수로 놓는다 */
export function lockTable(): (() => void) | null {
  if (lock) return null;
  const me = {};
  setLock(me);
  return () => void (lock === me && setLock(null));
}
/** 표가 있는 화면을 떠났다(다른 화면·오류 화면으로 바뀜): 기다리던 답은 이 표로 오지 않는다 */
export function closeTable() {
  atTable = false;
  setLock(null);
}


const isEmpty = (r: Rec | undefined) => !r || (!r.lines.length && !r.news.length && !r.sent.length);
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
    for (const [p, r] of Object.entries(kept)) if (!r.who || !Array.isArray(r.sent) || Date.now() - r.at > MAX_AGE) delete kept[p];
  }
  // 공용 PC: 다른 사람이 로그인했으면 앞사람이 적던 것은 보이지 않고 지운다
  const who = whoNow();
  const other = who ? Object.keys(kept).filter((p) => kept![p].who !== who) : [];
  if (other.length) {
    for (const p of other) delete kept[p];
    write(kept);
  }
  return kept;
}
const here = (): Rec | undefined => load()[location.pathname];
/** 이 화면의 표에 적던 것이 저장 공간에 적혀 있는가. 오류 화면의 안내가 쓴다 */
export const tableKept = (): boolean => !!here() && write(load());
/** 이 화면의 자리. 없으면 만든다(누가 적는지 모르는 화면에서는 적지 않는다) */
function mine(): Rec | undefined {
  const who = whoNow();
  if (!here() && who) load()[location.pathname] = { who, at: Date.now(), lines: [], news: [], sent: [] };
  return here();
}
const tell = () => watchers.forEach((f) => f());
/** 지금 적힌 것까지(옛 화면일 때) 저장 공간에 적는다 */
const flush = () => (stale && watched.size ? keepNow() : write(load()));
/** 꺼내 갔거나 버렸다: 남은 것만 저장 공간에 두고 알림을 고친다 */
function took() {
  flush();
  tell();
}

const rowsNow = () => [...watched].map((f) => f()).filter((r) => r !== null);
const recOf = (rows: Row[]): Now => ({ lines: rows.flatMap((r) => (r.line ? [r.line] : [])), news: rows.flatMap((r) => (r.fresh ? [r.fresh] : [])) });
/** 새로 적은 것을 앞에, 앞서 되살리지 못하고 남은 것을 뒤에. 같은 항목은 새로 적은 것 하나만 */
const join = (now: Now, left: Now | undefined): Now => ({
  lines: [...now.lines, ...(left?.lines ?? []).filter((l) => !now.lines.some((x) => x.num === l.num))],
  news: [...now.news, ...(left?.news ?? [])],
});
/** 지금 적힌 것을 적어 둔다. 앞서 되살리지 못하고 남은 것도 함께 둔다 */
function keepNow(): boolean {
  if (live?.path === location.pathname) return write(load()); // 방금 보낸 것에 이미 들어 있다. 또 적으면 새 항목이 두 벌이 된다
  const rec = mine();
  return !!rec && write({ ...load(), [location.pathname]: { ...rec, at: Date.now(), ...join(recOf(rowsNow()), rec) } });
}

/** 항목이 떠 있는 동안 걸어 둔다. 저장할 것이 없으면(고친 것 없음) null 을 돌려주는 함수를 받는다. 돌려준 함수로 뗀다 */
export function watchRow(get: () => Row | null): () => void {
  watched.add(get);
  return () => void watched.delete(get);
}

/** 옛 화면이라 저장이 안 됐다: 지금 적힌 것을 모두 적어 둔다. 뒤에 더 적은 것은 화면을 떠날 때 다시 적는다 */
export function markStaleRows() {
  stale = true;
  keepNow();
}

/** 이 폼의 적던 내용이 표뿐이고 모두 적어 두었나(그러면 새로고침 때 「떠날까요?」를 묻지 않는다) */
export const rowsKept = (form: string) => stale && rowsNow().some((r) => r.form === form) && keepNow();

/** 화면을 떠나는 순간(pagehide). 오류 화면으로 바뀌어 표가 없으면 앞서 적어 둔 것을 그대로 둔다 */
export function keepOnLeave() {
  if (stale && watched.size) keepNow();
}

/**
 * 「떠날까요?」에 떠나기로 했다: 지금 표에 적힌 것은 버린다(뒤이은 pagehide 가 다시 적지 않게 stale 도 푼다).
 * 표에 자리가 없어 알리기만 한 것은 남긴다: 검색 「초기화」로 자리를 찾아 주려는 참일 수 있다
 */
export function leaveRows() {
  stale = false;
  write(load());
}

/** 남은 것 알림에서 「지우기」. 저장됐는지 아직 모르는 것은 남긴다. dup: 이미 등록된 항목 알림의 「지우기」 */
export function dropLeft(dup = false) {
  const rec = here();
  if (rec) {
    if (dup) rec.news = rec.news.filter((k) => !k.dup);
    else Object.assign(rec, { lines: [], news: rec.news.filter((k) => k.dup || unsure(k)) });
  }
  took();
}

/** 화면을 옮길 때마다 부른다: 다른 사람이 로그인했으면 앞사람이 적던 것을 지운다(표가 있는 화면을 열지 않아도) */
export const dropOthers = () => void load();

/** 로그아웃했다: 이 창에 적어 둔 것을 모두 지운다 */
export function clearRows() {
  kept = {};
  live = null;
  setLock(null);
  stale = false;
  write(kept);
  tell();
}

/**
 * 폼을 보내는 순간: 이 화면의 표에 적던 것을 보내기 전에 적어 둔다(보낸 뒤에는 표가 사라지거나 창이 닫혀 적을 수 없다).
 * 어떤 폼이든 그렇다: 저장 뒤 돌아오는 화면은 새로 그려지므로, 항목 삭제처럼 표가 아닌 폼을 보내도 표에 적던 것이 사라진다.
 * 앞서 보낸 저장의 답이 아직 안 왔으면 false: 보내지 않는다
 */
export function rememberSent(form: { id: string; token?: string }): boolean {
  if (atTable && !lockTable()) return false;
  live = null;
  const rows = rowsNow();
  const rec = rows.length ? mine() : undefined;
  if (!rec) return true;
  const bulk = rows.some((r) => r.form === form.id);
  const id = `${Date.now()}-${Math.random()}`;
  const del = /^del-(\d+)$/.exec(form.id)?.[1];
  rec.at = Date.now();
  rec.sent.push({ id, at: rec.at, ...recOf(rows), ...(bulk ? { token: form.token ?? "" } : {}), ...(del ? { del: Number(del) } : {}) });
  live = { path: location.pathname, id };
  write(load());
  return true;
}

/** 보낸 것이 끝났고 표가 그대로 떠 있다(적던 것도 표에 그대로다): 적어 둔 것은 필요 없다 */
export function forgetSent() {
  const rec = live && load()[live.path];
  if (rec) rec.sent = rec.sent.filter((s) => s.id !== live!.id);
  live = null;
  setLock(null);
  flush();
}
/**
 * 답을 기다리던 폼이 화면에서 사라졌다(예: 삭제한 항목의 폼). 화면이 새로 그려졌으면 arrive 가, 오류 화면이면 sentFailed 가 정한다.
 * 그 둘이 아니면 표는 그대로 떠 있다: 여기서 끝낸다. 그러지 않으면 표가 잠긴 채 남는다
 */
export function sentGone() {
  const was = live?.id;
  const held = lock;
  queueMicrotask(() => {
    if (!atTable || lock !== held || live?.id !== was) return;
    forgetSent();
  });
}

const same = (k: KeptNew) => k.sent === undefined || k.sent === valsKey(k.vals);
/**
 * 보낸 것이 어떻게 됐는지 알았다. done: 저장이 끝난 표들. "notRun" = 서버가 이번 저장을 돌리지 않은 것이 확실하다
 * (그 앞에 따로 보낸 새 항목은 여전히 모른다: sent 가 남아 다음에 묻는다)
 */
function settle(rec: Rec, s: Sent, done: Set<string> | "notRun") {
  rec.sent = rec.sent.filter((x) => x.id !== s.id);
  if (live?.id === s.id) live = null;
  if (done !== "notRun" && s.token !== undefined && done.has(s.token)) return;
  // 표가 아닌 폼을 보냈으면 그 일이 됐든 안 됐든 표에 적던 것은 저장되지 않았다. 그 폼으로 지운 항목에 적던 것만 버린다
  const lines = (s.flash === "msg" && s.del ? s.lines.filter((l) => l.num !== s.del) : s.lines).map((l) => (s.flash === "error" ? { ...l, told: true } : l));
  const news = done === "notRun" ? s.news : s.news.flatMap((k) => {
    if (done.has(k.once)) return same(k) ? [] : [{ ...k, dup: true }];
    const back = s.token !== undefined ? { ...k, sent: k.sent ?? valsKey(k.vals) } : k;
    sure.add(back);
    return [back];
  });
  Object.assign(rec, join({ lines, news }, rec));
}
/** 저장됐는지 물을 표: 「일괄 저장」이면 그 표와 새 항목마다의 표, 아니면 앞서 보낸 적이 있는 새 항목의 표 */
const tokensOf = (s: Sent) => [...(s.token ? [s.token] : []), ...s.news.filter((k) => !k.dup && (s.token !== undefined || k.sent !== undefined)).map((k) => k.once)];

/** 표가 있는 화면이 (다시) 열렸다. flash: 함께 온 안내. 이 창에서 방금 보낸 것이면 그 안내가 결과다. 오류 안내면 새 항목이 정말 등록되지 않았는지 askPending 이 묻는다 */
export function arrive(flash: "msg" | "error" | null) {
  atTable = true;
  setLock(null);
  const rec = here();
  const s = live?.path === location.pathname ? rec?.sent.find((x) => x.id === live!.id) : undefined;
  live = null;
  if (rec && s && flash) {
    s.flash = flash;
    if (s.token !== undefined && flash === "msg") settle(rec, s, new Set([s.token]));
    else if (!tokensOf(s).length) settle(rec, s, new Set());
  }
  took();
}

let failed: { path: string; id: string } | null = null;
/**
 * 오류 화면이 떴다. notRun: 서버가 저장을 돌리지 않은 것이 확실하다(새 버전) → 되살릴 것으로 둔다.
 * 아니면 서버에 묻되, 저장이 끝났다는 답만 받아들인다: 아직 처리 중일 수 있어 「안 됐다」는 표가 있는 화면이 다시 열린 뒤 한 번 더 물어 정한다.
 * 저장이 끝난 것으로 확인되면 true
 */
export async function sentFailed(notRun: boolean): Promise<boolean> {
  if (live) failed = live;
  live = null;
  setLock(null);
  const rec = failed?.path === location.pathname ? here() : undefined;
  const s = rec?.sent.find((x) => x.id === failed!.id);
  if (!rec || !s) return false;
  if (!notRun) return (await askPending(true)).has(s.id);
  settle(rec, s, "notRun");
  took();
  return false;
}

/** 서버에 묻는다: 저장이 끝난 표들. 답을 못 받으면 null */
async function check(tokens: string[]): Promise<Set<string> | null> {
  if (!tokens.length) return new Set();
  try {
    const r = await fetch(`/submit-check?${new URLSearchParams(tokens.map((t) => ["token", t]))}`, { cache: "no-store" });
    const d = r.ok ? ((await r.json()) as { saved?: unknown }) : null;
    return Array.isArray(d?.saved) ? new Set(d.saved as string[]) : null;
  } catch {
    return null; // 연결 끊김: 그대로 두고 다음에 다시 묻는다
  }
}
/**
 * 저장됐는지 모르는 것을 서버에 묻는다. 답을 받은 것만 되살리거나 버리고, 못 받은 것은 그대로 둔다. 이 화면이 모르는 저장이 끝나 있던 것들을 돌려준다(표를 새로 불러오고 알린다).
 * savedOnly: 「일괄 저장」이 끝났다는 답만 받아들인다
 */
export async function askPending(savedOnly = false): Promise<Set<string>> {
  const path = location.pathname;
  const saved = new Set<string>();
  const now = here();
  // 「등록」의 답을 못 받은 채 옛 화면을 떠나며 적어 둔 새 항목: 이미 등록됐을 수 있으니 채우기 전에 함께 묻는다
  const ask = savedOnly ? [] : (now?.news.filter(unsure) ?? []);
  if (now && ask.length) {
    now.news = now.news.filter((k) => !ask.includes(k));
    now.sent.push({ id: `${Date.now()}-${Math.random()}`, at: Date.now(), lines: [], news: ask });
  }
  await Promise.all([...(now?.sent ?? [])].map(async (s) => {
    if (s.id === live?.id) return;
    if (!asking.has(s.id)) asking.set(s.id, check(tokensOf(s)));
    const done = await asking.get(s.id)!;
    asking.delete(s.id);
    if (!done) return;
    if (savedOnly && !(s.token !== undefined && done.has(s.token))) return;
    // 안내와 함께 돌아온 화면은 앞서 등록된 새 항목까지 이미 보이고 있다. 그 안내를 지우지 않게, 보낸 저장 자체가 끝난 것(안내가 틀렸다)만 알린다
    if ((s.token !== undefined && done.has(s.token)) || (done.size && !s.flash)) saved.add(s.id);
    // 묻는 사이 로그아웃했거나 다른 사람이 로그인했으면 없다
    const rec = load()[path];
    if (rec?.sent.includes(s)) settle(rec, s, done);
  }));
  took();
  return saved;
}

/** 이 항목에 적던 내용(있으면 꺼내 간다). ok: 지금 화면에서도 같은 뜻으로 채울 수 있나. 아니면 남겨 알린다 */
export function takeLine(num: number, ok: (k: KeptLine) => boolean = () => true): KeptLine | null {
  const rec = here();
  const i = rec?.lines.findIndex((l) => l.num === num) ?? -1;
  if (!rec || i < 0 || !ok(rec.lines[i])) return null;
  const [hit] = rec.lines.splice(i, 1);
  took();
  return hit;
}
/** 조정 항목만 더할 수 있는 화면에 보통 항목을 채우면 조정 항목으로 바뀌어 등록된다. 그런 것은 채우지 않고 알린다 */
export const fitsNew = (k: KeptNew, adjustOnly: boolean) => k.adj || !adjustOnly;
/** 새로 더해 적던 항목들(이 화면에 같은 뜻으로 채울 수 있는 것만 max 개까지 꺼내 간다). 이미 등록됐거나 등록됐는지 모르는 것은 꺼내지 않는다 */
export function takeNews(max: number, adjustOnly: boolean): KeptNew[] {
  const rec = here();
  const got = rec?.news.filter((k) => !k.dup && !unsure(k) && fitsNew(k, adjustOnly)).slice(0, max) ?? [];
  if (!rec || !got.length) return [];
  rec.news = rec.news.filter((k) => !got.includes(k));
  took();
  // 조정만 더하는 화면에서 적은 것은 보통 화면에서도 조정 항목으로 남게 「조정」을 켜 둔다
  return got.map((k) => (k.adjustOnly && !adjustOnly ? { ...k, vals: { ...k.vals, adj: true } } : k));
}
/** 이 화면에 적던 것 가운데 아직 자리를 찾지 못한 것 */
export const leftRows = (): Now => ({ lines: [...(here()?.lines ?? [])], news: (here()?.news ?? []).filter((k) => !unsure(k)) });
/** 보냈는데 저장됐는지 아직 모르는 것들(방금 보내 답을 기다리는 것은 뺀다) */
export function pendingRows(): Now[] {
  const rec = here();
  const alone = rec?.news.filter(unsure) ?? [];
  return [...(rec?.sent ?? []).filter((s) => s.id !== live?.id).map(({ lines, news }) => ({ lines, news })), ...(alone.length ? [{ lines: [], news: alone }] : [])];
}
export function watchLeft(f: () => void): () => void {
  watchers.add(f);
  return () => void watchers.delete(f);
}
