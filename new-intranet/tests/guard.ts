/**
 * 자동 시험은 자료를 만들고 지운다. 운영 DB(Cloud SQL)에 연결된 채로는 시작하지 않는다.
 * 로컬 DB(.env.local, 127.0.0.1)에서만 돈다. DB에 닿지 않으면 DB 시험은 모두 건너뛴다(도중에 닿게 되어도 시작하지 않는다).
 * 시험 DB는 운영과 같은 판(deploy/config.env DB_VERSION, 지금 MySQL 8.0)이어야 한다. 다른 판(MariaDB·MySQL 5.7·8.4)이면 시작하지 않는다:
 * 여러 표를 묶는 UPDATE 의 적용 순서·정규식·JSON 함수가 판마다 달라, 로컬에서 통과한 SQL 이 운영에서 다르게 돈 일이 있었다.
 * MySQL 8.0 을 로컬에 띄우는 법은 README 「검증」.
 */
import fs from "node:fs";
import mysql from "mysql2/promise";
import type { TestProject } from "vitest/node";
import { connectionOptions, LOOPBACK } from "../src/lib/db";

/** deploy/config.env 의 운영 DB 판(MYSQL_8_0) → "8.0" */
export function expectedDbVersion(configText = fs.readFileSync(new URL("../deploy/config.env", import.meta.url), "utf8")): string {
  const m = /^DB_VERSION=MYSQL_(\d+)_(\d+)$/m.exec(configText);
  if (!m) throw new Error("deploy/config.env 에 DB_VERSION(MYSQL_8_0 꼴)이 없습니다");
  return `${m[1]}.${m[2]}`;
}

/** 시험 DB 판이 운영과 다르면 까닭, 같으면 null. version = SELECT @@version */
export function dbVersionProblem(version: string, want = expectedDbVersion()): string | null {
  if (/mariadb/i.test(version)) return `시험 DB가 MariaDB(${version})입니다. 운영은 MySQL ${want}입니다`;
  if (!version.startsWith(`${want}.`)) return `시험 DB 판(${version})이 운영(MySQL ${want})과 다릅니다`;
  return null;
}

/** 이번 시험이 쥔 DB 이름 잠금: 쥔 연결의 번호와 DB 이름. 못 쥐었으면 null. dbUp.ts 가 이것을 보고 DB 시험을 시작한다 */
export type TestLock = { id: number; db: string } | null;
declare module "vitest" { export interface ProvidedContext { testLock: TestLock } }
/** 그 연결이 아직 잠금을 쥐고 있는가 */
export async function stillHeld(c: mysql.Connection, lock: NonNullable<TestLock>): Promise<boolean> {
  const [r] = await c.query("SELECT IS_USED_LOCK(SHA1(CONCAT('plant8:test:', ?))) id", [lock.db]);
  return Number((r as { id: number | null }[])[0].id) === lock.id;
}

/** 이 DB 를 쓰는 시험이 나 하나인가. 연결이 살아 있는 동안 쥔다(시험이 갑자기 죽어도 연결과 함께 풀린다). 포트가 다른 DB 는 서버가 달라 함께 돌 수 있다 */
export async function holdTestDb(c: mysql.Connection, db: string): Promise<boolean> {
  const [r] = await c.query("SELECT GET_LOCK(SHA1(CONCAT('plant8:test:', ?)), 0) ok", [db]);
  return Number((r as { ok: number | null }[])[0].ok) === 1;
}

export default async function guard(project: Pick<TestProject, "provide">) {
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
  } catch (e) {
    // 잠금 없이 시작했으면 나중에 닿아도 DB 시험을 하지 않는다: 그사이 다른 시험이 잠금을 얻어 돌고 있을 수 있다
    project.provide("testLock", null);
    console.warn(`시험 DB에 닿지 않아 DB 시험은 모두 건너뜁니다: ${(e as Error).message}`);
    return;
  }
  const conn = c;
  let held = false;
  try {
    // 이 컴퓨터로 이어 놓은 Cloud SQL(프록시)도 막는다
    const [r] = await c.query("SELECT @@version v, @@hostname h");
    const { v, h } = (r as { v: string; h: string }[])[0];
    if (/google/i.test(v) || process.env.CLOUD_SQL_CONNECTION_NAME) stop(`연결된 DB가 Cloud SQL입니다(${v}, ${h})`);
    const wrong = dbVersionProblem(v);
    if (wrong) throw new Error(`자동 시험을 시작하지 않았습니다: ${wrong}. 운영과 같은 판으로 시험해야 운영에서 다르게 도는 SQL 을 미리 잡습니다(README 「검증」).`);
    // 한 줄짜리 표(app_setting·app_cutover)를 서로 덮어 엉뚱하게 실패하므로 한 DB 에는 한 벌만 돌린다
    const db = String(connectionOptions().database);
    held = await holdTestDb(conn, db);
    if (!held) throw new Error(`자동 시험을 시작하지 않았습니다: 같은 DB(${db}, 포트 ${connectionOptions().port})에서 다른 시험이 돌고 있습니다. 끝난 뒤 다시 돌리거나 다른 포트의 DB 로 돌려 주세요.`);
    project.provide("testLock", { id: conn.threadId!, db });
  } finally {
    if (!held) await conn.end().catch(() => {});
  }
  conn.on("error", () => {}); // 시험 도중 연결이 끊기면 잠금도 풀린다: 남은 시험 파일은 dbUp 이 멈춘다
  return () => conn.end().catch(() => {});
}
