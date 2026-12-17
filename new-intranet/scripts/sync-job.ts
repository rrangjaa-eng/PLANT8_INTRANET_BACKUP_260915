/**
 * 주기 동기화(Cloud Run 작업). 옛 EC2가 버킷 sync/에 올린 최신 덤프에서 "바뀐 것만" 새 Cloud SQL에 반영한다.
 *   1) sync/ 에서 가장 최근 지문(.fp.txt)을 찾고, 이미 반영한 것이면 아무것도 안 한다
 *   2) 덤프를 따로 둔 DB(<DB>_aws_new)에 올리고, 그 DB의 지문을 원본 지문과 대조한다(다르면 실패)
 *   3) 지난번 덤프(<DB>_aws)와 견주어(이 기준이 지난번 덤프 지문과 다르면 그 덤프로 다시 만들고, 버킷에 없으면 멈춘다) 예전 인트라넷에서 추가·수정·삭제된 줄만 새 DB에 옮긴다 (scripts/syncMerge.ts)
 *      새 인트라넷에서 입력한 자료와 구버전(cafe24) 자료는 지우지 않는다
 *   4) 예전 인트라넷에서 새로 생겼거나 비밀번호가 바뀐 직원만 해시를 다시 만든다
 *   5) 이번 덤프를 다음 회차의 기준(<DB>_aws)으로 올리고 "반영함"으로 적는다
 *   6) 구버전(cafe24) 2025·2026 자료의 번호 기록(app_cafe24_row)이 없으면 넣거나 기록한다 (버킷 cafe24/import.sql.keep을 scripts/cafe24.ts로.
 *      기록이 있으면 파일을 읽지 않는다)
 * 안전장치:
 *   - 이미 반영한 것보다 오래된 덤프로는 되돌리지 않는다
 *   - 한 번에 한 회차만 돈다(DB 이름표 잠금). 전환이 20분 넘게 걸려 다음 회차가 겹쳐도 뒤 회차는 그냥 끝난다
 *   - REQUIRE_NEW=1 (넘어가는 날 마지막 실행): 새 덤프가 없거나 Cloud SQL이 바빠 미뤄지면 성공이 아니라 실패로 끝난다
 * 필요 환경 변수: PROJECT_ID BUCKET INSTANCE DB_NAME DB_USER DB_PASSWORD DB_SOCKET
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import mysql from "mysql2/promise";
import { pool, nowKst } from "../src/lib/db";
import { applyAppTables, rehash } from "./dbSetup";
import { widenOldColumns } from "../src/lib/schema";
import { setPassword } from "../src/lib/repo/members";
import { syncPartnerAccounts } from "../src/lib/repo/accounts";
import { normalizeLegacyValues } from "../src/lib/legacyNormalize";
import { cateOffOrphanSql, dbExists, ensureIdBands, mergeAws, promoteStage, retargetDump, settleImportedProjects, zeroDatesToNull } from "./syncMerge";
import { applyCafe24, CAFE24_OBJECT, checkCafe24 } from "./cafe24";
import { CUTOVER_WIPE, finishCutover, getCutover, markCutoverRunning, noteSyncCheck, noteSyncFail, noteSyncRun, recordCutoverDone, releaseCutover, takeCutover } from "../src/lib/cutover";

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`환경 변수 ${k}가 없습니다`);
  return v;
};
const STORAGE = process.env.STORAGE_BASE || "https://storage.googleapis.com";
const SQLADMIN = process.env.SQLADMIN_BASE || "https://sqladmin.googleapis.com";
const METADATA = process.env.METADATA_BASE || "http://metadata.google.internal";
const log = (m: string) => console.log(`[sync] ${m}`);
// 구버전(cafe24) 자료 파일이 버킷에 없으면 화면 기록에도 드러낸다(작업 기록에만 남으면 빠진 줄 모름)
const cafe24Note = (r: "none" | "ok") => (r === "none" ? " · 구버전 자료 파일이 버킷에 없어 확인 못 함(deploy/upload-cafe24.sh)" : "");

let tokenCache: { v: string; exp: number } | undefined;
async function token() {
  if (process.env.GCP_TOKEN) return process.env.GCP_TOKEN;
  if (tokenCache && tokenCache.exp > Date.now() + 60_000) return tokenCache.v;
  const r = await fetch(`${METADATA}/computeMetadata/v1/instance/service-accounts/default/token`, {
    headers: { "Metadata-Flavor": "Google" },
  });
  if (!r.ok) throw new Error(`토큰 실패 ${r.status}`);
  const j = (await r.json()) as { access_token: string; expires_in: number };
  tokenCache = { v: j.access_token, exp: Date.now() + j.expires_in * 1000 };
  return j.access_token;
}

async function api(url: string, init: RequestInit = {}) {
  return fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${await token()}` } });
}

async function listSync(bucket: string): Promise<string[]> {
  const names: string[] = [];
  let page = "";
  do {
    const q = new URLSearchParams({ prefix: "sync/", fields: "items(name),nextPageToken" });
    if (page) q.set("pageToken", page);
    const r = await api(`${STORAGE}/storage/v1/b/${bucket}/o?${q}`);
    if (!r.ok) throw new Error(`버킷 목록 실패 ${r.status} ${await r.text()}`);
    const j = (await r.json()) as { items?: { name: string }[]; nextPageToken?: string };
    names.push(...(j.items || []).map((i) => i.name));
    page = j.nextPageToken || "";
  } while (page);
  return names;
}

async function readObject(bucket: string, name: string): Promise<string | null> {
  const r = await api(`${STORAGE}/storage/v1/b/${bucket}/o/${encodeURIComponent(name)}?alt=media`);
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`읽기 실패 ${name} ${r.status}`);
  return r.text();
}

async function writeObject(bucket: string, name: string, body: string) {
  const r = await api(`${STORAGE}/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: { "Content-Type": "text/plain; charset=utf-8" },
    body,
  });
  if (!r.ok) throw new Error(`쓰기 실패 ${name} ${r.status} ${await r.text()}`);
}

async function importDump(project: string, instance: string, uri: string, database: string) {
  const r = await api(`${SQLADMIN}/v1/projects/${project}/instances/${instance}/import`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ importContext: { fileType: "SQL", uri, database } }),
  });
  const body = await r.text();
  if (r.status === 409) return "busy" as const; // 다른 가져오기·백업이 진행 중이면 다음 회차에
  if (!r.ok) throw new Error(`가져오기 요청 실패 ${r.status} ${body}`);
  const op = JSON.parse(body) as { name: string };
  for (let i = 0; i < 180; i++) {
    await new Promise((res) => setTimeout(res, Number(process.env.POLL_MS || 5000)));
    const s = await api(`${SQLADMIN}/v1/projects/${project}/operations/${op.name}`);
    const j = (await s.json()) as { status: string; error?: { errors?: { message: string }[] } };
    if (j.status === "DONE") {
      if (j.error) throw new Error(`가져오기 실패: ${(j.error.errors || []).map((e) => e.message).join("; ")}`);
      return "done" as const;
    }
  }
  throw new Error("가져오기가 15분 안에 끝나지 않았습니다");
}

/** deploy/fingerprint.sql을 mysql --batch --skip-column-names와 같은 모양으로 낸다. */
export async function fingerprint(database = process.env.DB_NAME): Promise<string> {
  const file = path.join(__dirname, "..", "deploy", "fingerprint.sql");
  const sql = fs.readFileSync(file, "utf8").replace(/^--.*$/gm, "");
  const c = await mysql.createConnection({
    socketPath: process.env.DB_SOCKET || undefined,
    host: process.env.DB_SOCKET ? undefined : process.env.DB_HOST || "127.0.0.1",
    port: process.env.DB_SOCKET ? undefined : Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database,
    charset: "utf8mb4",
    dateStrings: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
  });
  try {
    const out: string[] = [];
    for (const stmt of sql.split(";").map((s) => s.trim()).filter(Boolean)) {
      const [r] = await c.query({ sql: stmt, rowsAsArray: true });
      for (const row of r as unknown[][]) out.push(row.map((v) => (v === null ? "NULL" : String(v))).join("\t"));
    }
    return out.join("\n");
  } finally {
    await c.end();
  }
}

