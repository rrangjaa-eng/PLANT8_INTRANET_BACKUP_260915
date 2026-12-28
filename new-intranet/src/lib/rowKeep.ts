/**
 * 페이먼트 표에 적던 내용(고친 항목·새 항목)을 새로고침·오류 화면·다시 로그인 너머로 넘기는 **하나뿐인 길**(2026-12-28 사용자 결정 「새 버전 안내 + 입력 유지」).
 * FormKeeper 는 표의 칸을 적어 두지도 채우지도 않는다(data-keep-own): 두 곳이 채우면 고치지 않은 항목까지 옛 값으로 바뀌어 남이 고친 것을 덮는다.
 *
 * 항목마다 「지금 적힌 것」을 돌려주는 함수를 걸어 두고(watchRow) 세 때에 브라우저(sessionStorage)에 적는다.
 *  1) 무엇이든 보내는 순간: 「일괄 저장」·삭제 같은 폼(rememberSent)도, 항목 하나의 「수정」「등록」「저장」(sendRow)도 **보내기 전에** 표 전체를 보낸 표(token)와 함께 sent 로 적는다.
 *     - 답이 오면 정한다. 답을 못 받으면(연결 끊김·새로고침·오류 화면·다시 로그인) 그 표로 서버에 묻는다(/submit-check).
 *       서버는 「끝났다」이거나 「끝나지 않았고 이제 끝날 수도 없다」 둘 중 하나로만 답한다(action.closeToken). 그래서 답은 나중에 바뀌지 않는다.
 *     - 답을 알기 전에는 되살리지도 버리지도 않는다. 그 자리에서 보낸 항목이면 표를 잠근 채 둔다: 모르는 채로 고쳐 다시 보내면 무엇이 저장됐는지 가를 수 없다.
 *  2) 화면이 떠나는 순간(pagehide): 옛 화면이라 저장이 안 됐거나(markStaleRows) 저장 뒤 표를 새로 불러오는 중(refreshTable)일 때.
 *  3) 적던 항목이 표에서 사라질 때(watchRow 를 뗄 때): 다른 사람이 지웠거나, 승인으로 잠겼거나, 검색 조건에서 벗어났다.
 * 되살릴 때는 고친 칸만 채운다(LineCells): 고치기 전 내용(base)과 그 지문(ver)을 함께 적어 두어 그사이 다른 사람이 고친 것을 안다.
 * 자리가 없는 것(검색 조건에 가려짐·그사이 삭제됨·잠김·뜻이 달라짐)은 지우지 않고 남겨 표 아래에서 알린다(KeptRowsNote).
 * 저장은 이 화면에서 한 번에 하나만 보낸다(lockTable).
 * 적은 사람(who)을 함께 적어, 다른 사람이 로그인하면 보이지 않고 지운다. 로그아웃하면 모두 지운다(clearRows).
 */
import type { Clash, Vals } from "@/lib/lineMerge";
import { whoNow } from "@/lib/who";

export type { Vals };
/**
 * name: 저장된 대분류·소분류 이름(표에 자리가 없을 때 어느 항목인지 알린다). open: 다른 사람과 겹쳐 아직 정하지 않은 칸.
 * told: 저장이 거절되어 돌아온 것이다(새 지문을 써야 한 번 더 눌러 저장된다). own: 승인 뒤 업체명만 고치는 칸이라 「일괄 저장」에 들지 않는다
 * cate: 분류를 바꿨으면 바꾼 대분류·소분류 이름(번호만으로는 표에 자리가 없을 때 무엇으로 바꿨는지 알릴 수 없다)
 */
