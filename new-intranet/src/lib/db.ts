import { AsyncLocalStorage } from "node:async_hooks";
import mysql, { type ConnectionOptions, type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { nowKst } from "./dates";
import { holdActing } from "./actorRole";
import { DuplicateSubmit, gate, giveBack, heldSig, keptResult, MADE_SQL, madeParams, noteSaved, noteTxFailed, takeToken, tokenKept, tokenWritten } from "./once";
import { errorSummary, logSlow, logWarn, scrubDbError } from "./log";
import { SLOW, secText } from "./slow";
import { newOnceToken } from "./onceToken";

declare global {
  // eslint-disable-next-line no-var
  var __plant8Pool: Pool | undefined;
}

/**
 * 운영(NODE_ENV=production: Cloud Run 서비스·가져오기 작업)에서는 접속 설정이 빠지면 기본값(root·빈 비밀번호)으로
 * 접속해 보지 않고 바로 멈춘다. 설정 누락이 「DB 접속 거부」가 아니라 무엇이 빠졌는지로 드러나게 한다.
 * 로컬 개발·자동 시험은 지금처럼 기본값을 쓴다.
 */
export function missingDbEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== "production") return [];
  const miss = ["DB_USER", "DB_PASSWORD", "DB_NAME"].filter((k) => !env[k]);
  if (!env.DB_SOCKET && !env.DB_HOST) miss.push("DB_SOCKET(또는 DB_HOST)");
  return miss;
}

/**
 * DB 접속 설정 한 곳. 웹(pool)·가져오기 작업의 지문·잠금 연결·구버전 자료 넣기가 모두 이것으로 접속한다.
 * 어디로·누구로 접속하는지, 빠진 설정 검사, 글자 모음·시간대가 같다. 읽는 모양(dateStrings 등)만 부르는 곳이 more 로 더한다.
 * (예전에는 세 곳이 따로 만들어, DB_USER 가 빠지면 웹은 「DB_USER가 빠졌습니다」, 지문 단계는 「Access denied for user ''」로 달랐다)
 */
export function connectionOptions(more: ConnectionOptions = {}): ConnectionOptions {
  const miss = missingDbEnv();
  if (miss.length) throw new Error(`DB 접속 설정이 누락되었습니다: ${miss.join(", ")}. 운영에서는 기본값으로 접속하지 않습니다.`);
  const socketPath = process.env.DB_SOCKET || undefined;
  const host = socketPath ? undefined : process.env.DB_HOST || "127.0.0.1";
  return {
    host,
    port: socketPath ? undefined : Number(process.env.DB_PORT || 3306),
    socketPath,
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "PLANT8_INTRANET",
    charset: "utf8mb4",
    timezone: "+09:00",
    // MySQL 8 기본 로그인 방식(caching_sha2_password)은 처음 한 번 서버의 공개 열쇠를 받아 비밀번호를 암호로 보낸다.
    // mysql2 는 그 열쇠를 TLS 없이 받는 것을 막는다(네트워크 중간에서 열쇠를 바꿔치기하면 비밀번호를 알아낼 수 있어서).
    // 운영 웹·작업은 Cloud SQL 소켓(DB_SOCKET)이라 해당 없음. Cloud Shell 도구는 같은 기계의 Cloud SQL 프록시(127.0.0.1, 프록시가
    // Cloud SQL까지 암호화), 자동 시험은 같은 기계의 시험 DB라 바꿔치기할 네트워크 중간이 없다 → 같은 기계 접속만 열쇠 받기를 허용
    ...(host && LOOPBACK.has(host) ? { allowPublicKeyRetrieval: true } : {}),
    ...more,
  };
}
/** 같은 기계 주소. 자동 시험의 운영 DB 막기(tests/guard.ts)도 이 목록을 쓴다 */
export const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost"]);