const norm = (s: string) => s.replace(/\r/g, "").trim();
/**
 * 마지막으로 반영한 덤프의 지문은 state/ 에 따로 둔다(G5-03 보완). 버킷은 sync/ 를 이틀 뒤 지우므로
 * 이틀 넘게 반영하지 못하면 sync/<덤프>.fp.txt 가 없어 기준(<DB>_aws)이 멀쩡해도 견줄 수 없게 된다.
 * 첫 줄은 덤프 이름이라, state/last-imported.txt 와 어긋나면(적다가 멈춤) 쓰지 않고 버킷의 지문을 본다.
 */
const IMPORTED_FP = "state/last-imported-fp.txt";
async function recordImported(bucket: string, latest: string, fp: string) {
  await writeObject(bucket, IMPORTED_FP, `${latest}\n${fp}`);
  await writeObject(bucket, "state/last-imported.txt", latest);
  await writeObject(bucket, "state/last-ok.txt", `${latest}\n${new Date().toISOString()}`);
}
async function importedFingerprint(bucket: string, last: string): Promise<string> {
  if (!last) return "";
  const kept = norm((await readObject(bucket, IMPORTED_FP)) || "");
  const nl = kept.indexOf("\n");
  if (nl > 0 && kept.slice(0, nl) === last) return norm(kept.slice(nl + 1));
  return norm((await readObject(bucket, last)) || "");
}

const kst = (d: Date) => nowKst(d);
/** 넘어가는 날 마지막 실행에서는 "할 일 없음"도 실패로 본다 */
function skip(msg: string) {
  if (process.env.REQUIRE_NEW === "1") throw new Error(`${msg} (REQUIRE_NEW=1: 최신 자료가 반영되지 않았습니다)`);
  log(msg);
}

/** 버킷의 덤프를 받아 DB 이름만 바꿔 다시 올리고(sync/staged/), 그 DB로 가져온다. 덤프는 --databases로 떠서 원래 DB 이름이 박혀 있다 */
async function stageDump(project: string, instance: string, bucket: string, dump: string, from: string, to: string) {
  const r = await api(`${STORAGE}/storage/v1/b/${bucket}/o/${encodeURIComponent(dump)}?alt=media`);
  if (!r.ok) throw new Error(`덤프 읽기 실패 ${dump} ${r.status}`);
  // latin1로 풀면 바이트가 그대로 보존된다(한글 자료를 건드리지 않는다)
  const sql = retargetDump(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString("latin1"), from, to);
  const staged = `sync/staged/${to}.sql.gz`;
  const up = await api(`${STORAGE}/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${encodeURIComponent(staged)}`, {
    method: "POST",
    headers: { "Content-Type": "application/gzip" },
    body: new Uint8Array(zlib.gzipSync(Buffer.from(sql, "latin1"))),
  });
  if (!up.ok) throw new Error(`쓰기 실패 ${staged} ${up.status} ${await up.text()}`);
  await pool().query(`DROP DATABASE IF EXISTS \`${to}\``);
  await pool().query(`CREATE DATABASE \`${to}\` DEFAULT CHARACTER SET utf8mb4`);
  return importDump(project, instance, `gs://${bucket}/${staged}`, to);
}

/** Cloud SQL 백업을 하나 만들고 끝날 때까지 기다린다 */
async function backup(project: string, instance: string) {
  const r = await api(`${SQLADMIN}/v1/projects/${project}/instances/${instance}/backupRuns`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ description: `전환 전 자동 백업 ${kst(new Date())}` }),
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`백업 요청 실패 ${r.status} ${body}`);
  const op = JSON.parse(body) as { name: string };
  for (let i = 0; i < 120; i++) {
    await new Promise((res) => setTimeout(res, Number(process.env.POLL_MS || 5000)));
    const st = await api(`${SQLADMIN}/v1/projects/${project}/operations/${op.name}`);
    const j = (await st.json()) as { status: string; error?: { errors?: { message: string }[] } };
    if (j.status === "DONE") {
      if (j.error) throw new Error(`백업 실패: ${(j.error.errors || []).map((e) => e.message).join("; ")}`);
      return;
    }
  }
  throw new Error("백업이 10분 안에 끝나지 않았습니다");
}

