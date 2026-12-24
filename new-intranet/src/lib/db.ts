import mysql, { type ConnectionOptions, type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";
import { nowKst } from "./dates";
import { DuplicateSubmit, giveBack, takeToken, tokenWritten } from "./once";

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
  if (miss.length) throw new Error(`DB 접속 설정이 빠졌습니다: ${miss.join(", ")}. 운영에서는 기본값으로 접속하지 않습니다.`);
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
export const DB_LIMITS = { connectMs: 10_000, queryMs: 30_000, lockWaitSec: 15 } as const;

function createPool(): Pool {
  const p = mysql.createPool({ ...connectionOptions({ dateStrings: true, decimalNumbers: true, connectTimeout: DB_LIMITS.connectMs }), connectionLimit: 5 });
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

export async function rows<T>(sql: string, params: unknown[] = [], db: Db = pool()): Promise<T[]> {
  const [r] = await db.query<RowDataPacket[]>({ sql, timeout: DB_LIMITS.queryMs }, params);
  return r as unknown as T[];
}

export async function one<T>(sql: string, params: unknown[] = [], db: Db = pool()): Promise<T | undefined> {
  const r = await rows<T>(sql, params, db);
  return r[0];
}

export async function exec(sql: string, params: unknown[] = [], db: Db = pool()): Promise<ResultSetHeader> {
  const [r] = await db.query<ResultSetHeader>({ sql, timeout: DB_LIMITS.queryMs }, params);
  return r;
}

/**
 * 여러 표를 함께 바꾸는 작업은 한 트랜잭션으로 묶는다.
 * lock 을 주면 그 이름의 잠금(GET_LOCK, 10초 기다림)을 잡은 채로 한다 — 두 사람이 동시에 해도 차례로 돈다.
 * 잠금을 못 잡으면 busy()가 만든 오류를 던진다.
 * opt.readCommitted: 이 트랜잭션만 READ COMMITTED 로 연다. 행을 잠근 뒤 세는 일(지우기 전 「쓰는 곳이 남았나」)이
 * 트랜잭션 처음의 사진이 아니라 잠금을 얻은 뒤 커밋된 자료를 보게 한다(masters.deleteUnused).
 */
export async function tx<T>(fn: (conn: PoolConnection) => Promise<T>, lock?: { name: string; busy: () => Error }, opt: { readCommitted?: boolean } = {}): Promise<T> {
  const conn = await pool().getConnection();
  let broken = false;
  try {
    if (lock) {
      const [r] = await conn.query<RowDataPacket[]>("SELECT GET_LOCK(?, 10) ok", [lock.name]);
      if (Number(r[0]?.ok) !== 1) throw lock.busy();
    }
    const once = takeToken();
    try {
      if (opt.readCommitted) await conn.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await conn.beginTransaction();
      // 두 번 눌림 방지 표는 만드는 저장과 같은 트랜잭션에 적는다(once.ts). 같은 표가 먼저 커밋됐으면 멈춘다
      if (once) {
        try {
          await conn.query("INSERT INTO app_submit_token (token, created_at) VALUES (?, ?)", [once, nowKst()]);
        } catch (e) {
          if ((e as { errno?: number }).errno === 1062) throw new DuplicateSubmit(once);
          throw e;
        }
      }
      const out = await fn(conn);
      await conn.commit();
      if (once) tokenWritten(once);
      return out;
    } catch (e) {
      if (once && !(e instanceof DuplicateSubmit)) giveBack(once);
      // 질의 한도(DB_LIMITS.queryMs)로 끊긴 연결은 되돌리기도 실패한다: 끊긴 트랜잭션은 DB가 되돌리므로 원래 오류를 알린다
      await conn.rollback().catch(() => {
        broken = true;
        conn.destroy(); // 이름 잠금(GET_LOCK)도 연결과 함께 풀린다
      });
      throw e;
    } finally {
      if (lock && !broken) await conn.query("SELECT RELEASE_LOCK(?)", [lock.name]);
    }
  } finally {
    if (!broken) conn.release();
  }
}

/** 한국 시간 "YYYY-MM-DD HH:MM:SS" — 계산은 dates.ts 한 곳 */
export { nowKst } from "./dates";