export type KeptLine = { num: number; ver: string; name: string; base: Vals; vals: Vals; open?: Clash; told?: boolean; own?: boolean; cate?: string };
/**
 * once: 이 항목의 한 번용 표. 「등록」과 「일괄 저장」이 같은 표를 보낸다. name: 고른 대분류 이름
 * adj: 적던 때 조정 항목이었나(고른 것·마이너스 실행가·조정만 더하는 화면 모두). adjustOnly: 조정 항목만 더할 수 있는 화면(승인으로 잠긴 프로젝트)에서 적었나
 * old: 보낸 지 너무 오래되어 등록됐는지 알 수 없다(채우지 않고 알린다)
 */
export type KeptNew = { vals: Vals; once: string; name: string; adj: boolean; adjustOnly: boolean; old?: boolean };
type Row = { form: string; line?: KeptLine; fresh?: KeptNew };
type Now = { lines: KeptLine[]; news: KeptNew[] };
/** 항목 하나만 보냈으면 어느 것인가 */
type One = { num: number } | { once: string };
/**
 * token: 이 저장의 한 번용 표. 없으면 표에 적던 것을 저장하는 폼이 아니다(항목 삭제 등). one: 항목 하나만 보냈다. 없으면 「일괄 저장」이다.
 * del: 그 폼이 지우는 항목. flash: 함께 돌아온 안내
 */
type Sent = Now & { id: string; at: number; token?: string; one?: One; del?: number; flash?: "msg" | "error" };
type Rec = Now & { who: string; at: number; sent: Sent[] };
/** 화면 주소마다 하나 */
type Box = Record<string, Rec>;
/** 보낸 저장이 어떻게 됐나. old: 서버가 표를 지울 만큼 오래되어(action.pruneOnceTokens 이틀) 물어도 알 수 없다 */
export type Outcome = "saved" | "not" | "old";

const KEY = "p8rows";
const MAX_AGE = 2 * 60 * 60 * 1000;
/** 이보다 오래된 저장은 묻지 않는다. 서버가 표를 두는 기간보다 짧아야 한다(tests/row-keep.test.ts) */
export const ASK_LIMIT = 24 * 60 * 60 * 1000;

/** 한 번용 표. randomUUID 가 없는 브라우저에서도 같은 모양으로 만든다: 모양이 다르면 서버가 저장하지 않는다 */
export function newUuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
}

const watched = new Set<() => Row | null>();
/** 옛 화면이라 저장이 안 되는 화면인가(한 번 그러면 새로고침 전까지 계속 그렇다) */
let stale = false;
/** 저장한 뒤 표를 새로 불러오는 중인가. 실패하면 화면이 통째로 바뀌므로 그동안은 다른 항목에 적던 것을 지킨다 */
let refreshing = false;
/** 화면이 열릴 때 읽어 낸 것. 항목마다 하나씩 꺼내 가고 남은 것은 저장 공간에도 남는다 */
let kept: Box | undefined;
/** 이 창에서 방금 보내 답을 기다리는 것. 새로고침하면 없어져, 그때는 돌아온 안내 대신 서버에 묻는다 */
let live: { path: string; id: string } | null = null;
/** 항목 하나를 보냈는데 저장됐는지 확인하지 못했다(다시 물을 때까지 표를 잠가 둔다). 부르면 다시 묻는다 */
let retry: (() => void) | null = null;
const watchers = new Set<() => void>();
/** 서버에 묻는 중인 것 */
const asking = new Map<string, Promise<Outcome | null>>();

/* ───── 이 화면에서 저장은 한 번에 하나 ───── */
/** 페이먼트 표가 떠 있나(KeptRowsNote), 그 주소, 몇 번째로 열린 표인가 */
let atTable = false;
let tablePath = "";
let tableNo = 0;
let lock: object | null = null;
/** 앞서 보낸 저장이 어떻게 됐는지 모르는 동안의 잠금: 표가 열릴 때 잡고(arrive) 모두 알아 되살린 뒤 놓는다(askPending).
 * 그 전에 표를 고치거나 보내면, 이번에 보내지 않은 되살린 항목까지 이번 저장의 완료 처리로 비워진다 */