/**
 * 넘어가는 날(deploy/cutover.sh): 시험 삼아 넣은 자료를 모두 버리고 예전 인트라넷 자료로 통째로 바꾼다.
 * 옛 표는 덤프 그대로가 되고(새 인트라넷에서 입력한 줄은 사라진다), 그 뒤 구버전(cafe24) 자료를 다시 넣는다.
 * 시스템 설정 화면(자료 가져오기·전환)에서 예약하면 다음 회차가 이것을 실행한다. 명령줄에서는 FULL_REPLACE=1.
 * 방식은 한 가지다(src/lib/cutover.ts 머리말): 시스템 설정·이 시스템에서 바꾼 비밀번호·변경 기록·업체에 나눠 채운 계좌는 남기고,
 * 시험 자료의 번호에 붙은 기록(CUTOVER_WIPE)은 비운다.
 * 끝나면 app_cutover 에 '끝남'으로 적고, 그 뒤 회차는 아무것도 하지 않는다(자동 가져오기 멈춤).
 */
/**
 * 전환 때 업체의 은행·계좌번호·예금주(app_partner_account) 다루기 (이 시스템에서 고친 계좌는 가져간다).
 * 떠 두는 표 app_partner_account_keep 은 sql/020 마이그레이션으로 늘 있고 평소에는 비어 있다(실행 중에 표를 만들거나 바꾸지 않는다).
 * keepPartnerAccounts: 옛 표를 바꾸기 전에 나눈 값과 그때의 업체 이름·옛 계좌 칸(live_raw)을 떠 두고,
 *   마지막 가져오기 기준(<DB>_aws)의 옛 칸 값(base_raw)을 함께 적는다. 이미 떠 둔 줄이 있으면(앞선 전환이 끝나지 못함) 그것을 쓴다.
 * carryPartnerAccounts: 옛 표와 구버전 자료를 다시 넣은 뒤에 부른다. 한 트랜잭션.
 *  - 이 시스템에서 고친 계좌(떠 둔 raw 가 기준과 다름, 또는 기준에 없는 업체)만 되살리고 예전 한 칸도 그 값으로 맞춘다.
 *  - 업체 번호가 같고 이름이 떠 둘 때 이름 또는 지난 기준 이름과 같을 때만 붙인다. 번호가 다른 업체에 다시 쓰였으면 붙이지 않고, 그 번호에 남은 나눈 값도 치워 덤프 값으로 다시 나누게 한다.
 *  - 고치지 않은 계좌는 되살리지 않는다. 예전 인트라넷에서 그 뒤에 바뀌었으면 덤프 값이 더 새것이고,
 *    나눈 값은 이 작업 회차 끝(main)에서 덤프 값으로 다시 나눈다(accounts.ts syncPartnerAccounts).
 *  - 시험으로 만들었다 사라진 업체의 값은 치운다.
 */
async function tableExists(database: string, table: string) {
  const [x] = await pool().query("SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?", [database, table]);
  return (x as unknown[]).length > 0;
}
/**
 * 같은 업체인가: 번호가 같고 덤프의 업체 이름이 떠 둘 때 이름(com_name) 또는 지난 기준의 이름(base_name)과 같다(앞뒤 공백만 무시).
 * base_name 도 보는 까닭: 이 시스템에서 업체 이름만 고쳤으면 덤프에는 예전 이름이 들어와 com_name 과 다르다.
 */
const SAME_PARTNER =
  "(TRIM(COALESCE(P.company, '')) = TRIM(COALESCE(K.com_name, '')) OR (K.has_base = 1 AND TRIM(COALESCE(P.company, '')) = TRIM(COALESCE(K.base_name, ''))))";
export async function keepPartnerAccounts(base: string) {
  const [[k]] = (await pool().query("SELECT COUNT(*) n FROM app_partner_account_keep")) as unknown as [{ n: number }[]];
  if (!Number(k.n))
    await pool().query(
      `INSERT INTO app_partner_account_keep (partner_num, com_name, bank, account_no, holder, raw, sure, note, updated_at, live_raw, has_live)
       SELECT A.partner_num, P.company, A.bank, A.account_no, A.holder, A.raw, A.sure, A.note, A.updated_at, P.account_number, P.num IS NOT NULL
       FROM app_partner_account A LEFT JOIN fone_partners P ON P.num = A.partner_num`,
    );
  if (await tableExists(base, "fone_partners"))
    await pool().query(
      `UPDATE app_partner_account_keep K JOIN \`${base}\`.fone_partners B ON B.num = K.partner_num
       SET K.base_raw = B.account_number, K.base_name = B.company, K.has_base = 1 WHERE K.has_base = 0`,
    );
}
export async function carryPartnerAccounts() {
  const c = await pool().getConnection();
  const n = (x: unknown) => (x as { affectedRows: number }).affectedRows;
  let kept = 0, fresh = 0, other = 0, gone = 0;
  try {
    await c.beginTransaction();
    // 이 시스템에서 고치지 않은 계좌는 덤프 값을 따른다.
    // 고친 것 = 나눈 값이 바꾸기 전 계좌 칸과 같고(낡지 않음) 그 값이 지난 가져오기 기준과 다름
    const [drop] = await c.query(
      `DELETE FROM app_partner_account_keep WHERE has_base = 1
         AND (COALESCE(raw, '') = COALESCE(base_raw, '') OR (has_live = 1 AND NOT (COALESCE(raw, '') <=> COALESCE(live_raw, ''))))`,
    );
    fresh = n(drop);
    // 번호는 같은데 다른 업체가 된 곳: 붙이지 않고, 남아 있던 나눈 값도 치운다
    const [mis] = await c.query(
      `DELETE A FROM app_partner_account A JOIN app_partner_account_keep K ON K.partner_num = A.partner_num
       JOIN fone_partners P ON P.num = K.partner_num WHERE NOT (${SAME_PARTNER})`,
    );
    other = n(mis);
    await c.query(
      `REPLACE INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at)
       SELECT K.partner_num, K.bank, K.account_no, K.holder, K.raw, K.sure, K.note, K.updated_at
       FROM app_partner_account_keep K JOIN fone_partners P ON P.num = K.partner_num AND ${SAME_PARTNER}`,
    );
    const [set] = await c.query(
      `UPDATE fone_partners P JOIN app_partner_account_keep K ON K.partner_num = P.num AND ${SAME_PARTNER}
       SET P.account_number = K.raw
       WHERE K.raw IS NOT NULL AND NOT (COALESCE(K.raw, '') <=> COALESCE(P.account_number, ''))`,
    );
    kept = n(set);
    await c.query("DELETE FROM app_partner_account_keep");
    const [g] = await c.query("DELETE A FROM app_partner_account A LEFT JOIN fone_partners P ON P.num = A.partner_num WHERE P.num IS NULL");
    gone = n(g);
    await c.commit();
  } catch (e) {
    await c.rollback().catch(() => {});
    throw e;
  } finally {
    c.release();
  }
  log(
    `업체 계좌: 이 시스템에서 고친 값은 그대로 둠(예전 칸도 맞춘 곳 ${kept}), 고치지 않은 ${fresh}곳은 예전 인트라넷 값을 따름, 번호는 같고 업체 이름이 달라 붙이지 않은 ${other}곳, 사라진 업체 ${gone}곳 치움`,
  );
}

