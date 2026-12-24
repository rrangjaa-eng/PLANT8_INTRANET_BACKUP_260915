/**
 * 자동 시험은 자료를 만들고 지운다. 운영 DB(Cloud SQL)에 연결된 채로는 시작하지 않는다.
 * 로컬 DB(.env.local, 127.0.0.1)에서만 돈다. DB에 닿지 않으면 DB 시험은 저마다 건너뛴다.
 */
import fs from "node:fs";
import mysql from "mysql2/promise";
import { connectionOptions, LOOPBACK } from "../src/lib/db";

export default async function guard() {
  if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
  const host = process.env.DB_HOST || "127.0.0.1";
  const stop = (why: string) => {
    throw new Error(`자동 시험을 시작하지 않았습니다: ${why}. 시험은 자료를 바꾸므로 로컬 사본 DB에서만 돌립니다.`);
  };
  if (process.env.DB_SOCKET) stop(`DB_SOCKET(${process.env.DB_SOCKET})으로 연결하도록 되어 있습니다`);
  if (!LOOPBACK.has(host)) stop(`DB_HOST가 이 컴퓨터가 아닙니다(${host})`);
  let c: mysql.Connection | undefined;
  try {
    // 시험이 쓰는 접속과 같은 설정으로 붙는다(로그인 방식 등이 달라 여기서만 못 붙고 넘어가면 막기가 빠진 채 시험이 돈다)
    c = await mysql.createConnection(connectionOptions({ database: undefined, connectTimeout: 3000 }));
  } catch {
    return; // DB가 없으면 DB 시험은 건너뛴다
  }
  try {
    // 이 컴퓨터로 이어 놓은 Cloud SQL(프록시)도 막는다
    const [r] = await c.query("SELECT @@version v, @@hostname h");
    const { v, h } = (r as { v: string; h: string }[])[0];
    if (/google/i.test(v) || process.env.CLOUD_SQL_CONNECTION_NAME) stop(`연결된 DB가 Cloud SQL입니다(${v}, ${h})`);
  } finally {
    await c.end().catch(() => {});
  }
}