/**
 * 연결마다 고정하는 DB 설정. Cloud SQL 기본값에 기대지 않는다.
 * 엄격 검사: 칸보다 긴 값·틀린 날짜를 잘라 넣지 않고 오류로 낸다(MySQL 8.0 기본값과 같은 목록, 자동 시험 DB도 이 값).
 * 가져오기가 옛 자료를 옮기려고 엄격 검사를 잠시 끌 때는 끝나면 되돌린다(scripts/syncMerge.ts). 그래도 한 번 더 지키려고
 * 연결을 돌려받을 때가 아니라 새로 만들 때 이 값을 넣는다.
 */
export const STRICT_SQL_MODE = "ONLY_FULL_GROUP_BY,STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION";

/**
 * DB가 멈췄을 때 화면이 묶이는 시간의 한도. 이 시간이 지나면 그 질의를 끊고 오류로 낸다.
 * 접속: 10초. 질의 하나: 30초(rows·one·exec). 저장이 다른 사람 잠금을 기다리는 시간: 15초(innodb_lock_wait_timeout).
 * 예전에는 한도가 없어 Cloud Run 요청 한도(300초)까지 화면이 멈춰 있었다.
 */
export const DB_LIMITS = { connectMs: 10_000, queryMs: 30_000, lockWaitSec: 15, acquireMs: 10_000, nameLockSec: 10 } as const;

/**
 * 한 서버(Cloud Run 인스턴스, 최대 2대)가 쓰는 DB 연결 수. 화면 하나가 질의 여러 개를 동시에 보내므로(Promise.all) 직원 10명이
 * 함께 열면 5개로는 모자랐다. 2대 × 10 + 가져오기 작업 10 = 30개로 운영 DB 연결 한도보다 훨씬 작다.
 */
export const POOL_SIZE = 10;

/** 연결을 기다리다 한도(DB_LIMITS.acquireMs)를 넘긴 때. 화면 문구는 action.dbMessage 가 code 로 고른다 */
export class PoolBusy extends Error {
  code = "POOL_WAIT_TIMEOUT";
  constructor() {
    super("DB 연결을 기다리다 한도를 넘김");
  }
}

/** 오래 걸린 저장의 진행 중 표시가 이미 치워졌다(saveGate.waitSavesDone). 그사이 전환이 시작됐을 수 있어 저장하지 않는다. 화면 문구는 action.dbMessage */
export class SaveExpired extends Error {
  code = "SAVE_EXPIRED";
  constructor() {
    super("저장이 너무 오래 걸려 진행 중 표시가 치워짐");
  }
}
/** 진행 중 표시를 새로 적는 간격. 질의 한도(30초)를 더해도 saveGate.SAVE_MAX_MIN 보다 훨씬 짧다 */
const GATE_TOUCH_MS = 60_000;
/** 관문을 지난 저장이 오래 걸리면 진행 중 표시를 새로 적는다. 연결을 받을 때마다와 확정 직전에 부른다(보통 저장은 1분 안에 끝나 아무것도 하지 않는다) */
async function keepGate(c: PoolConnection) {
  const g = gate();
  if (!g || Date.now() - g.at < GATE_TOUCH_MS) return;
  const [r] = await c.query<ResultSetHeader>({ sql: "UPDATE app_save_running SET started_at = ? WHERE id = ?", timeout: DB_LIMITS.queryMs }, [nowKst(), g.id]);
  if (!r.affectedRows) throw new SaveExpired();
  g.at = Date.now();
}

function createPool(): Pool {
  const p = mysql.createPool({ ...connectionOptions({ dateStrings: true, decimalNumbers: true, connectTimeout: DB_LIMITS.connectMs }), connectionLimit: POOL_SIZE });
  // 새 연결마다 한 번. 같은 연결의 다음 질의보다 먼저 돈다(연결 안의 명령은 차례로 돈다).
  // 설정을 못 넣으면 그 연결을 버린다: 엄격 검사 없는 연결로 저장하지 않게(버린 연결의 질의는 오류로 드러난다)
  p.pool.on("connection", (c) => {
    c.query(`SET SESSION sql_mode = '${STRICT_SQL_MODE}', SESSION innodb_lock_wait_timeout = ${DB_LIMITS.lockWaitSec}`, (err: unknown) => {
      if (err) c.destroy();
    });
  });
  return p;
}