/** 덤프 이름의 시각(UTC, sync/20261125T094029Z.fp.txt). 꼴이 다르면 null */
const stampAt = (s: string) => {
  const u = s.match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/);
  return u ? Date.UTC(+u[1], +u[2] - 1, +u[3], +u[4], +u[5], +u[6]) : null;
};
function dumpAt(latest: string): Date | null {
  const t = stampAt(latest.replace(/^sync\/|\.fp\.txt$/g, ""));
  return t === null ? null : new Date(t);
}
/** 예전 서버가 남기는 「확인함」 표시(sync/<확인 시각>_<그때 자료와 같은 덤프 시각>.ok.txt) */
export function okMarks(names: string[]): { at: number; ref: string }[] {
  const out: { at: number; ref: string }[] = [];
  for (const n of names) {
    const m = n.match(/^sync\/(\d{8}T\d{6}Z)_(\d{8}T\d{6}Z)\.ok\.txt$/);
    const at = m && stampAt(m[1]);
    if (m && at !== null) out.push({ at: at!, ref: `sync/${m[2]}.fp.txt` });
  }
  return out.sort((x, y) => x.at - y.at);
}
/** 확인 표시가 예약 뒤 이만큼 오지 않으면 아무것도 바꾸지 않고 실패로 끝내 저장 막음을 푼다(예전 서버 프로그램이 멈춘 경우) */
export const CUTOVER_MARK_LIMIT_MIN = 60;
/** 화면 기록에 붙이는 예전 서버 마지막 확인 시각(전환 준비가 됐는지 미리 보이게) */
export function markNote(names: string[]): string {
  const k = okMarks(names).pop();
  return k
    ? ` · 예전 서버 마지막 확인 ${kst(new Date(k.at)).slice(5, 16).replace(/-/g, ".")}`
    : " · 예전 서버 「확인함」 표시 없음(전환 전에 deploy/setup-sync.sh로 예전 서버 프로그램을 다시 설치해야 함)";
}
export type CutoverGate = { go: true; latest: string } | { go: false; fail: boolean; msg: string };
/**
 * 전환을 시작해도 되는지(G5-02). 시간이 지났다고 시작하지 않고, 예약(한국 시간 requested_at) 뒤에
 * 예전 서버가 남긴 「확인함」 표시가 있고 그 표시가 가리키는 덤프가 버킷에 있을 때만 시작한다.
 * 그 덤프보다 새로 올라온 덤프가 있으면 그것을 쓴다(예약 뒤 자료라 더 새로움).
 */
export function cutoverGate(requestedAt: string | null, names: string[], latest: string | undefined, now: number): CutoverGate {
  const req = requestedAt ? new Date(requestedAt.replace(" ", "T") + "+09:00").getTime() : NaN;
  if (!Number.isFinite(req)) return { go: false, fail: true, msg: "전환 예약 시각을 읽지 못했습니다. 아무것도 바뀌지 않았습니다. 다시 예약해 주세요." };
  const mark = okMarks(names).filter((k) => k.at >= req).pop();
  if (!mark) {
    if (now - req >= CUTOVER_MARK_LIMIT_MIN * 60_000)
      return {
        go: false,
        fail: true,
        msg: `예약 뒤 ${CUTOVER_MARK_LIMIT_MIN}분 동안 예전 인트라넷 서버의 「확인함」 표시가 오지 않아 전환하지 않았습니다. 아무것도 바뀌지 않았습니다. 예전 서버의 자동 올리기 프로그램이 멈췄거나 예전 판입니다(deploy/setup-sync.sh로 다시 설치). 예전 서버 터미널에서 \`sudo /usr/local/sbin/plant8-intranet-sync\`가 「완료」 또는 「변경 없음」으로 끝나는지 본 뒤 다시 예약해 주세요.`,
      };
    return { go: false, fail: false, msg: "전환 예약: 예전 인트라넷 서버가 마지막 자료를 확인했다는 표시를 기다립니다(15분마다 확인)" };
  }
  if (!names.includes(mark.ref) || !names.includes(mark.ref.replace(/\.fp\.txt$/, ".sql.gz")) || !latest || latest < mark.ref)
    return {
      go: false,
      fail: true,
      msg: `예전 인트라넷 서버가 확인한 자료(${mark.ref})가 버킷에 없어 전환하지 않았습니다. 아무것도 바뀌지 않았습니다. 예전 서버 터미널에서 \`${EC2_FORCE_UPLOAD}\`로 새로 올린 뒤 다시 예약해 주세요.`,
    };
  return { go: true, latest };
}

/** 덤프 이름의 시각(UTC, sync/20261125T094029Z.fp.txt)을 한국 시간으로 */
function dumpWhen(latest: string): string {
  const d = dumpAt(latest);
  return d ? kst(d).slice(0, 16).replace(/-/g, ".") + " (한국 시간)" : latest.replace(/^sync\/|\.fp\.txt$/g, "");
}

