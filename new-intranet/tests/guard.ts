/**
 * 자동 시험은 자료를 만들고 지운다. 운영 DB(Cloud SQL)에 연결된 채로는 시작하지 않는다.
 * 로컬 DB(.env.local, 127.0.0.1)에서만 돈다. DB에 닿지 않으면 DB 시험은 저마다 건너뛴다.
 */
import fs from "node:fs";
import mysql from "mysql2/promise";

export default async function guard() {
  if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
  const host = process.env.DB_HOST || "127.0.0.1";
  const stop = (why: string) => {
    throw new Error(`자동 시험을 시작하지 않았습니다: ${why}. 시험은 자료를 바꾸므로 로컬 사본 DB에서만 돌립니다.`);
  };
  if (process.env.DB_SOCKET) stop(`DB_SOCKET(${process.env.DB_SOCKET})으로 연결하도록 되어 있습니다`);
  if (!["127.0.0.1", "localhost", "::1"].includes(host)) stop(`DB_HOST가 이 컴퓨터가 아닙니다(${host})`);
  let c: mysql.Connection | undefined;
  try {
    c = await mysql.createConnection({ host, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD, connectTimeout: 3000 });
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