export function pool(): Pool {
  if (!globalThis.__plant8Pool) globalThis.__plant8Pool = createPool();
  return globalThis.__plant8Pool;
}

export type Db = Pool | PoolConnection;
export type Row = RowDataPacket;

/**
 * 연결 묶음에서 연결 하나를 받는다. mysql2 는 연결이 다 쓰이고 있으면 끝없이 기다리게 해(대기 한도 설정이 없다), 잠금 하나가
 * 오래 걸리면 같은 서버의 모든 화면이 함께 멈췄다. 그래서 한도까지만 기다리고 PoolBusy 로 알린다. 늦게 온 연결은 바로 돌려준다.
 * 오래 기다렸으면 기록을 남긴다(어디서 막혔는지 경보·기록으로 보이게).
 */
export async function takeConn(p: Pool = pool(), limitMs: number = DB_LIMITS.acquireMs): Promise<PoolConnection> {
  const started = Date.now();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let received = false;
  const got = p.getConnection().then((c) => {
    received = true;
    if (timedOut) c.release();
    return c;
  });
  try {
    const c = await Promise.race([
      got,
      new Promise<never>((_, no) => {
        timer = setTimeout(() => {
          timedOut = true;
          no(new PoolBusy());
        }, limitMs);
      }),
    ]);
    const waited = Date.now() - started;
    if (waited >= SLOW.acquireMs) logSlow("db", `DB 연결을 받는 데 ${secText(waited)} 걸림(연결 ${POOL_SIZE}개가 모두 사용 중이었거나 새 연결이 늦음)`);
    try {
      await keepGate(c);
    } catch (e) {
      c.release();
      throw e;
    }
    return c;
  } catch (e) {
    const waited = Date.now() - started;
    if (e instanceof PoolBusy) logSlow("db", `DB 연결을 ${secText(limitMs)} 기다리다 멈춤(연결 ${POOL_SIZE}개가 모두 사용 중이거나 새 연결이 늦음)`);
    else if (!received && waited >= SLOW.acquireMs) logSlow("db", `DB 연결을 ${secText(waited)} 기다렸지만 받지 못함(${errorSummary(e)})`);
    got.catch(() => undefined); // 늦게 실패한 연결 받기가 처리 안 된 오류로 남지 않게
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** 지금 열려 있는 한 시점 읽기(snapshot). 끝난 뒤 늦게 온 질의는 묶음에서 새 연결을 받는다 */
const snaps = new AsyncLocalStorage<{ conn: PoolConnection; open: boolean }>();

/** 질의가 한도(DB_LIMITS.queryMs) 안에 답하지 않은 오류인가 */
const queryLate = (e: unknown) => (e as { code?: string } | null)?.code === "PROTOCOL_SEQUENCE_TIMEOUT";

/** 연결 묶음(pool)으로 부른 질의도 연결 받기 한도를 지킨다. 트랜잭션 연결을 넘기면 그 연결로 바로 */
async function onDb<T>(db: Db, run: (c: Db) => Promise<T>): Promise<T> {
  // 오류에 붙은 저장 문장·값은 여기서 떼고 던진다(log.scrubDbError)
  // 한도를 넘긴 연결은 버린다: mysql2 는 오류만 내고 연결은 그대로 두어, 뒤이은 질의·되돌리기가 답 없는 질의 뒤에 줄을 서서 한도 없이 기다린다
  const clean = (c: Db) => run(c).catch((e: unknown) => {
    if (queryLate(e) && !("getConnection" in c)) c.destroy();
    throw scrubDbError(e);
  });
  if (!("getConnection" in db)) return clean(db);
  const snap = snaps.getStore();
  if (snap?.open) return clean(snap.conn);
  const c = await takeConn(db);
  try {
    return await clean(c);
  } finally {
    c.release();
  }
}

export async function rows<T>(sql: string, params: unknown[] = [], db: Db = pool()): Promise<T[]> {
  const [r] = await onDb(db, (c) => c.query<RowDataPacket[]>({ sql, timeout: DB_LIMITS.queryMs }, params));
  return r as unknown as T[];
}

export async function one<T>(sql: string, params: unknown[] = [], db: Db = pool()): Promise<T | undefined> {
  const r = await rows<T>(sql, params, db);
  return r[0];
}

export async function exec(sql: string, params: unknown[] = [], db: Db = pool()): Promise<ResultSetHeader> {
  const [r] = await onDb(db, (c) => c.query<ResultSetHeader>({ sql, timeout: DB_LIMITS.queryMs }, params));
  if (r.affectedRows) wrote.add(db);
  return r;
}
/** 무엇인가 적은 연결. tx 가 커밋한 뒤 업무 자료를 저장했는지 가른다(once.noteSaved) */
const wrote = new WeakSet<Db>();
/** 문장마다 새로 읽는(READ COMMITTED) 트랜잭션이 열린 연결 */
const fresh = new WeakSet<Db>();
/**
 * 줄을 잠근 뒤 옆 표를 「그냥 읽어」 견주는 곳이 부른다. 보통 트랜잭션은 처음 읽은 때의 값을 끝까지 보여 주므로, 잠금을 기다리는 사이 끝난 저장을 모르고 예전 값과 견준다
 * (12-30 검토 1: 캘린더의 참여 직원). 화면에서는 두 사람이 겹쳐야만 드러나므로 여는 곳이 빠뜨리면 바로 멈춘다
 */
export function needsFreshReads(c: Db): void {
  if (!fresh.has(c)) throw new Error("줄을 잠근 뒤 옆 표를 읽는 저장은 tx 에 readCommitted 가 필요합니다.");
}
/**
 * 이 트랜잭션이 처음에 찾아 잡은 업체(이름 → 번호, masters.holdRefs). 뒤에서 이름으로 다시 찾으면 그사이 등록된 업체가 더해져,
 * 클라이언트까지 잡은 뒤 업체를 또 잡아 차례가 뒤집힌다. 연결은 다시 쓰이므로 트랜잭션을 열 때 비운다
 */
export const heldPartners = new WeakMap<Db, Map<string, number[]>>();
/** 잠그려고만 적는 문장(값은 바꾸지 않음, 예: repo/teamGate.ts). exec 로 적으면 아무것도 바꾸지 않은 저장도 저장된 것으로 센다 */
export async function execLock(sql: string, params: unknown[], c: Db): Promise<void> {
  await onDb(c, (x) => x.query({ sql, timeout: DB_LIMITS.queryMs }, params));
}

/**
 * 같은 서버 안에서 같은 이름 잠금을 기다리는 줄. 이름 잠금(GET_LOCK)은 연결을 하나 쥔 채 기다리므로, 같은 저장 5건이 몰리면
 * 기다리는 동안 연결 묶음이 바닥나 다른 사람의 화면 읽기까지 멈췄다(로컬 시험에서 화면 읽기 10건이 4초씩 멈춤).
 * 그래서 같은 서버 안에서는 연결 없이 메모리에서 차례를 기다리고, 차례가 오면 연결을 받아 GET_LOCK 을 잡는다
 * (GET_LOCK 은 서버 두 대 사이의 차례를 지킨다). 기다릴 수 있는 시간은 둘을 합쳐 DB_LIMITS.nameLockSec 이다.
 */
const localLocks = new Map<string, Promise<void>>();
async function localTurn(name: string, limitMs: number, busy: () => Error): Promise<() => void> {
  const prev = localLocks.get(name) ?? Promise.resolve();
  let release!: () => void;
  const done = new Promise<void>((r) => (release = r));
  const tail = prev.then(() => done);
  localLocks.set(name, tail);
  void tail.then(() => {
    if (localLocks.get(name) === tail) localLocks.delete(name);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([prev, new Promise<never>((_, no) => (timer = setTimeout(() => no(busy()), limitMs)))]);
    return release;
  } catch (e) {
    void prev.then(release); // 포기해도 줄 차례는 앞사람이 끝난 뒤 넘긴다(뒷사람이 앞사람과 겹치지 않게)
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 잠그는 차례(모든 저장과 가져오기가 같다. 거꾸로 잡으면 서로 기다린다. 다른 곳에는 이 차례를 다시 적지 않는다):
 *   이름 잠금 → 설정 문(settingGate.ts. 팀·세금 구분·리저브) → 직원(번호 순. 저장하는 사람 포함) → 프로젝트(번호 순) → 견적 항목 → 페이먼트 → 법인카드 사용
 *   → 고른 분류 → 업체 → 클라이언트 → 보유 카드(FOR SHARE).
 *   업체·클라이언트·카드 이름을 바꾸는 저장은 그 원본 줄을 먼저 잡고 쓰인 줄을 고친다. 이때 생기는 교착은 tx 가 한 번 다시 한다.
 * actorLater: 저장하는 사람의 자격을 여는 순간 보지 않고 fn 안에서 직접 본다(actorRole.holdActing·holdRole).
 * 직원 줄을 고치거나 설정 문을 잡는 저장만 쓴다: 그 저장은 잠그는 차례(설정 문 → 직원)를 지켜야 서로 기다리다 막히지 않는다
 * notSave: 직원이 저장한 것이 아니다(로그인의 실패 횟수·기록). 뒤이은 일이 실패해도 「저장했습니다」라고 답하지 않고, 누른 사람의 자격도 보지 않는다(붙지 못한 첨부 치우기는 그사이 팀이 바뀌었어도 해야 한다)
 */
type TxOpt = { readCommitted?: boolean; actorLater?: boolean; notSave?: boolean };
/**
 * 여러 표를 함께 바꾸는 작업은 한 트랜잭션으로 묶는다. 시작할 때 저장하는 사람의 자격이 그대로인지 먼저 본다(actorRole.holdActing).
 * lock 을 주면 그 이름의 잠금을 잡은 채로 한다 — 두 사람이 동시에 해도 차례로 돈다. 같은 서버 안에서는 연결 없이 줄을 서고(localTurn),
 * 차례가 오면 GET_LOCK 으로 다른 서버와도 차례를 지킨다. 합쳐 DB_LIMITS.nameLockSec 초 안에 못 잡으면 busy()가 만든 오류를 던진다
 * (그 사이 연결 받기는 따로 DB_LIMITS.acquireMs 까지 기다린다).
 * opt.readCommitted: 이 트랜잭션만 READ COMMITTED 로 연다. 행을 잠근 뒤 세는 일(지우기 전 「쓰는 곳이 남았나」)이
 * 트랜잭션 처음의 사진이 아니라 잠금을 얻은 뒤 커밋된 자료를 보게 한다(masters.deleteUnused).
 * 또 색인 없는 칸으로 고르는 UPDATE·DELETE 가 훑은 줄 전부를 잠가 다른 프로젝트의 줄 추가까지 막는 일을 없앤다.
 * 교착(1213)으로 DB가 되돌린 트랜잭션은 한 번 다시 한다. 그래서 fn 은 DB 일만 하고(메일 보내기 같은 바깥 일은 tx 밖에서), 두 번 돌아도 같은 결과여야 한다
 * (fn 밖의 변수에 쌓는 값은 fn 처음에 비운다. 예: settings.saveSettings 의 changed).
 */
export async function tx<T>(fn: (conn: PoolConnection) => Promise<T>, lock?: { name: string; busy: () => Error }, opt: TxOpt = {}): Promise<T> {
  const deadline = Date.now() + DB_LIMITS.nameLockSec * 1000;
  let leave: (() => void) | undefined;
  try {
    if (lock) leave = await localTurn(lock.name, DB_LIMITS.nameLockSec * 1000, lock.busy);
    try {
      return await txOn(fn, lock, opt, deadline);
    } catch (e) {
      // 교착(1213): 두 저장이 서로의 잠금을 기다려 DB가 한쪽을 통째로 되돌린 것. 되돌려졌으니 한 번 더 하면 대개 된다.
      // 직원에게 「다시 저장해 주세요」를 보이는 대신 여기서 한 번만 다시 한다(그래도 막히면 그 오류를 알린다)
      if ((e as { errno?: number }).errno !== 1213) throw e;
      logWarn("db", "교착으로 되돌려진 저장을 한 번 다시 함");
      return await txOn(fn, lock, opt, Math.max(deadline, Date.now() + 1000));
    }
  } catch (e) {
    noteTxFailed();
    throw e;
  } finally {
    leave?.();
  }
}

/**
 * 여러 표를 한 시점의 값으로 읽는다(읽기만). 표마다 따로 읽으면 그사이 끝난 저장이 끼어 옛 값과 새 값이 한 화면에 섞인다.
 * 안에서 부른 rows·one 은 연결을 넘기지 않아도 이 시점으로 읽으므로, 화면은 읽는 곳을 이것으로 감싸기만 하면 된다.
 * 이미 한 시점으로 읽는 중이면 그 시점을 이어 쓴다: 화면 전체를 감싼 안에서 목록(listPayments)이 스스로 감싸도 때가 갈리지 않고 연결도 더 쓰지 않는다.
 * 저장이 아니므로 두 번 눌림 방지 표(once.ts)를 가져가지 않고, 저장하는 사람의 직원 줄도 잠그지 않는다. 읽기만 열려 있어 안에서 exec 로 쓰면 DB 가 거절한다.
 */
export async function snapshot<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const outer = snaps.getStore();
  if (outer?.open) return fn(outer.conn);
  const conn = await takeConn();
  const at = { conn, open: true };
  let broken = false;
  try {
    await conn.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await conn.query("START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY");
    return await snaps.run(at, () => fn(conn));
  } finally {
    at.open = false;
    // 읽기뿐이라 되돌릴 것은 없다. 트랜잭션을 못 닫은 연결은 옛 사진을 쥔 채 남으므로 버린다
    await conn.rollback().catch(() => {
      broken = true;
      conn.destroy();
    });
    if (!broken) conn.release();
  }
}

async function txOn<T>(fn: (conn: PoolConnection) => Promise<T>, lock: { name: string; busy: () => Error } | undefined, opt: TxOpt, deadline: number): Promise<T> {
  const conn = await takeConn();
  let broken = false;
  let locked = false;
  try {
    if (lock) {
      const left = Math.max(1, Math.ceil((deadline - Date.now()) / 1000));
      const [r] = await conn.query<RowDataPacket[]>("SELECT GET_LOCK(?, ?) ok", [lock.name, left]);
      if (Number(r[0]?.ok) !== 1) throw lock.busy();
      locked = true;
    }
    const once = takeToken();
    const attempt = newOnceToken();
    wrote.delete(conn);
    heldPartners.delete(conn);
    try {
      fresh.delete(conn);
      if (opt.readCommitted) fresh.add(conn);
      if (opt.readCommitted) await conn.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await conn.beginTransaction();
      // 두 번 눌림 방지 표는 만드는 저장과 같은 트랜잭션에 적는다(once.ts). 같은 표가 먼저 커밋됐으면 멈춘다
      if (once) {
        try {
          await conn.query("INSERT INTO app_submit_token (token, created_at, body_sig, attempt, kept) VALUES (?, ?, ?, ?, ?)", [once, nowKst(), heldSig() ?? null, attempt, tokenKept() ? 1 : 0]);
        } catch (e) {
          if ((e as { errno?: number }).errno === 1062) throw new DuplicateSubmit(once);
          throw e;
        }
      }
      if (!opt.actorLater && !opt.notSave) await holdActing(conn);
      const out = await fn(conn);
      const made = once && keptResult();
      if (made) await conn.query(MADE_SQL, [...madeParams(made), once]);
      await keepGate(conn);
      if (!(await commit(conn, once, attempt))) {
        broken = true;
        conn.destroy();
      }
      if (once) tokenWritten(once);
      if (once || (wrote.has(conn) && !opt.notSave)) noteSaved();
      return out;
    } catch (e) {
      if (once && !(e instanceof DuplicateSubmit)) giveBack(once);
      // 질의 한도(DB_LIMITS.queryMs)로 끊긴 연결은 되돌리기도 실패한다: 끊긴 트랜잭션은 DB가 되돌리므로 원래 오류를 알린다
      await conn.rollback().catch(() => {
        broken = true;
        conn.destroy(); // 이름 잠금(GET_LOCK)도 연결과 함께 풀린다
      });
      if (e instanceof Error && !(e instanceof CommitUnknown)) undone.add(e);
      throw scrubDbError(e);
    }
  } finally {
    // 잠금 풀기가 실패한 연결을 묶음에 돌려보내면 그 연결이 이름 잠금을 쥔 채 남아 같은 잠금의 저장이 모두 막힌다 → 버려서 함께 푼다
    if (locked && !broken) {
      await conn.query("SELECT RELEASE_LOCK(?)", [lock!.name]).catch(() => {
        broken = true;
        conn.destroy();
      });
    }
    if (!broken) conn.release();
  }
}

/** 쓰던 연결이 끊긴 오류인가. 트랜잭션 밖의 저장이면 저장됐는지 모른다 */
export const connLost = (e: unknown) => ["PROTOCOL_CONNECTION_LOST", "ETIMEDOUT", "ECONNRESET", "EPIPE"].includes((e as { code?: string } | null)?.code ?? "");
/** 이 오류로 끝난 트랜잭션은 되돌려진 것이 확실하다(커밋 전에 끊겼거나, 커밋되지 않은 것을 commit 이 확인함). 안내(action.dbMessage)가 「모른다」고 하지 않게 */
const undone = new WeakSet<Error>();
export const isUndone = (e: unknown) => e instanceof Error && undone.has(e);

/** 커밋하는 순간 연결이 끊겨 저장됐는지 알 수 없다. 안내(action.dbMessage)는 저장되지 않았다고 단정하지 않는다 */
export class CommitUnknown extends Error {
  code = "COMMIT_UNKNOWN";
  constructor() {
    super("커밋하는 순간 연결이 끊겨 저장됐는지 알 수 없음");
  }
}

/**
 * 커밋한다. 연결이 살아 있으면 true. 커밋을 보낸 뒤 답만 끊기면 DB 는 저장했을 수 있다: 예전엔 저장되지 않았다고 알려, 다시 누른 등록이 두 건이 됐다.
 * 같은 트랜잭션에 적은 한 번용 표(once)를 새 연결로 찾아 있으면 저장된 것(false: 이 연결은 버린다), 없으면 저장되지 않은 것이다
 * 표에 적힌 시도(attempt)가 다르면 이 저장은 되돌려지고 같은 표의 다른 전송이 저장한 것이다: 되돌려진 결과로 답하지 않고 그 저장의 결과로 답하게 한다(DuplicateSubmit)
 * (끊긴 트랜잭션이 아직 끝나지 않았으면 FOR SHARE 가 끝날 때까지 기다린다). 표가 없는 저장이거나 확인도 못 하면 CommitUnknown
 */
async function commit(conn: PoolConnection, once: string | undefined, attempt: string): Promise<boolean> {
  try {
    await conn.commit();
    return true;
  } catch (e) {
    if ((e as { fatal?: boolean }).fatal !== true) throw e;
    if (!once) throw new CommitUnknown();
    const hit = await rows<{ attempt: string | null }>("SELECT attempt FROM app_submit_token WHERE token = ? FOR SHARE", [once]).catch(() => null);
    if (!hit) throw new CommitUnknown();
    if (!hit.length) throw e;
    if (hit[0].attempt !== attempt) throw new DuplicateSubmit(once);
    return false;
  }
}

/**
 * DB 가 트랜잭션을 이미 통째로 되돌린 오류인가(교착, 연결 끊김, 한도를 넘겨 연결을 버림). 이런 오류를 삼키고 이어 가면 앞의 저장은 사라졌는데 저장됐다고 알린다(5차 검토 49).
 * 트랜잭션 안에서 오류를 삼키는 곳(변경 기록 등)은 이것이면 다시 던진다.
 */
export const txGone = (e: unknown) => {
  const d = (e ?? {}) as { errno?: number; fatal?: boolean };
  return d.errno === 1213 || d.fatal === true || queryLate(e);
};

/** 한국 시간 "YYYY-MM-DD HH:MM:SS" — 계산은 dates.ts 한 곳 */
export { nowKst } from "./dates";