/** 전환이 옛 표를 이미 갈아 끼웠는지 (실패했을 때 안내를 다르게 한다) */
let replaced = false;
/** 예전 인트라넷 서버에서 바뀐 것이 없어도 덤프를 새로 올리게 하는 명령(마지막 지문 기록을 지우고 한 번 실행) */
const EC2_FORCE_UPLOAD = "sudo rm -f /var/lib/plant8-intranet-sync/last.sha256 && sudo /usr/local/sbin/plant8-intranet-sync";

async function fullReplace(
  a: { project: string; bucket: string; instance: string; database: string; latest: string; dump: string; names: { live: string; base: string; stage: string } },
): Promise<string> {
  // 구버전(2025·2026) 자료 파일이 없으면 그 자료가 빠진 채 '끝남'이 되므로, 아무것도 바꾸기 전에 멈춘다
  const cafe24 = await readObject(a.bucket, CAFE24_OBJECT);
  if (cafe24 === null) throw new Error(`구버전(2025·2026) 자료 파일(gs://${a.bucket}/${CAFE24_OBJECT})이 없어 전환을 시작하지 않았습니다`);
  checkCafe24(cafe24); // 다른 파일이면 운영 표를 바꾸기 전에 멈춘다
  // 구버전 자료의 번호 기록이 아직 없으면 바꾸기 전에 먼저 적는다. 기록이 있어야 아래에서 새 인트라넷 자료와 가려 지운다
  await applyCafe24(async () => cafe24, log);
  // 덤프를 먼저 따로 받아 원본 지문과 견준다. 다르면 운영 DB에는 손대지 않고 멈춘다
  log(`먼저 따로 받아 확인: gs://${a.bucket}/${a.dump}`);
  if ((await stageDump(a.project, a.instance, a.bucket, a.dump, a.database, a.names.stage)) === "busy")
    throw new Error("Cloud SQL에서 다른 작업이 진행 중입니다. 잠시 뒤 다시 실행하세요");
  const staged = norm(await fingerprint(a.names.stage));
  const expected = norm((await readObject(a.bucket, a.latest)) || "");
  if (staged !== expected) {
    const msg = `지문 불일치 ${a.latest}\n[원본]\n${expected}\n[받은 덤프]\n${staged}`;
    await writeObject(a.bucket, "state/last-error.txt", msg);
    throw new Error(msg);
  }
  log("바꾸기 전 백업을 만듭니다");
  await backup(a.project, a.instance);
  // 업체 계좌 나눈 값은 바꾸는 동안 화면이 다시 나눠 덮을 수 있어 먼저 따로 떠 둔다
  await keepPartnerAccounts(a.names.base);
  // 바꾸기 전 비밀번호 칸을 기억해 둔다: 바꾼 뒤 달라진 직원은 예전 인트라넷에서 마지막으로 비밀번호를 바꾼 사람이다
  const [before] = await pool().query("SELECT neo_id, neo_pass FROM fone_member WHERE neo_id IS NOT NULL");
  const passBefore = new Map((before as { neo_id: string; neo_pass: string | null }[]).map((m) => [m.neo_id, m.neo_pass ?? ""]));
  log(`통째로 바꾸기: gs://${a.bucket}/${a.dump}`);
  // 가져오기를 요청한 뒤로는 도중에 실패해도 옛 표가 일부 바뀌었을 수 있다
  replaced = true;
  if ((await importDump(a.project, a.instance, `gs://${a.bucket}/${a.dump}`, a.database)) === "busy") {
    replaced = false;
    throw new Error("Cloud SQL에서 다른 작업이 진행 중입니다. 잠시 뒤 다시 실행하세요");
  }
  // 옛 표는 덤프의 원래 폭으로 돌아왔다. 새 표(app_*)는 그대로라 다시 만들 것은 없고, 넓혀 쓰는 옛 칸만 다시 맞춘다
  await widenOldColumns(pool(), log);
  const source = norm((await readObject(a.bucket, a.latest)) || "");
  const target = norm(await fingerprint());
  if (source !== target) {
    const msg = `지문 불일치 ${a.latest}\n[원본]\n${source}\n[새 DB]\n${target}`;
    await writeObject(a.bucket, "state/last-error.txt", msg);
    throw new Error(msg);
  }
  log("지문 일치: 새 DB의 옛 표가 예전 인트라넷과 같습니다");
  const zc = await pool().getConnection();
  try {
    log(`빈 날짜(0000-00-00)를 NULL로 바꿈: ${await zeroDatesToNull(zc, a.database)}칸`);
  } finally {
    zc.release();
  }
  // 비밀번호: 이 시스템에서 바꾼 것은 둔다. 새로 생긴 직원과, 마지막 가져오기 뒤 예전 인트라넷에서 비밀번호를 바꾼 직원만 맞춘다
  const r = await rehash("missing");
  const [after] = await pool().query("SELECT neo_id, neo_pass FROM fone_member WHERE neo_id IS NOT NULL AND neo_pass <> ''");
  let changed = 0;
  for (const m of after as { neo_id: string; neo_pass: string }[]) {
    // 바꾸기 전 칸이 비어 있으면 견줄 값이 없다(멈춘 전환을 다시 할 때 앞 회차가 이미 비움). 이때 맞추면 이 시스템에서 바꾼 비밀번호가 옛 것으로 돌아간다
    if (!passBefore.get(m.neo_id) || passBefore.get(m.neo_id) === m.neo_pass) continue;
    await setPassword(m.neo_id, m.neo_pass);
    changed++;
  }
  log(`비밀번호: 새 직원 ${r.made}명 만듦, 예전 인트라넷에서 방금 바뀐 ${changed}명 맞춤, 나머지는 그대로`);
  // 전환 뒤에는 옛 글자 그대로의 비밀번호를 쓸 일이 없으므로 비운다 (해시가 만들어진 직원만)
  const [wiped] = await pool().query("UPDATE fone_member m JOIN app_member_auth a ON a.neo_id = m.neo_id SET m.neo_pass = '' WHERE m.neo_pass <> ''");
  log(`옛 비밀번호 칸 비움: ${(wiped as { affectedRows: number }).affectedRows}명`);
  // 시험 자료의 번호에 붙은 기록은 비운다. 시스템 설정(app_setting)·변경 기록(app_audit_log)·비밀번호(app_member_auth)는 남긴다
  for (const { table, where } of CUTOVER_WIPE) {
    await pool().query(`DELETE FROM \`${table}\`${where ? ` WHERE ${where}` : ""}`);
    log(`비움: ${table}`);
  }
  await pool().query(`DROP DATABASE IF EXISTS \`${a.names.base}\``);
  await pool().query(`DROP DATABASE IF EXISTS \`${a.names.stage}\``);
  // 구버전 자료를 다시 넣는다(번호 기록을 새로 하고, 구버전 페이먼트에 붙은 기록을 새 번호로 옮긴다)
  if ((await applyCafe24(async () => cafe24, log, { replaced: true })) !== "ok") throw new Error("구버전(2025·2026) 자료를 넣지 못했습니다");
  // 새 인트라넷에서 지웠던 예전·구버전 프로젝트를 다시 지우고, 번호가 겹치거나 없는 프로젝트(2027년 번호부터)에 새 번호를 붙인다.
  // 가져오기 기록을 비운 뒤에 해야 「예전 번호 → 새 번호」 기록이 남는다. 구버전 자료를 넣은 뒤에 해야 지웠던 구버전 프로젝트도 다시 지운다
  const settle = await pool().getConnection();
  let settled;
  try {
    settled = await settleImportedProjects(settle, a.database, log);
  } finally {
    settle.release();
  }
  await recordImported(a.bucket, a.latest, source);
  await carryPartnerAccounts();
  // 옛 표에 섞인 값(승인 칸 빈칸·카드 구분 옛 이름)을 한 모양으로. 전환 때만 한다(가져오기 중엔 옛 승인을 막게 된다)
  const nv = await normalizeLegacyValues();
  log(`옛 값 정리: 승인 칸 ${nv.yn}칸, 페이먼트 상태 ${nv.payStatus}건, 법카 구분 ${nv.cardKind}건`);
  // 사용 중지한 비용 분류 표시는 남기되, 전환으로 없어진 분류(새 인트라넷에서 시험으로 만든 것)의 표시는 치운다
  const [gone] = await pool().query(cateOffOrphanSql(a.database));
  log(`없어진 비용 분류의 사용 중지 표시 치움: ${(gone as { affectedRows: number }).affectedRows}건`);
  const msg = `${dumpWhen(a.latest)} 시점의 예전 인트라넷 자료(지문 일치)와 구버전 자료만 남겼습니다. 시스템 설정·비밀번호·변경 기록·업체 계좌는 그대로 두었습니다.${
    settled.dropped || settled.kept ? ` 새 인트라넷에서 지웠던 프로젝트 ${settled.dropped}건은 다시 지웠습니다${settled.kept ? `(딸린 자료가 있어 남긴 것 ${settled.kept}건)` : ""}.` : ""
  }${settled.renumbered ? ` 번호가 겹치거나 없던 프로젝트 ${settled.renumbered}건에 새 번호를 붙였습니다(가져오기 기록의 「번호부여」).` : ""} 자동 가져오기는 멈췄습니다.`;
  // 변경 기록은 남기므로, 어디까지가 시험 기간의 기록인지 한 줄 적어 둔다
  await pool().query(
    "INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, target_num, pro_num, title, detail) VALUES (?, 'system', '시스템', 'setting', '수정', NULL, NULL, ?, ?)",
    [kst(new Date()), "전환 실행: 이 줄보다 앞선 기록은 시험 기간의 것", JSON.stringify({ note: msg })],
  );
  log(`끝: ${msg}`);
  return msg;
}

