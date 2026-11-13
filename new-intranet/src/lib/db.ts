import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from "mysql2/promise";

declare global {
  // eslint-disable-next-line no-var
  var __plant8Pool: Pool | undefined;
}

function createPool(): Pool {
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

export type Db = Pool | PoolConnection;
export type Row = RowDataPacket;

export async function rows<T>(sql: string, params: unknown[] = [], db: Db = pool()): Promise<T[]> {
  const [r] = await db.query<RowDataPacket[]>(sql, params);
  return r as unknown as T[];
}

export async function one<T>(sql: string, params: unknown[] = [], db: Db = pool()): Promise<T | undefined> {
  const r = await rows<T>(sql, params, db);
  return r[0];
}

export async function exec(sql: string, params: unknown[] = [], db: Db = pool()): Promise<ResultSetHeader> {
  const [r] = await db.query<ResultSetHeader>(sql, params);
  return r;
}

/** 여러 표를 함께 바꾸는 작업은 한 트랜잭션으로 묶는다. */
export async function tx<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool().getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (e) {
    await conn.rollback();
    throw e;
  } finally {
    conn.release();
  }
}

/** 한국 시간 "YYYY-MM-DD HH:MM:SS" (옛 시스템이 쓰던 형식) */
export function nowKst(d: Date = new Date()): string {
  const k = new Date(d.getTime() + 9 * 3600 * 1000);
  return k.toISOString().slice(0, 19).replace("T", " ");
}