const CHECKING = {};
const lockWatchers = new Set<() => void>();
const setLock = (to: object | null) => {
  if (lock === to) return;
  lock = to;
  lockWatchers.forEach((f) => f());
};
export const tableLocked = () => lock !== null;
/** 앞서 보낸 저장을 확인하느라 잠겼나(방금 보낸 저장을 기다리는 것과 안내가 다르다) */
export const tableChecking = () => lock === CHECKING;
export function watchLock(f: () => void): () => void {
  lockWatchers.add(f);
  return () => void lockWatchers.delete(f);
}
/** 저장을 보내기 전에 잡는다. 다른 저장이 답을 기다리는 중이면 null(보내지 않는다). 돌려준 함수로 놓는다 */
function lockTable(): (() => void) | null {
  if (lock) return null;
  const me = {};
  setLock(me);
  return () => void (lock === me && setLock(null));
}
/** 표가 있는 화면을 떠났다(다른 화면·오류 화면으로 바뀜): 기다리던 답은 이 표로 오지 않는다 */
export function closeTable() {
  atTable = false;
  tableNo++;
  if (retry) live = retry = null; // 저장됐는지 모르는 것은 적어 둔 채로 두고, 다시 열린 표가 묻는다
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
const here = (path = location.pathname): Rec | undefined => load()[path];
/** 이 화면의 표에 적던 것이 저장 공간에 적혀 있는가. 오류 화면의 안내가 쓴다 */
export const tableKept = (): boolean => !!here() && write(load());
/** 이 화면의 자리. 없으면 만든다(누가 적는지 모르는 화면에서는 적지 않는다) */
function mine(path = location.pathname): Rec | undefined {
  const who = whoNow();
  if (!here(path) && who) load()[path] = { who, at: Date.now(), lines: [], news: [], sent: [] };
  return here(path);
}
const tell = () => watchers.forEach((f) => f());
/** 떠나는 순간 표에 적힌 것을 지켜야 하나 */
const keeping = () => stale || refreshing;
/** 지금 적힌 것까지(지켜야 할 때) 저장 공간에 적는다 */
const flush = () => (keeping() && watched.size ? keepNow() : write(load()));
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

/** 답을 기다리는 사이 표에서 사라진 항목. 보낸 것에 이미 들어 있으므로, 그것을 버릴 때(표가 그대로 남았다) 비로소 따로 적는다 */
let later: Row[] = [];
function stash(rows: Row[], path = tablePath) {
  const rec = rows.length ? mine(path) : undefined;
  if (!rec) return;
  Object.assign(rec, { at: Date.now(), ...join(recOf(rows), rec) });
  took();
}
/**
 * 항목이 떠 있는 동안 걸어 둔다. 저장할 것이 없으면(고친 것 없음·등록됐거나 뺐음) null 을 돌려주는 함수를 받는다. 돌려준 함수로 뗀다.
 * 표는 그대로인데 이 항목만 사라졌으면(그사이 삭제됨·잠김·검색 조건에서 벗어남) 적던 것을 적어 둔다: 다시 나타나면 채우고, 아니면 표 아래에서 알린다.
 * 화면을 떠난 것이면 버린다(「떠날까요?」가 이미 물었다). 단 표를 새로 불러오다 실패해 오류 화면으로 바뀐 것이면 지킨다
 */
export function watchRow(get: () => Row | null): () => void {
  watched.add(get);
  return () => {
    watched.delete(get);
    const row = atTable || refreshing ? get() : null;
    if (!row) return;
    const was = tableNo, path = tablePath, waiting = live !== null, broken = refreshing && !live;
    queueMicrotask(() => {
      if (watched.has(get) || (tableNo !== was && !broken)) return;
      if (waiting) later.push(row);
      else stash([row], path);
    });
  };
}

/** 옛 화면이라 저장이 안 됐다: 지금 적힌 것을 모두 적어 둔다. 뒤에 더 적은 것은 화면을 떠날 때 다시 적는다 */
export function markStaleRows() {
  stale = true;
  keepNow();
}

/** 이 폼의 적던 내용이 표뿐이고 모두 적어 두었나(그러면 새로고침 때 「떠날까요?」를 묻지 않는다) */
export const rowsKept = (form: string) => (keeping() || retry !== null) && rowsNow().some((r) => r.form === form) && keepNow();

/** 화면을 떠나는 순간(pagehide). 오류 화면으로 바뀌어 표가 없으면 앞서 적어 둔 것을 그대로 둔다 */
export function keepOnLeave() {
  if (keeping() && watched.size) keepNow();
}

/**
 * 「떠날까요?」에 떠나기로 했다: 지금 표에 적힌 것은 버린다(뒤이은 pagehide 가 다시 적지 않게 지킴도 푼다).
 * 표에 자리가 없어 알리기만 한 것은 남긴다: 검색 「초기화」로 자리를 찾아 주려는 참일 수 있다
 */
export function leaveRows() {
  stale = refreshing = false;
  write(load());
}

/** 남은 것 알림에서 「지우기」. 저장됐는지 아직 모르는 것(sent)은 남긴다. old: 등록됐는지 알 수 없는 항목 알림의 「지우기」 */
export function dropLeft(old = false) {
  const rec = here();
  if (rec) {
    if (old) rec.news = rec.news.filter((k) => !k.old);
    else Object.assign(rec, { lines: [], news: rec.news.filter((k) => k.old) });
  }
  took();
}

/** 화면을 옮길 때마다 부른다: 다른 사람이 로그인했으면 앞사람이 적던 것을 지운다(표가 있는 화면을 열지 않아도) */
export const dropOthers = () => void load();

/** 로그아웃했다: 이 창에 적어 둔 것을 모두 지운다 */
export function clearRows() {
  kept = {};
  live = null;
  later = [];
  setLock(null);
  stale = refreshing = false;
  write(kept);
  tell();
}

let warned = false;
/** 보내기 전에 표 전체를 적어 둔다. 브라우저가 적지 못하면 되살릴 수 없다고 먼저 알리고, 그래도 보낼지 묻는다(이 화면에서 한 번). false: 보내지 않는다 */
function put(s: Omit<Sent, "id" | "at" | keyof Now>): Sent | false {
  const rows = rowsNow();
  const sent: Sent = { id: `${Date.now()}-${Math.random()}`, at: Date.now(), ...recOf(rows), ...s };
  const rec = rows.length ? mine() : undefined;
  later = [];
  live = { path: location.pathname, id: sent.id };
  if (!rec) return sent;
  rec.at = sent.at;
  rec.sent.push(sent);
  if (write(load()) || warned) return sent;
  warned = window.confirm("이 브라우저의 저장 공간을 쓸 수 없어 적던 내용을 보관하지 못했습니다. 저장하다 연결이 끊기면 다시 채울 수 없습니다. 그래도 저장할까요?");
  if (warned) return sent;
  rec.sent = rec.sent.filter((x) => x !== sent);
  live = null;
  setLock(null);
  return false;
}
/**
 * 폼을 보내는 순간: 이 화면의 표에 적던 것을 보내기 전에 적어 둔다(보낸 뒤에는 표가 사라지거나 창이 닫혀 적을 수 없다).
 * 어떤 폼이든 그렇다: 저장 뒤 돌아오는 화면은 새로 그려지므로, 항목 삭제처럼 표가 아닌 폼을 보내도 표에 적던 것이 사라진다.
 * 앞서 보낸 저장의 답이 아직 안 왔으면 false: 보내지 않는다
 */
export function rememberSent(form: { id: string; token?: string }): boolean {
  if (atTable && !lockTable()) return false;
  live = null;
  if (!watched.size) return true;
  const bulk = rowsNow().some((r) => r.form === form.id);
  const del = /^del-(\d+)$/.exec(form.id)?.[1];
  return put({ ...(bulk ? { token: form.token ?? "" } : {}), ...(del ? { del: Number(del) } : {}) }) !== false;
}

export type Sending = {
  /** 답을 알았다: 표가 그대로 떠 있으니 적어 둔 것을 치우고 잠금을 푼다 */
  done: () => void;
  /** 로그인이 풀려 화면을 떠난다: 적어 둔 채로 둔다. 다시 로그인하면 묻는다 */
  away: () => void;
  /** 답을 못 받았다: 어떻게 됐는지 알 때까지 묻는다(그동안 표는 잠겨 있다) */
  outcome: () => Promise<Outcome>;
};
/** 항목 하나를 화면을 옮기지 않고 보내기 전에 부른다. 다른 저장이 답을 기다리는 중이면 null: 보내지 않는다 */
export function sendRow(token: string, one: One): Sending | null {
  const free = lockTable();
  const s = free && put({ token, one });
  if (!s) return null;
  const was = tableNo;
  return {
    done: () => {
      if (tableNo === was && live?.id === s.id) forgetSent(one);
      free();
    },
    away: () => {
      if (live?.id === s.id) live = null;
      free();
    },
    outcome: async () => {
      for (;;) {
        const o = await outcomeOf(s);
        if (o) return o;
        await new Promise<void>((go) => {
          if (tableNo !== was) return; // 표가 닫혔다: 다시 열린 표가 묻는다
          retry = () => {
            retry = null;
            tell();
            go();
          };
          tell();
        });
      }
    },
  };
}
/** 보낸 지 너무 오래되어 등록됐는지 알 수 없는 새 항목: 표에서 빼고 아래에서 알린다. 다시 등록하면 두 번 들어갈 수 있다 */
export const keepOld = (k: KeptNew) => stash([{ form: "", fresh: { ...k, old: true } }]);
/** 항목 하나가 저장됐는지 확인하지 못해 표를 잠가 두었나 */
export const lostRow = () => retry !== null;

/* 저장한 뒤 표를 새로 불러온다(합계·새로 등록된 항목). 실제로 불러오는 것은 KeptRowsNote 가 한다: 저장한 항목의 줄은 그사이 사라질 수 있다 */
let refresher: (() => void) | null = null;
export function onRefresh(f: () => void): () => void {
  refresher = f;
  return () => void (refresher === f && (refresher = null));
}
export function refreshTable() {
  refreshing = true;
  refresher?.();
}
/** 새로 불러오기가 끝났다 */
export function refreshed() {
  refreshing = false;
  flush();
}

/** 보낸 것이 끝났고 표가 그대로 떠 있다(적던 것도 표에 그대로다): 적어 둔 것은 필요 없다. one: 방금 보낸 항목. 그 항목은 표에서 사라졌어도 다시 적지 않는다 */
export function forgetSent(one?: One) {
  const rec = live && load()[live.path];
  if (rec) rec.sent = rec.sent.filter((s) => s.id !== live!.id);
  live = null;
  setLock(null);
  const gone = later.filter((r) => !(one && ("num" in one ? r.line?.num === one.num : r.fresh?.once === one.once)));
  later = [];
  if (gone.length) stash(gone);
  else took();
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

/** 이 저장에 든 항목인가 */
const inLine = (s: Sent, l: KeptLine) => s.token !== undefined && (s.one ? "num" in s.one && s.one.num === l.num : !l.own);
const inNews = (s: Sent, k: KeptNew) => s.token !== undefined && (!s.one || ("once" in s.one && s.one.once === k.once));
const sentCount = (s: Sent) => s.lines.filter((l) => inLine(s, l)).length + s.news.filter((k) => inNews(s, k)).length;
/**
 * 보낸 것이 어떻게 됐는지 알았다. 저장된 항목만 버리고, 함께 적던 나머지는 모두 되살릴 것으로 둔다.
 * 표가 아닌 폼을 보냈으면(token 없음) 그 일이 됐든 안 됐든 표에 적던 것은 저장되지 않았다. 그 폼으로 지운 항목에 적던 것만 버린다
 */
function settle(rec: Rec, s: Sent, how: Outcome) {
  rec.sent = rec.sent.filter((x) => x.id !== s.id);
  if (live?.id === s.id) live = null;
  const lines = s.lines
    .filter((l) => !(how === "saved" && inLine(s, l)) && !(s.flash === "msg" && l.num === s.del))
    .map((l) => (s.flash === "error" ? { ...l, told: true } : l));
  const news = s.news.flatMap((k) => {
    if (!inNews(s, k)) return [k];
    if (how === "saved") return [];
    // 「등록」의 표는 물으면서 취소됐다: 새 표로 바꾼다
    return [how === "old" ? { ...k, old: true } : s.one ? { ...k, once: newUuid() } : k];
  });
  Object.assign(rec, join({ lines, news }, rec));
}

/** 표가 있는 화면이 (다시) 열렸다. flash: 함께 온 안내. 이 창에서 방금 보낸 것이면 그 안내가 결과다. 오류 안내면 정말 저장되지 않았는지 askPending 이 묻는다(답만 끊긴 것일 수 있다) */
export function arrive(flash: "msg" | "error" | null) {
  atTable = true;
  refreshing = false;
  tablePath = location.pathname;
  const rec = here();
  const s = live?.path === location.pathname ? rec?.sent.find((x) => x.id === live!.id) : undefined;
  live = null;
  if (rec && s && flash) {
    s.flash = flash;
    if (s.token === undefined) settle(rec, s, "not");
    else if (flash === "msg") settle(rec, s, "saved");
  }
  setLock(rec?.sent.length ? CHECKING : null);
  took();
}

let failed: { path: string; id: string } | null = null;
/**
 * 오류 화면이 떴다. notRun: 서버가 저장을 돌리지 않은 것이 확실하다(새 버전) → 되살릴 것으로 둔다.
 * 아니면 서버에 묻는다. 답을 못 받으면 적어 둔 채로 두고, 표가 있는 화면이 다시 열릴 때 묻는다.
 * 저장이 끝난 것으로 확인되면 true
 */
export async function sentFailed(notRun: boolean): Promise<boolean> {
  if (live) failed = live;
  live = null;
  setLock(null);
  const rec = failed?.path === location.pathname ? here() : undefined;
  const s = rec?.sent.find((x) => x.id === failed!.id);
  if (!rec || !s) return false;
  const how = notRun ? "not" : await outcomeOf(s);
  // 묻는 사이 로그아웃했거나 앞서 부른 것이 이미 정했으면 다시 정하지 않는다
  const cur = load()[failed!.path];
  if (how && cur?.sent.includes(s)) {
    settle(cur, s, how);
    took();
  }
  return how === "saved";
}

/** 서버에 묻는다. 답을 못 받으면 null */
function outcomeOf(s: Sent): Promise<Outcome | null> {
  if (s.token === undefined) return Promise.resolve("not");
  const token = s.token;
  if (!asking.has(s.id))
    asking.set(s.id, (async () => {
      if (Date.now() - s.at > ASK_LIMIT) return "old" as const;
      try {
        const r = await fetch("/submit-check", { method: "POST", body: token, cache: "no-store" });
        const d = r.ok ? ((await r.json()) as { saved?: unknown }) : null;
        return typeof d?.saved === "boolean" ? (d.saved ? "saved" as const : "not" as const) : null;
      } catch {
        return null; // 연결 끊김: 그대로 두고 다음에 다시 묻는다
      }
    })().finally(() => asking.delete(s.id)));
  return asking.get(s.id)!;
}
/**
 * 저장됐는지 모르는 것을 서버에 묻는다. 답을 받은 것만 되살리거나 버리고, 못 받은 것은 그대로 둔다.
 * ids: 끝나 있던 저장(표를 새로 불러온다). saved·back: 그 저장들로 저장된 항목 수와 저장되지 않아 되살린 항목 수(오류 안내가 이미 알린 것은 세지 않는다)
 */
export async function askPending(): Promise<{ ids: Set<string>; saved: number; back: number }> {
  const path = location.pathname;
  const out = { ids: new Set<string>(), saved: 0, back: 0 };
  await Promise.all([...(here()?.sent ?? [])].map(async (s) => {
    if (s.id === live?.id) return;
    // 그 저장에 든 항목이 없으면(승인 뒤 업체명만 적던 채로 「일괄 저장」) 결과와 상관없이 모두 되살린다. 묻다가 답을 못 받으면 알릴 것도 없이 표만 잠긴다
    const n = sentCount(s);
    const how = n ? await outcomeOf(s) : "not";
    // 묻는 사이 로그아웃했거나 다른 사람이 로그인했거나 다른 곳에서 정했으면 없다
    const rec = load()[path];
    if (!how || !rec?.sent.includes(s)) return;
    if (how === "saved") (out.ids.add(s.id), (out.saved += n));
    else if (how === "not" && !s.flash) out.back += n;
    settle(rec, s, how);
  }));
  took();
  // 모두 알았고 되살리기도 끝났다(took 이 알려 항목마다 채웠다). 하나라도 모르면 잠근 채 두고 다시 묻는다
  if (lock === CHECKING && !here()?.sent.length) setLock(null);
  return out;
}

/** 표에 떠 있지만 이 화면에서 같은 뜻으로 저장할 수 없게 된 항목(예: 페이먼트에 묶여 「조정」을 바꿀 수 없음): 적던 것을 표에서 빼고 아래에서 알린다. 되살릴 때(takeLine 의 ok)와 같은 처리다 */
export const keepLine = (form: string, line: KeptLine) => stash([{ form, line }]);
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
/** 새로 더해 적던 항목들(이 화면에 같은 뜻으로 채울 수 있는 것만 max 개까지 꺼내 간다). 등록됐는지 알 수 없는 것은 꺼내지 않는다 */
export function takeNews(max: number, adjustOnly: boolean): KeptNew[] {
  const rec = here();
  const got = rec?.news.filter((k) => !k.old && fitsNew(k, adjustOnly)).slice(0, max) ?? [];
  if (!rec || !got.length) return [];
  rec.news = rec.news.filter((k) => !got.includes(k));
  took();
  // 조정만 더하는 화면에서 적은 것은 보통 화면에서도 조정 항목으로 남게 「조정」을 켜 둔다
  return got.map((k) => (k.adjustOnly && !adjustOnly ? { ...k, vals: { ...k.vals, adj: true } } : k));
}
/** 이 화면에 적던 것 가운데 아직 자리를 찾지 못한 것 */
export const leftRows = (): Now => ({ lines: [...(here()?.lines ?? [])], news: [...(here()?.news ?? [])] });
/** 지금 표에서 다른 내용을 적고 있는 항목인가(그래서 적어 둔 것을 채우지 못한다) */
export const busyLine = (num: number) => rowsNow().some((r) => r.line?.num === num);
/** 보냈는데 저장됐는지 아직 모르는 항목 수(방금 보내 답을 기다리는 것은 뺀다) */
export const pendingCount = () =>
  (here()?.sent ?? []).filter((s) => s.id !== live?.id || retry).reduce((n, s) => n + sentCount(s), 0);
/** 확인하지 못한 것을 다시 묻는다: 그 자리에서 보낸 항목 */
export const askAgain = () => retry?.();
export function watchLeft(f: () => void): () => void {
  watchers.add(f);
  return () => void watchers.delete(f);
}