/** 한 번에 한 회차만: DB에 이름표 잠금을 걸고 끝날 때까지 쥔다. 못 걸면 앞 회차가 아직 도는 중이다 */
async function takeLock(): Promise<mysql.Connection | null> {
  const c = await mysql.createConnection({
    socketPath: process.env.DB_SOCKET || undefined,
    host: process.env.DB_SOCKET ? undefined : process.env.DB_HOST || "127.0.0.1",
    port: process.env.DB_SOCKET ? undefined : Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  });
  const [r] = await c.query("SELECT GET_LOCK('plant8_intranet_sync', 0) ok");
  if (Number((r as { ok: number | null }[])[0]?.ok) === 1) return c;
  await c.end().catch(() => {});
  return null;
}

async function main() {
  const project = env("PROJECT_ID");
  const bucket = env("BUCKET");
  const instance = env("INSTANCE");
  const database = env("DB_NAME");

  const lock = await takeLock();
  if (!lock) {
    if (process.env.FULL_REPLACE === "1" || process.env.REQUIRE_NEW === "1") throw new Error("앞선 가져오기·전환이 아직 진행 중입니다. 끝난 뒤 다시 실행하세요");
    return log("앞선 회차가 아직 진행 중이라 이번 회차는 건너뜁니다");
  }
  try {
    await work(project, bucket, instance, database);
    // 가져온 업체 계좌(예전 한 칸)를 은행·계좌번호·예금주로 나눠 적는 곳은 여기 한 곳이다(화면은 읽기만 한다, accounts.ts 머리말).
    // 바꾼 것만 다루므로 가져올 것이 없던 회차에도 돌려 둔다(전환 뒤 첫 회차 포함)
    const split = await syncPartnerAccounts();
    if (split) log(`업체 계좌 나눔: ${split}곳`);
  } finally {
    await lock.end().catch(() => {});
  }
}

