import { applySchema } from "./schema";
import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";

declare global {
  // eslint-disable-next-line no-var
  var __plant8Pool: Pool | undefined;
  // eslint-disable-next-line no-var
  var __plant8Schema: { done: Promise<void>; failedAt: number } | undefined;
}

/**
 * 운영(NODE_ENV=production: Cloud Run 서비스·가져오기 작업)에서는 접속 설정이 빠지면 기본값(root·빈 비밀번호)으로
 * 접속해 보지 않고 바로 멈춘다. 설정 누락이 「DB 접속 거부」가 아니라 무엇이 빠졌는지로 드러나게 한다(2026-12-16 점검 A-15).
 * 로컬 개발·자동 시험은 지금처럼 기본값을 쓴다.
 */
export function missingDbEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== "production") return [];
  const miss = ["DB_USER", "DB_PASSWORD", "DB_NAME"].filter((k) => !env[k]);
  if (!env.DB_SOCKET && !env.DB_HOST) miss.push("DB_SOCKET(또는 DB_HOST)");
  return miss;
}

function createPool(): Pool {
  const miss = missingDbEnv();
  if (miss.length) throw new Error(`DB 접속 설정이 빠졌습니다: ${miss.join(", ")}. 운영에서는 기본값으로 접속하지 않습니다.`);
  const socketPath = process.env.DB_SOCKET || undefined;
  return mysql.createPool({
    host: socketPath ? undefined : process.env.DB_HOST || "127.0.0.1",
    port: socketPath ? undefined : Number(process.env.DB_PORT || 3306),
    socketPath,
    user: process.env.DB_USER || "root",
    password: process.env.DB_PASSWORD || "",
    database: process.env.DB_NAME || "PLANT8_INTRANET",
    charset: "utf8mb4",
    timezone: "+09:00",
    dateStrings: true,
    connectionLimit: 5,
    decimalNumbers: true,
  });
}

export function pool(): Pool {
  if (!globalThis.__plant8Pool) globalThis.__plant8Pool = createPool();
  return globalThis.__plant8Pool;
}

/**
 * 새 표(app_*)를 서버가 DB를 처음 쓸 때 한 번 확인해 만든다 (정의는 sql/ 폴더 한 곳).
 * 배포 명령이 표 만들기를 따로 돌리지 않아도 되고, 트랜잭션 도중에 표를 만드는 일도 없다.
 * 실패하면 기록만 남기고 조회는 그대로 진행한다(표가 이미 있으면 문제없다). 1분 뒤 다시 시도한다.
 */
export function schemaReady(): Promise<void> {
  const cur = globalThis.__plant8Schema;
  if (cur && (!cur.failedAt || Date.now() - cur.failedAt < 60_000)) return cur.done;
  const state = { done: Promise.resolve(), failedAt: 0 };
  const p = pool();
  state.done = applySchema((sql) => p.query(sql)).catch((e) => {
    state.failedAt = Date.now();
    console.error("[schema] 표 확인 실패", e);
  });
  globalThis.__plant8Schema = state;
  return state.done;
}

export type Db = Pool | PoolConnection;
export type Row = RowDataPacket;

export async function rows<T>(sql: string, params: unknown[] = [], db: Db = pool()): Promise<T[]> {
  if (db === globalThis.__plant8Pool) await schemaReady();
  const [r] = await db.query<RowDataPacket[]>(sql, params);
  return r as unknown as T[];
}

export async function one<T>(sql: string, params: unknown[] = [], db: Db = pool()): Promise<T | undefined> {
  const r = await rows<T>(sql, params, db);
  return r[0];
}

export async function exec(sql: string, params: unknown[] = [], db: Db = pool()): Promise<ResultSetHeader> {
  if (db === globalThis.__plant8Pool) await schemaReady();
  const [r] = await db.query<ResultSetHeader>(sql, params);
  return r;
}

/**
 * 여러 표를 함께 바꾸는 작업은 한 트랜잭션으로 묶는다.
 * lock 을 주면 그 이름의 잠금(GET_LOCK, 10초 기다림)을 잡은 채로 한다 — 두 사람이 동시에 해도 차례로 돈다.
 * 잠금을 못 잡으면 busy()가 만든 오류를 던진다.
 */
export async function tx<T>(fn: (conn: PoolConnection) => Promise<T>, lock?: { name: string; busy: () => Error }): Promise<T> {
  await schemaReady();
  const conn = await pool().getConnection();
  try {
    if (lock) {
      const [r] = await conn.query<RowDataPacket[]>("SELECT GET_LOCK(?, 10) ok", [lock.name]);
      if (Number(r[0]?.ok) !== 1) throw lock.busy();
    }
    try {
      await conn.beginTransaction();
      const out = await fn(conn);
      await conn.commit();
      return out;
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      if (lock) await conn.query("SELECT RELEASE_LOCK(?)", [lock.name]);
    }
  } finally {
    conn.release();
  }
}

/** 한국 시간 "YYYY-MM-DD HH:MM:SS" — 계산은 dates.ts 한 곳 */
export { nowKst } from "./dates";