async function work(project: string, bucket: string, instance: string, database: string) {
  // 새 표(app_*)를 먼저 맞춘다. 아래에서 읽고 쓰는 전환 상태·가져오기 기록 표가 늘 있게 한다
  await applyAppTables(log);
  // 전환이 끝났으면 더는 가져오지 않는다. 예약이 있으면 이번 회차가 전환을 실행한다
  const cut = await getCutover();
  const forced = process.env.FULL_REPLACE === "1";
  if (cut?.status === "done" && !forced) return log("전환이 끝나 자동 가져오기를 하지 않습니다");
  // 이미 전환한 뒤에 명령줄로 또 실행하면 전환 뒤 입력한 자료가 통째로 사라진다
  if (cut?.status === "done" && forced && process.env.REDO_CUTOVER !== "1")
    throw new Error("이미 전환이 끝났습니다. 다시 실행하면 전환 뒤에 입력한 자료가 모두 사라지므로 멈춥니다. (정말 다시 하려면 REDO_CUTOVER=1)");
  // 잠금을 쥐었는데 '진행 중'으로 남아 있으면 지난 전환이 중간에 끊긴 것이다
  // 자료가 일부만 바뀌었을 수 있으므로 「멈춤」으로 적어 저장을 계속 막는다(다시 예약해 끝낼 때까지)
  if (cut?.status === "running")
    await finishCutover(false, "지난 전환이 중간에 끊겼습니다. 자료가 일부만 바뀌었을 수 있어 저장을 막아 두었습니다. 다시 예약하면 처음부터 다시 합니다(직전 백업 있음).", true);
  // 반쯤 바뀐 DB에는 바뀐 것만 가져오기를 하지 않는다(다시 예약하면 처음부터 통째로 바꾼다)
  if ((cut?.status === "running" || cut?.status === "broken") && !forced) return log("전환이 중간에 멈춘 상태라 가져오지 않습니다. 화면에서 다시 예약하세요");

  const allNames = await listSync(bucket);
  const fps = allNames.filter((n) => n.endsWith(".fp.txt")).sort();
  const latest = fps.filter((f) => allNames.includes(f.replace(/\.fp\.txt$/, ".sql.gz"))).pop();
  // 전환은 예약 뒤에 예전 서버가 남긴 「확인함」 표시를 보고 시작한다(G5-02). 표시가 아직 없으면 예약을 집지 않고 기다린다
  if (!forced && cut?.status === "requested") {
    const g = cutoverGate(cut.requested_at, allNames, latest, Date.now());
    if (!g.go && !g.fail) {
      await noteSyncCheck(g.msg);
      return log(g.msg);
    }
  }
  const taken = forced ? null : await takeCutover();
  // 상태를 읽은 뒤에 들어온 예약도 여기서 집힌다. 기다릴 때면 되돌려 두고 다음 회차에 다시 보고, 시작할 수 없으면 실패로 끝낸다
  if (taken) {
    const g = cutoverGate(taken.requested_at, allNames, latest, Date.now());
    if (!g.go && !g.fail) {
      await releaseCutover();
      await noteSyncCheck(g.msg);
      return log(g.msg);
    }
    if (!g.go) {
      await finishCutover(false, g.msg);
      throw new Error(g.msg);
    }
  }
  if (!latest) {
    if (taken) await finishCutover(false, `예전 인트라넷에서 올라온 자료가 버킷에 없어 전환하지 못했습니다. 아무것도 바뀌지 않았습니다. 예전 서버 프로그램은 하루 한 번 이상 올리므로 오래 멈춰 있었을 수 있습니다. 예전 인트라넷 서버 터미널에서 \`${EC2_FORCE_UPLOAD}\`로 새로 올린 뒤 다시 예약해 주세요.`);
    if (taken || forced) throw new Error("버킷에 덤프가 없어 전환하지 못했습니다");
    return skip("버킷에 아직 올라온 덤프가 없습니다");
  }
  const last = norm((await readObject(bucket, "state/last-imported.txt")) || "");
  const names = { live: database, base: `${database}_aws`, stage: `${database}_aws_new` };
  const dump = latest.replace(/\.fp\.txt$/, ".sql.gz");
  // 파일 이름이 시각순이라, 이미 반영한 것보다 앞선 덤프로는 되돌리지 않는다(전환도 같다: 과거 자료로 통째로 바꾸지 않는다)
  if (last && latest < last) {
    const m = `버킷의 최신 덤프(${latest})가 이미 반영한 것(${last})보다 오래됐습니다. 과거로 되돌리지 않고 멈춥니다.`;
    if (taken) await finishCutover(false, `전환하지 못했습니다. 아무것도 바뀌지 않았습니다. 예전 인트라넷 서버 터미널에서 \`${EC2_FORCE_UPLOAD}\`로 새로 올린 뒤 다시 예약해 주세요.\n${m}`);
    throw new Error(m);
  }
  if (forced || taken) {
    try {
      if (forced) await markCutoverRunning(); // 그동안 화면이 저장을 받지 않게
      const msg = await fullReplace({ project, bucket, instance, database, latest, dump, names });
      if (taken) await finishCutover(true, msg);
      else await recordCutoverDone(msg);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      const where = replaced
        ? "자료를 바꾸기 시작한 뒤에 멈췄습니다. 시험으로 입력한 자료가 일부 또는 전부 지워졌고 구버전 자료가 아직 안 들어갔을 수 있습니다. 입력하지 말고 다시 예약해 주세요. 처음부터 다시 합니다(직전 백업 있음)."
        : "아무것도 바뀌지 않았습니다. 다시 예약할 수 있습니다.";
      await finishCutover(false, `전환하지 못했습니다. ${where}\n${m.slice(0, 600)}`, replaced);
      throw e;
    }
    return;
  }
  if (last === latest) {
    // 구버전 자료가 빠져 있으면 여기서 채운다
    const c24 = await applyCafe24(() => readObject(bucket, CAFE24_OBJECT), log);
    await noteSyncCheck(`바뀐 것 없음 (${dumpWhen(latest)} 자료까지 반영됨)${cafe24Note(c24)}${markNote(allNames)}`);
    return skip(`변경 없음 (마지막: ${latest})`);
  }
  // 파일 이름이 시각순이라, 이미 반영한 것보다 앞선 덤프로는 되돌리지 않는다

  let applied = ""; // 이번에 반영한 덤프의 지문(state/ 에 남긴다)
  const conn = await pool().getConnection();
  try {
    // 견줄 기준(<DB>_aws)은 지난번에 반영한 덤프(last)와 지문이 같아야 한다(G5-03).
    // 없거나, 비었거나, 반쯤 옮겨졌으면 그 덤프로 다시 만든다. 그 덤프가 버킷에 없으면(이틀 넘게 반영 못 함) 멈춘다:
    // 빈 기준·틀린 기준으로 견주면 예전 인트라넷 줄을 모두 「추가」로 보아 이 시스템에서 고친 값을 예전 값으로 덮는다.
    const want = await importedFingerprint(bucket, last);
    const have = (await dbExists(conn, names.base)) ? norm(await fingerprint(names.base).catch(() => "")) : "";
    if (!want || have !== want) {
      const lastDump = last.replace(/\.fp\.txt$/, ".sql.gz");
      if (!want || !allNames.includes(lastDump)) {
        const m = `견줄 기준(지난번 반영한 예전 인트라넷 자료${last ? ` ${last}` : ""})이 ${have ? "덤프와 다르고" : "없고"} 버킷에도 남아 있지 않아 멈춥니다. 기준 없이 견주면 이 시스템에서 고친 값을 예전 값으로 덮습니다. 개발 담당에게 알려 주세요.`;
        await writeObject(bucket, "state/last-error.txt", m);
        throw new Error(m);
      }
      log(`견줄 기준이 ${have ? "지난번 덤프와 달라" : "없어"} 지난번 덤프(${last})로 다시 만듭니다`);
      // 다른 이름으로 다 받고 지문을 맞춰 본 뒤 한꺼번에 기준으로 옮긴다(받다가 끊기면 기준이 반쯤 빈 채 남지 않게)
      if ((await stageDump(project, instance, bucket, lastDump, database, names.stage)) === "busy") {
        await conn.query(`DROP DATABASE IF EXISTS \`${names.stage}\``);
        return skip("Cloud SQL에서 다른 작업이 진행 중이라 다음 회차로 미룹니다");
      }
      const got = norm(await fingerprint(names.stage));
      if (got !== want) throw new Error(`지난번 덤프를 다시 받았지만 지문이 다릅니다 ${last}\n[원본]\n${want}\n[받은 덤프]\n${got}`);
      await promoteStage(conn, names);
    }
    log(`받기: gs://${bucket}/${dump}`);
    const t0 = Date.now();
    if ((await stageDump(project, instance, bucket, dump, database, names.stage)) === "busy") {
      return skip("Cloud SQL에서 다른 작업이 진행 중이라 다음 회차로 미룹니다");
    }
    log(`받기 끝 (${Math.round((Date.now() - t0) / 1000)}초)`);

    // 받은 덤프가 원본과 같은지 먼저 본다. 다르면 새 DB에는 손대지 않는다
    const source = norm((await readObject(bucket, latest)) || "");
    const target = norm(await fingerprint(names.stage));
    if (source !== target) {
      const msg = `지문 불일치 ${latest}\n[원본]\n${source}\n[받은 덤프]\n${target}`;
      await writeObject(bucket, "state/last-error.txt", msg);
      throw new Error(msg);
    }
    applied = source;

    // 빈 날짜(0000-00-00)는 세 DB 모두 NULL로 맞춘 뒤 견준다(한쪽만 바꾸면 고친 줄처럼 보인다)
    let zero = 0;
    for (const d of [names.stage, names.base, names.live]) zero += await zeroDatesToNull(conn, d);
    if (zero) log(`빈 날짜(0000-00-00) ${zero}칸을 NULL로 바꿈`);
    await ensureIdBands(conn, names.live, log);
    const r = await mergeAws(conn, names, log);
    for (const id of r.passwordChanged) {
      const [m] = await conn.query("SELECT neo_pass FROM fone_member WHERE neo_id = ? LIMIT 1", [id]);
      const pass = (m as { neo_pass: string | null }[])[0]?.neo_pass;
      if (pass) await setPassword(id, pass);
    }
    await promoteStage(conn, names);
    await noteSyncRun(
      `예전 인트라넷에서 추가 ${r.inserted}, 수정 ${r.updated}, 삭제 ${r.deleted}` +
        (r.conflicts ? `, 확인 필요 ${r.conflicts}` : "") + (r.duplicates ? `, 중복 의심 ${r.duplicates}` : "") +
        (r.tidied ? `, 딸린 기록 정리 ${r.tidied}` : "") + (r.codeDup ? `, 번호 겹침·없음 ${r.codeDup}` : "") +
        (r.differing || r.missing ? ` · 이 시스템에서 고쳐 예전과 다른 줄 ${r.differing}, 지운 줄 ${r.missing}` : " · 예전 인트라넷과 같은 내용"),
    );
    log(
      `반영: 추가 ${r.inserted}, 수정 ${r.updated}, 삭제 ${r.deleted}, 비밀번호 ${r.passwordChanged.length}명` +
        (r.conflicts ? `, 확인 필요 ${r.conflicts}건(app_sync_log)` : "") +
        (r.duplicates ? `, 양쪽 입력 의심 ${r.duplicates}건` : ""),
    );
    log(
      r.differing || r.missing
        ? `예전 인트라넷 줄 가운데 새 인트라넷에서 고쳐 내용이 다른 줄 ${r.differing}, 지워서 없는 줄 ${r.missing}`
        : "예전 인트라넷의 모든 줄이 새 DB에 같은 내용으로 있습니다",
    );
  } finally {
    conn.release();
  }
  // 반영과 기준 올리기가 모두 끝난 뒤에만 "반영함"으로 적는다 (중간에 실패하면 다음 회차가 다시 한다)
  await recordImported(bucket, latest, applied);
  // 덤프 이름의 시각(UTC, 20261125T094029Z)을 한국 시간으로 바꿔 알린다
  log(`${dumpWhen(latest)} 시점 예전 인트라넷까지 반영했습니다 [${latest.replace(/^sync\/|\.fp\.txt$/g, "")}]`);
  const c24 = await applyCafe24(() => readObject(bucket, CAFE24_OBJECT), log);
  await noteSyncCheck(`${dumpWhen(latest)} 자료까지 반영함${cafe24Note(c24)}${markNote(allNames)}`);
}

if (require.main === module) {
  main()
    .then(() => pool().end())
    .catch(async (e) => {
      console.error(`[sync] 실패: ${e instanceof Error ? e.message : e}`);
      // 실패 기록마저 못 남기면 화면에는 지난 성공만 보이므로, 그 사실도 작업 기록(Cloud Logging)에 따로 남긴다
      await noteSyncFail(e instanceof Error ? e.message : String(e)).catch((x) => console.error(`[sync] 실패 기록을 남기지 못함: ${x instanceof Error ? x.message : x}`));
      await pool().end().catch(() => {});
      process.exit(1);
    });
}
