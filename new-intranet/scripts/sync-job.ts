/**
 * 주기 동기화(Cloud Run 작업). 옛 EC2가 버킷 sync/에 올린 최신 덤프에서 "바뀐 것만" 새 Cloud SQL에 반영한다.
 *   1) sync/ 에서 가장 최근 지문(.fp.txt)을 찾고, 이미 반영한 것이면 아무것도 안 한다
 *   2) 덤프를 받는 DB(<DB>_recv)에 올려 원본 지문과 대조하고(다르면 실패), 맞으면 온전함 표시를 적어 <DB>_aws_new 로 옮긴다(receiveDump)
 *   3) 지난번 덤프(<DB>_aws)와 견주어(이 기준이 지난번 덤프를 온전히 받은 것이 아니면 그 덤프로 다시 만들고, 버킷에 없으면 멈춘다) 예전 인트라넷에서 추가·수정·삭제된 줄만 새 DB에 옮긴다 (scripts/syncMerge.ts)
 *      새 인트라넷에서 입력한 자료와 구버전(cafe24) 자료는 지우지 않는다
 *   4) 예전 인트라넷에서 새로 생겼거나 비밀번호가 바뀐 직원만 해시를 다시 만들고, 이 덤프를 "반영함"으로 적는다. 3)과 한 트랜잭션이라 함께 들어가거나 함께 되돌아간다
 *   5) 이번 덤프를 다음 회차의 기준(<DB>_aws)으로 올린다
 *   0) 1) 다음에, 구버전(cafe24) 2025·2026 자료의 번호 기록(app_cafe24_row)이 없으면 넣거나 기록한다 (버킷 cafe24/import.sql.keep을 scripts/cafe24.ts로.
 *      기록이 있으면 파일을 읽지 않는다). 3)의 중복 의심 찾기가 이 기록으로 구버전 자료와 새 입력을 가르므로 반드시 합치기 전에 한다.
 *      기록을 갖추지 못한 회차는 출처를 보는 일(중복 의심·지운 구버전 프로젝트 기억 정리)을 건너뛴다.
 * 안전장치:
 *   - 이미 반영한 것보다 오래된 덤프로는 되돌리지 않는다
 *   - 한 번에 한 회차만 돈다(DB 이름표 잠금). 전환이 20분 넘게 걸려 다음 회차가 겹쳐도 뒤 회차는 그냥 끝난다
 *   - REQUIRE_NEW=1 (넘어가는 날 마지막 실행): 새 덤프가 없거나 Cloud SQL이 바빠 미뤄지면 성공이 아니라 실패로 끝난다
 * 필요 환경 변수: PROJECT_ID BUCKET INSTANCE DB_NAME DB_USER DB_PASSWORD DB_SOCKET
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import bcrypt from "bcryptjs";
import mysql from "mysql2/promise";
import { connectionOptions, pool, nowKst, tx, type Db } from "../src/lib/db";
import { applyAppTables, rehash } from "./dbSetup";
import { fitOldTables, MIGRATE_LOCK, MIGRATE_WAIT_SEC, oldTablesWhole } from "../src/lib/schema";
import { setPassword } from "../src/lib/repo/members";
import { syncPartnerAccounts } from "../src/lib/repo/accounts";
import { normalizeLegacyValues, normalizeSummary } from "../src/lib/legacyNormalize";
import { teamNameSql } from "../src/lib/roleSql";
import { getSettings } from "../src/lib/settings";
import { allSubteamsOf } from "../src/lib/settingsRules";
import { cateOffOrphanSql, clearFalseDuplicates, ensureIdBands, mergeAws, moveDb, OLD_INTRANET_NAME, promoteStage, settleImportedProjects, splitBizNames, zeroDatesToNull, decodeOldEntities } from "./syncMerge";
import { applyCafe24, cafe24Recorded, CAFE24_OBJECT, checkCafe24, type Cafe24Result } from "./cafe24";
import {
  AFTER_CUTOVER_DAYS, CUTOVER_KEEP, CUTOVER_WIPE, daysSinceCutover, finishCutover, getCutover, getSyncState, importedNote, markCutoverRunning, settleSaves, noteCutoverClosed, noteCutoverResult, noteOldInput, noteOldInputTold,
  notePendingRef, NotRun, noteSyncCheck, noteSyncFail, noteSyncRun, noteSyncState, oldInputWatch, remindOldInput, syncHealth, takeCutover, type Cutover,
} from "../src/lib/cutover";
import { dumpRefAt, dumpTimeKst, dumpWhen, sourceSilent } from "../src/lib/syncDump";
import { SYNC_DROP_KIND } from "../src/lib/syncDrop";
import { BASE_LOST_DO } from "../src/lib/siteNotesText";
import { copyDbs, cutoverReport, dumpRefOf, markDump, snapshotLegacy, syncDbs, watchDiff } from "../src/lib/afterCutover";
import { DumpRejected, safeDump } from "./dumpGuard";
import { SYSTEM_ACTOR } from "../src/lib/audit";
import { errorSummary, logError, logWarn } from "../src/lib/log";
import { rebuildPaymentLines } from "../src/lib/repo/paymentLines";
import { dropCutoverConstraints, ensureCutoverConstraints } from "../src/lib/constraints";
import { restoreHeld, restoreHeldNoDb } from "../src/lib/restoreHold";
import bucketFolders from "../deploy/bucket-folders.json";
import { deployLag, type ChangedFile, type Compare } from "../src/lib/deployLag";
import { urgentAtMerge, type LabelEvent, type MergedPull } from "../src/lib/deployWindow";

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`환경 변수 ${k}가 없습니다`);
  return v;
};
const STORAGE = process.env.STORAGE_BASE || "https://storage.googleapis.com";
const SQLADMIN = process.env.SQLADMIN_BASE || "https://sqladmin.googleapis.com";
const METADATA = process.env.METADATA_BASE || "http://metadata.google.internal";
const log = (m: string) => console.log(`[sync] ${m}`);
/** 사람이 봐야 하는 일(경보). logWarn 이 「[sync] 경고:」로 남기고 deploy/alerts/sync-warning.json 이 이 글자를 찾는다(실패는 logError 「[sync] 실패:」) */
const warn = (m: string) => logWarn("sync", m);
// 구버전(cafe24) 자료 파일이 버킷에 없으면 화면 기록에도 드러낸다(작업 기록에만 남으면 빠진 줄 모름)
// 넣을 때 확인표가 어긋났으면 고칠 때까지 회차마다 드러낸다
const cafe24Note = (r: Cafe24Result) =>
  r.state === "none" ? " · cafe24 인트라넷 자료 파일이 버킷에 없어 확인 못 함(deploy/upload-cafe24.sh)" : r.mismatch ? ` · ${r.mismatch}` : "";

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

async function listPrefix(bucket: string, prefix: string): Promise<string[]> {
  const names: string[] = [];
  let page = "";
  do {
    const q = new URLSearchParams({ prefix, fields: "items(name),nextPageToken" });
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

/** 버킷 안에서 복사(큰 파일은 여러 번 나눠 한다) */
async function copyObject(bucket: string, from: string, to: string) {
  let rewriteToken = "";
  for (;;) {
    const q = rewriteToken ? `?rewriteToken=${encodeURIComponent(rewriteToken)}` : "";
    const r = await api(`${STORAGE}/storage/v1/b/${bucket}/o/${encodeURIComponent(from)}/rewriteTo/b/${bucket}/o/${encodeURIComponent(to)}${q}`, { method: "POST" });
    if (!r.ok) throw new Error(`복사 실패 ${from} → ${to} ${r.status} ${await r.text()}`);
    const j = (await r.json()) as { done: boolean; rewriteToken?: string };
    if (j.done) return;
    rewriteToken = j.rewriteToken || "";
  }
}
async function deleteObject(bucket: string, name: string) {
  const r = await api(`${STORAGE}/storage/v1/b/${bucket}/o/${encodeURIComponent(name)}`, { method: "DELETE" });
  if (!r.ok && r.status !== 404) throw new Error(`지우기 실패 ${name} ${r.status}`);
}

/** 걸러 다시 올린 덤프의 주소. prepareDump 만 만든다: 가져오기(importDump)는 이것만 받으므로 거르지 않은 덤프를 실행할 길이 없다 */
type GuardedDump = string & { readonly __guarded: unique symbol };
async function importDump(project: string, instance: string, uri: GuardedDump, database: string) {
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
  // 접속 설정은 db.ts 한 곳. 숫자·날짜는 mysql 명령 출력과 같게 글자 그대로 받는다
  const c = await mysql.createConnection(connectionOptions({ database, dateStrings: true, supportBigNumbers: true, bigNumberStrings: true }));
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
 * 버킷의 예전 인트라넷 덤프 목록. 덤프는 지문 파일 이름 sync/<시각>.fp.txt 로 가리키고(→ src/lib/syncDump.ts),
 * 실제 파일은 sync/ 또는 keep/ 에 있다.
 *   sync/: 예전 서버가 바뀐 것이 있을 때만 올린다. 버킷이 이틀 뒤 지운다.
 *   keep/: 반영한 덤프를 이 작업이 복사해 둔다. 가장 새 것 하나는 늘, 나머지는 최근 PITR_DAYS+1일 것만 남긴다(keepToDelete).
 *          예전 인트라넷이 이틀 넘게 바뀌지 않아 sync/ 가 비어도 견줄 기준을 다시 만들고, 예약한 그 자료로 전환할 수 있게(예전 서버는 바꾸지 않는다, 12-17 결정).
 *          운영 DB 를 며칠 전 시각으로 되살리면(deploy/restore-db.sh) 그 DB 에 적힌 「반영한 자료」가 그때 것으로 돌아가므로,
 *          그 덤프도 남아 있어야 견줄 기준을 그 자료로 다시 만든다(그러지 않으면 되살린 뒤 첫 회차가 기준 없음으로 멈춘다).
 * sql.gz 와 fp.txt 가 둘 다 있는 것만 덤프로 본다. 같은 덤프가 두 곳에 있으면 sync/ 것을 쓴다.
 */
const KEEP = "keep/";
type DumpFiles = { fp: string; dump: string };
type Dumps = { all: Map<string, DumpFiles>; latest: string | undefined; keepNames: string[] };
export function dumpsFrom(syncNames: string[], keepNames: string[]): Dumps {
  const all = new Map<string, DumpFiles>();
  for (const [names, dir] of [[keepNames, KEEP], [syncNames, "sync/"]] as const)
    for (const n of names) {
      const m = n.match(/^(?:sync|keep)\/(\d{8}T\d{6}Z)\.fp\.txt$/);
      if (!m || !names.includes(`${dir}${m[1]}.sql.gz`)) continue;
      all.set(`sync/${m[1]}.fp.txt`, { fp: `${dir}${m[1]}.fp.txt`, dump: `${dir}${m[1]}.sql.gz` });
    }
  return { all, latest: [...all.keys()].sort().pop(), keepNames };
}
async function listDumps(bucket: string): Promise<Dumps> {
  return dumpsFrom(await listPrefix(bucket, "sync/"), await listPrefix(bucket, KEEP));
}
/**
 * 받은 자료(database)가 원본 지문 파일과 같은가. 다르면 두 지문을 버킷(state/last-error.txt)에 남기고 멈춘다.
 * 받은 덤프를 쓰는 모든 곳(가져오기·전환·전환 뒤 감시)이 이 한 곳으로 본다: 반쯤 올라온 덤프를 온전한 자료로 견주지 않게
 */
async function mustMatchSource(bucket: string, f: DumpFiles, ref: string, database: string, label = "받은 덤프") {
  const source = norm((await readObject(bucket, f.fp)) || "");
  const got = norm(await fingerprint(database));
  if (source && source === got) return;
  const msg = `지문 불일치 ${ref}\n[원본]\n${source}\n[${label}]\n${got}`;
  await writeObject(bucket, "state/last-error.txt", msg);
  throw new Error(msg);
}
/** 덤프 이름의 시각(20261125T094029Z)을 Date 로. 모양이 다르면 null */
function stampDate(stamp: string): Date | null {
  const m = stamp.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
}
/**
 * keep/ 에서 지울 파일. 지금 반영한 덤프(keepStamp)와 (keepDays)일 안의 덤프는 남기고, 그보다 오래된 것 가운데 가장 새 것 하나도 남긴다:
 * 예전 서버는 바뀐 것이 있을 때만 올리므로(주말·연휴) 덤프 시각이 오래돼도 그 기간 첫머리까지 반영된 채였을 수 있다.
 * 남기는 기준은 「그 덤프가 반영된 채였던 때」이고, 기간 첫머리에 반영돼 있던 것은 기간 앞의 가장 새 덤프다.
 * keepDays 는 DB 를 되살릴 수 있는 날수(PITR_DAYS)+1: 그 안의 어느 시각으로 되살려도 그때 반영한 덤프가 남아 있다.
 * 이름 모양이 다른 파일은 지우지 않는다(누가 왜 둔 것인지 모르는 파일을 이 작업이 지우지 않게)
 */
export function keepToDelete(keepNames: string[], keepStamp: string, now: Date, keepDays: number): string[] {
  const cut = now.getTime() - keepDays * 86400_000;
  const stampOf = (n: string) => n.match(/^keep\/(\d{8}T\d{6}Z)\.(?:sql\.gz|fp\.txt)$/)?.[1] ?? null;
  const old = (s: string) => { const t = stampDate(s); return !!t && t.getTime() < cut; };
  // 기간 앞의 덤프 가운데 가장 새 것(이름이 시각이라 글자 순서가 시각 순서)
  const edge = keepNames.map(stampOf).filter((s): s is string => !!s && old(s)).sort().at(-1);
  return keepNames.filter((n) => {
    const s = stampOf(n);
    return !!s && s !== keepStamp && s !== edge && old(s);
  });
}
/** keep/ 를 남기는 날수: DB 를 되살릴 수 있는 날수(deploy/config.env PITR_DAYS) + 1. 값이 없으면 멈춘다(짐작한 날수로 지우지 않게) */
function keepDays(): number {
  const n = Number(env("PITR_DAYS"));
  if (!Number.isInteger(n) || n < 1) throw new Error(`환경 변수 PITR_DAYS(${process.env.PITR_DAYS})가 1 이상의 정수가 아닙니다`);
  return n + 1;
}
const stampOfRef = (ref: string) => ref.replace(/^sync\/|\.fp\.txt$/g, "");
/** 반영하는 덤프를 keep/ 에 복사해 둔다(이미 있으면 그대로) */
async function keepDump(bucket: string, d: Dumps, ref: string) {
  const f = d.all.get(ref);
  if (!f) return;
  const stamp = stampOfRef(ref);
  const want = [`${KEEP}${stamp}.sql.gz`, `${KEEP}${stamp}.fp.txt`];
  if (!want.every((n) => d.keepNames.includes(n))) {
    await copyObject(bucket, f.dump, want[0]);
    await copyObject(bucket, f.fp, want[1]); // 지문을 나중에 복사한다: 지문이 있으면 덤프도 다 복사된 것
  }
}
/** 오래된 keep/ 파일을 지운다(keepToDelete) */
async function pruneKeep(bucket: string, d: Dumps, ref: string) {
  for (const n of keepToDelete(d.keepNames, stampOfRef(ref), new Date(), keepDays())) await deleteObject(bucket, n);
}
/**
 * 운영 DB 에 적힌 마지막 반영 덤프(없으면 ""). 적는 곳은 app_sync_state.imported_ref 한 곳이다.
 * 버킷에 따로 적으면 DB 를 되살렸을 때 두 기록이 어긋나(DB 는 그때 자료, 버킷은 지금 자료) 되살린 뒤 들어온 변경을 건너뛴다.
 * DB 에 적으면 되살린 DB 가 자기가 어디까지 반영했는지를 함께 가지고 돌아온다.
 * 전환은 「완료」로 적은 뒤에만 올린다(finishCutoverDone). 전환이 견줄 기준은 이 값이 아니라 전환 상태에 적은 app_cutover.base_ref 다
 */
async function importedRef(): Promise<string> {
  return norm((await getSyncState())?.imported_ref || "");
}

const kst = (d: Date) => nowKst(d);
/** 넘어가는 날 마지막 실행에서는 "할 일 없음"도 실패로 본다 */
function skip(msg: string) {
  if (process.env.REQUIRE_NEW === "1") throw new Error(`${msg} (REQUIRE_NEW=1: 최신 자료가 반영되지 않았습니다)`);
  log(msg);
}

/**
 * 예전 서버가 올린 덤프는 그대로 실행하지 않는다. 받아서 걸러(scripts/dumpGuard.ts: 예전 인트라넷 표의 자료 문장만, DB 이름은 to 로)
 * 다시 올린 것(sync/staged/<to>.sql.gz)만 Cloud SQL 가져오기에 넘긴다. 따로 받기(receiveDump)와 전환의 통째 바꾸기(fullReplace)가
 * 모두 이 한 곳을 지난다. 받지 않는 문장이 있으면 그 회차를 통째로 멈춘다(12-17 결정).
 */
async function prepareDump(bucket: string, dump: string, from: string, to: string): Promise<GuardedDump> {
  const r = await api(`${STORAGE}/storage/v1/b/${bucket}/o/${encodeURIComponent(dump)}?alt=media`);
  if (!r.ok) throw new Error(`덤프 읽기 실패 ${dump} ${r.status}`);
  // latin1로 풀면 바이트가 그대로 보존된다(한글 자료를 건드리지 않는다)
  let sql: string;
  try {
    sql = safeDump(zlib.gunzipSync(Buffer.from(await r.arrayBuffer())).toString("latin1"), from, to);
  } catch (e) {
    if (e instanceof DumpRejected) throw new Error(`예전 인트라넷 자료(${dump})에 받지 않는 내용이 있어 이번 회차는 아무것도 가져오지 않았습니다: ${e.message}`);
    throw e;
  }
  const staged = `sync/staged/${to}.sql.gz`;
  const up = await api(`${STORAGE}/upload/storage/v1/b/${bucket}/o?uploadType=media&name=${encodeURIComponent(staged)}`, {
    method: "POST",
    headers: { "Content-Type": "application/gzip" },
    body: new Uint8Array(zlib.gzipSync(Buffer.from(sql, "latin1"))),
  });
  if (!up.ok) throw new Error(`쓰기 실패 ${staged} ${up.status} ${await up.text()}`);
  return `gs://${bucket}/${staged}` as GuardedDump;
}

export type DumpCtx = { project: string; instance: string; bucket: string; database: string; dumps: Dumps };
/**
 * 덤프(ref)를 걸러 따로 둔 DB(to)로 받는다. 받는 곳은 여기 하나다.
 * 받는 동안은 <DB>_recv 에만 넣고, 다 받아 원본 지문과 맞은 뒤에 온전함 표시를 적어(afterCutover.markDump) to 로 한꺼번에 옮긴다.
 * 바쁘거나(busy)·실패하거나·끊기면 to 는 앞의 것 그대로다. 덤프에는 원래 DB 이름(database)이 박혀 있다(--databases)
 */
async function receiveDump(x: DumpCtx, ref: string, to: string): Promise<"done" | "busy"> {
  const recv = syncDbs(x.database).recv;
  const f = x.dumps.all.get(ref);
  if (!f) throw new Error(`예전 인트라넷 자료(${ref})가 버킷에 없습니다`);
  const uri = await prepareDump(x.bucket, f.dump, x.database, recv);
  await pool().query(`DROP DATABASE IF EXISTS \`${recv}\``);
  await pool().query(`CREATE DATABASE \`${recv}\` DEFAULT CHARACTER SET utf8mb4`);
  try {
    if ((await importDump(x.project, x.instance, uri, recv)) === "busy") return "busy";
    await mustMatchSource(x.bucket, f, ref, recv);
    await markDump(recv, ref);
    const c = await pool().getConnection();
    try {
      await moveDb(c, recv, to);
    } finally {
      c.release();
    }
    return "done";
  } finally {
    await pool().query(`DROP DATABASE IF EXISTS \`${recv}\``).catch((e) => log(`받던 DB 를 치우지 못함(다음에 받을 때 치움): ${e instanceof Error ? e.message : e}`));
  }
}
/**
 * 비교 기준 DB(to)가 그 덤프(ref)를 온전히 받은 것인지 보고, 없거나 반쪽이거나 다른 덤프면 다시 받는다.
 * 가져오기·전환·전환 뒤 감시가 기준을 쓰기 전에 모두 이것을 부른다. what 은 멈출 때 보일 이름
 */
async function ensureDump(x: DumpCtx, ref: string, to: string, what: string): Promise<"done" | "busy"> {
  if (ref && (await dumpRefOf(to)) === ref) return "done";
  if (!ref || !x.dumps.all.has(ref)) {
    const m = `${what}${ref ? ` ${ref}` : ""}이 온전하지 않고 버킷에도 남아 있지 않아 멈춥니다. 기준 없이 견주면 새 인트라넷에서 고친 값을 예전 값으로 덮거나, 있던 자료를 새 입력으로 봅니다. 시스템 담당에게 알려 주세요.`;
    await writeObject(x.bucket, "state/last-error.txt", m);
    throw new Error(m);
  }
  log(`${what}이 없거나 온전하지 않아 ${ref} 로 다시 만듭니다`);
  return receiveDump(x, ref, to);
}
const BASE_NAME = "견줄 기준(지난번 반영한 예전 인트라넷 자료)";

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
 *   마지막 가져오기 기준(<DB>_aws)의 옛 칸 값(base_raw)을 함께 적는다.
 *   떠 둔 것은 전환이 끝날 때까지 지우지도 고치지도 않는다(clearPartnerKeep). 멈춘 전환을 다시 하면 처음 떠 둔 그것을 그대로 쓴다:
 *   그때 DB 는 이미 덤프로 바뀌어, 다시 뜨면 예전 계좌를 「이 시스템에서 고친 계좌」로 잘못 보아 새 계좌를 덮는다.
 * finishCutoverDone: 떠 둔 것과 기준 DB 는 「완료」로 적은 뒤에만 지운다. checkPartnerBase: 둘 다 없으면 바꾸기 전에 멈춘다.
 * carryPartnerAccounts: 옛 표와 구버전 자료를 다시 넣은 뒤에 부른다. 한 트랜잭션. 떠 둔 것은 읽기만 하므로 몇 번 불러도 같다.
 *  - 이 시스템에서 고친 계좌(EDITED)만 되살리고 예전 한 칸도 그 값으로 맞춘다.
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
 * 같은 업체인가: 번호가 같고 덤프의 업체 이름이 떠 둘 때 이름(com_name) 또는 지난 기준의 이름(base_name)과 같다(앞뒤 빈칸 무시: JS trim 과 같은 글자 모음, roleSql.teamNameSql).
 * base_name 도 보는 까닭: 이 시스템에서 업체 이름만 고쳤으면 덤프에는 예전 이름이 들어와 com_name 과 다르다.
 * 이름이 비면 같은 업체인지 알 수 없으므로 다른 업체로 본다(떠 둘 때 업체가 없던 기록은 com_name 이 '' 다).
 */
const SAME_PARTNER =
  `(${teamNameSql("P.company")} <> '' AND (${teamNameSql("P.company")} = ${teamNameSql("K.com_name")} OR (K.has_base = 1 AND ${teamNameSql("P.company")} = ${teamNameSql("K.base_name")})))`;
/** 두 계좌 글자가 같은가. 가져오기(syncMerge.same)처럼 대소문자까지 가린다: 예금주를 ABC → abc 로 고친 것도 고친 것이다 */
const sameRaw = (a: string, b: string) => `(BINARY COALESCE(${a}, '') = BINARY COALESCE(${b}, ''))`;
/** 떠 둔 줄(K)이 이 시스템에서 고친 계좌인가: 나눈 값이 바꾸기 전 계좌 칸과 같고(낡지 않음), 그 값이 지난 가져오기 기준과 다르거나 기준에 없는 업체 */
const EDITED = `(K.has_live = 1 AND ${sameRaw("K.raw", "K.live_raw")} AND NOT (K.has_base = 1 AND ${sameRaw("K.raw", "K.base_raw")}))`;
/** 떠 둔 것이 있는가 */
async function partnerKept(): Promise<boolean> {
  const [r] = await pool().query("SELECT EXISTS (SELECT 1 FROM app_partner_account_keep) OR EXISTS (SELECT 1 FROM app_partner_info WHERE com_name IS NOT NULL) k");
  return Number((r as { k: number }[])[0].k) === 1;
}
/**
 * 업체 계좌를 어디서 고쳤는지 가릴 자료(떠 둔 줄 또는 지난 기준)가 있는지 본다. 아무것도 바꾸기 전에 부른다(읽기만).
 * 둘 다 없으면 모든 업체가 「기준에 없음 = 이 시스템에서 고침」이 되어 옛 계좌가 덤프의 새 계좌를 덮으므로, 넘겨짚지 않고 멈춘다.
 */
export async function checkPartnerBase(base: string, resuming: boolean) {
  if (await tableExists(base, "fone_partners")) return;
  const has = async (sql: string) => ((await pool().query(sql))[0] as unknown[]).length > 0;
  if (resuming && (await has("SELECT 1 FROM app_partner_account_keep WHERE has_base = 1 LIMIT 1"))) return;
  if (!(await has("SELECT 1 FROM app_partner_account LIMIT 1"))) return;
  throw new Error(
    `업체 계좌를 어느 쪽에서 고쳤는지 가릴 지난 기준(${base})${resuming ? "과 앞 전환이 떠 둔 계좌가" : "이"} 없어 전환하지 않았습니다. 그대로 바꾸면 예전 인트라넷에서 바뀐 계좌가 옛 계좌로 되돌아갈 수 있습니다. 시스템 담당에게 알려 주세요`,
  );
}
/** resuming: 멈춘 전환을 다시 하는 중. 아니면 남아 있는 것은 지난 전환 것이라 버리고 새로 뜬다. 한 트랜잭션이라 반만 뜬 채 남지 않는다 */
export async function keepPartnerAccounts(base: string, resuming: boolean) {
  if (resuming && (await partnerKept())) return;
  const hasBase = await tableExists(base, "fone_partners");
  await tx(async (c) => {
    await clearPartnerKeep(c);
    await c.query(
      `INSERT INTO app_partner_account_keep (partner_num, com_name, bank, account_no, holder, raw, sure, note, updated_at, live_raw, has_live)
       SELECT A.partner_num, P.company, A.bank, A.account_no, A.holder, A.raw, A.sure, A.note, A.updated_at, P.account_number, P.num IS NOT NULL
       FROM app_partner_account A LEFT JOIN fone_partners P ON P.num = A.partner_num`,
    );
    // 업체의 사업자등록번호·사용 중지(app_partner_info)는 이 시스템에만 있는 값이라 표를 그대로 두고, 바꾸기 전 이름만 적어 둔다(업체가 없으면 '')
    await c.query("UPDATE app_partner_info K LEFT JOIN fone_partners P ON P.num = K.partner_num SET K.com_name = COALESCE(P.company, '')");
    if (!hasBase) return;
    await c.query(
      `UPDATE app_partner_account_keep K JOIN \`${base}\`.fone_partners B ON B.num = K.partner_num SET K.base_raw = B.account_number, K.base_name = B.company, K.has_base = 1`,
    );
    await c.query(`UPDATE app_partner_info K JOIN \`${base}\`.fone_partners B ON B.num = K.partner_num SET K.base_name = B.company, K.has_base = 1`);
  });
}
/** 떠 둔 것을 비운다: 전환이 끝났거나, 옛 표를 바꾸기 전에 멈췄을 때. 멈춘 전환을 다시 할 때 쓰므로 그 밖에는 비우지 않는다 */
export async function clearPartnerKeep(c: Db = pool()) {
  await c.query("DELETE FROM app_partner_account_keep");
  await c.query("UPDATE app_partner_info SET com_name = NULL, base_name = NULL, has_base = 0 WHERE com_name IS NOT NULL OR has_base = 1");
}
export async function carryPartnerAccounts() {
  const c = await pool().getConnection();
  const n = (x: unknown) => (x as { affectedRows: number }).affectedRows;
  let kept = 0, fresh = 0, other = 0, gone = 0, infoGone = 0;
  try {
    await c.beginTransaction();
    const [un] = await c.query(`SELECT COUNT(*) n FROM app_partner_account_keep K WHERE NOT ${EDITED}`);
    fresh = Number((un as { n: number }[])[0].n);
    // 번호는 같은데 다른 업체가 된 곳: 붙이지 않고, 남아 있던 나눈 값도 치운다
    const [mis] = await c.query(
      `DELETE A FROM app_partner_account A JOIN app_partner_account_keep K ON K.partner_num = A.partner_num
       JOIN fone_partners P ON P.num = K.partner_num WHERE NOT (${SAME_PARTNER})`,
    );
    other = n(mis);
    await c.query(
      `REPLACE INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at)
       SELECT K.partner_num, K.bank, K.account_no, K.holder, K.raw, K.sure, K.note, K.updated_at
       FROM app_partner_account_keep K JOIN fone_partners P ON P.num = K.partner_num AND ${SAME_PARTNER} WHERE ${EDITED}`,
    );
    const [set] = await c.query(
      `UPDATE fone_partners P JOIN app_partner_account_keep K ON K.partner_num = P.num AND ${SAME_PARTNER}
       SET P.account_number = K.raw
       WHERE ${EDITED} AND K.raw IS NOT NULL AND NOT ${sameRaw("K.raw", "P.account_number")}`,
    );
    kept = n(set);
    // 사업자등록번호·사용 중지: 없어진 업체와, 번호는 같은데 다른 업체가 된 곳에는 남기지 않는다
    const [info] = await c.query(
      `DELETE K FROM app_partner_info K LEFT JOIN fone_partners P ON P.num = K.partner_num WHERE P.num IS NULL OR (K.com_name IS NOT NULL AND NOT (${SAME_PARTNER}))`,
    );
    infoGone = n(info);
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
    `업체 계좌: 새 인트라넷에서 고친 값은 그대로 둠(예전 칸도 맞춘 곳 ${kept}), 고치지 않은 ${fresh}곳은 예전 인트라넷 값을 따름, 번호는 같고 업체 이름이 달라 붙이지 않은 ${other}곳, 사라진 업체 ${gone}곳 치움. 사업자등록번호·사용 중지를 치운 업체 ${infoGone}곳`,
  );
}

/**
 * 전환을 「완료」로 적고, 그 뒤에야 다시 할 때 쓰는 것(떠 둔 업체 계좌·지난 기준 DB)을 지운다.
 * 지우기가 실패해도 전환은 끝난 것이라 경고만 남긴다(한 달 뒤 정리가 다시 지운다).
 * imported: 바꾼 덤프를 「반영함」으로 적는 일. 실패해도 다음 회차의 감시가 전환에 쓴 덤프로 다시 적는다(seeOldDumps)
 */
export async function finishCutoverDone(msg: string, base: string, imported: () => Promise<void> = async () => {}) {
  await finishCutover(true, msg);
  await imported().catch((e) => warn(`전환은 끝났지만 반영한 자료를 적거나 오래된 덤프를 지우지 못했습니다(다음 회차가 다시 적습니다): ${errorSummary(e)}`));
  try {
    await clearPartnerKeep();
    await pool().query(`DROP DATABASE IF EXISTS \`${base}\``);
  } catch (e) {
    warn(`전환은 끝났지만 떠 둔 업체 계좌·지난 기준(${base})을 지우지 못했습니다(한 달 뒤 정리가 지웁니다): ${errorSummary(e)}`);
  }
}

export type CutoverPick = { go: true; ref: string } | { go: false; msg: string };
/**
 * 예약한 전환을 어떤 덤프로 할지(예전 서버는 바꾸지 않음).
 * 예약 화면에 보인 덤프(dumpRef)로만 한다. 시간이 지났다고, 또는 더 새 자료가 있다고 다른 덤프로 바꾸지 않는다.
 *   - 그보다 새 덤프가 올라와 있으면 예약 뒤(또는 화면을 본 뒤) 예전 인트라넷 자료가 바뀐 것이라 아무것도 바꾸지 않고 실패.
 *   - 그 덤프 파일이 버킷(sync/·keep/)에 없으면 실패.
 */
export function cutoverPick(dumpRef: string | null, d: Pick<Dumps, "all" | "latest">): CutoverPick {
  const again = "아무것도 바뀌지 않았습니다. 화면의 「반영된 예전 인트라넷 자료」 시각을 확인하고 다시 예약해 주세요.";
  if (!dumpRef) return { go: false, msg: `예약에 어느 예전 인트라넷 자료로 바꿀지 적혀 있지 않아 전환하지 않았습니다. ${again}` };
  if (d.latest && d.latest > dumpRef)
    return { go: false, msg: `예약할 때 본 자료(${dumpWhen(dumpRef)}) 뒤에 예전 인트라넷 자료가 바뀌어(${dumpWhen(d.latest)}) 전환하지 않았습니다. 예전 인트라넷 입력이 아직 멈추지 않았을 수 있습니다. ${again}` };
  if (!d.all.has(dumpRef)) return { go: false, msg: `예약할 때 본 자료(${dumpWhen(dumpRef)}) 파일이 버킷에 없어 전환하지 않았습니다. ${again}` };
  return { go: true, ref: dumpRef };
}

/**
 * 전환의 비밀번호 비교 기준(sql/023 app_cutover_pass, SHA-256 지문만). 직원마다 「지금 비밀번호 해시가 반영한 예전 인트라넷 값」을 적는다.
 * - 처음 시도: 비우고 지금 칸(마지막으로 가져온 값)으로 적는다.
 * - 멈춘 전환을 다시 할 때: 적힌 것은 그대로 두고, 없는 직원만 지금 칸으로 채운다(처음 시도가 적기 전에 끊긴 경우 포함).
 * 덤프로 바꾼 뒤에도 비밀번호를 맞추기 전에 없는 직원을 채우고(새 직원은 이 값으로 해시를 만든다), 맞춘 직원은 맞춘 값으로 바로 고친다.
 * 그래서 어디서 끊겨도 다시 할 때 「예전 인트라넷에서 바꾼 비밀번호」를 놓치지 않는다(코덱스 검토 12-17).
 * 아무것도 바꾸기 전에 실패하면 비운다. 끝난 전환에서는 바로 비우지 않는다: 끝맺는 마지막 단계에서 끊기면 다시 하게 되는데 그때 기준이 없으면
 * 칸을 이미 비운 뒤라 채울 값도 없다. 소금 없는 지문이라 짧은 비밀번호는 흔한 비밀번호를 대 보면 풀리므로, 한 달 뒤 정리(closeAfterCutover)가
 * 예전 인트라넷 덤프와 함께 지운다.
 */
export async function notePasswordsBefore(resuming: boolean) {
  if (!resuming) await clearPasswordNotes();
  await notePasswordsMissing();
}
/** 지문이 없는 직원만 지금 칸으로 채운다 */
export async function notePasswordsMissing() {
  await pool().query("INSERT IGNORE INTO app_cutover_pass (neo_id, pass_sha) SELECT neo_id, SHA2(neo_pass, 256) FROM fone_member WHERE neo_id IS NOT NULL AND COALESCE(neo_pass, '') <> ''");
}
/** 한 직원의 비밀번호를 맞춘 뒤 그 값을 기준으로 적는다 */
export async function notePasswordApplied(neoId: string, pass: string, db: Db = pool()) {
  await db.query("INSERT INTO app_cutover_pass (neo_id, pass_sha) VALUES (?, SHA2(?, 256)) ON DUPLICATE KEY UPDATE pass_sha = VALUES(pass_sha)", [neoId, pass]);
}
export async function clearPasswordNotes() {
  await pool().query("DELETE FROM app_cutover_pass");
}

/** 적어 둔 지문과 지금(덤프로 바꾼 뒤) 비밀번호 칸이 다른 직원 = 마지막 가져오기 뒤 예전 인트라넷에서 비밀번호를 바꾼 직원 */
export async function passwordsChangedSince(): Promise<{ neo_id: string; neo_pass: string }[]> {
  const [r] = await pool().query(
    "SELECT m.neo_id, m.neo_pass FROM fone_member m JOIN app_cutover_pass p ON p.neo_id = m.neo_id WHERE m.neo_pass <> '' AND SHA2(m.neo_pass, 256) <> p.pass_sha",
  );
  return r as { neo_id: string; neo_pass: string }[];
}

/**
 * ids 가운데 마지막 가져오기(견줄 기준 base 의 덤프) 뒤에 이 시스템에서도 비밀번호를 바꾼 직원. 양쪽에서 바꿨으면 이 시스템의 것을 둔다(가져오기·전환이 함께 쓰는 규칙).
 * 비밀번호를 적은 때가 그 덤프보다 뒤라도 다음은 직원이 바꾼 것이 아니다: 지금 해시가 기준의 비밀번호와 맞음(가져오기·설치가 맞춘 것),
 * 전환 지문(app_cutover_pass)이 기준과 다름(멈춘 앞 시도가 이미 맞춘 것).
 * 기준이 없으면 「바꾼 직원 없음」이 아니라 알 수 없는 것이라 멈춘다. 해시가 아직 없는 새 직원만이면 가릴 것이 없다
 */
export async function ownPasswords(c: Db, base: string, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const since = dumpTimeKst(await dumpRefOf(base, c));
  if (!since) {
    const [has] = await c.query("SELECT 1 FROM app_member_auth WHERE neo_id IN (?) LIMIT 1", [ids]);
    if ((has as unknown[]).length) throw new Error(noPassBase(base));
    return new Set();
  }
  const [r] = await c.query(
    `SELECT a.neo_id, a.pass_hash, b.neo_pass FROM app_member_auth a
       LEFT JOIN \`${base}\`.fone_member b ON b.neo_id = a.neo_id
       LEFT JOIN app_cutover_pass p ON p.neo_id = a.neo_id
      WHERE a.neo_id IN (?) AND a.updated_at >= ? AND (p.neo_id IS NULL OR p.pass_sha <=> SHA2(b.neo_pass, 256))
      ORDER BY a.neo_id FOR UPDATE OF a`,
    [ids, since],
  );
  const own = new Set<string>();
  for (const m of r as { neo_id: string; pass_hash: string; neo_pass: string | null }[])
    if (!m.neo_pass || !(await bcrypt.compare(m.neo_pass, m.pass_hash))) own.add(m.neo_id);
  return own;
}

const noPassBase = (base: string) =>
  `직원 비밀번호를 어느 쪽에서 바꿨는지 가릴 지난 기준(${base})이 없어 전환하지 않았습니다. 그대로 바꾸면 새 인트라넷에서 바꾼 비밀번호가 예전 것으로 돌아갈 수 있습니다. 시스템 담당에게 알려 주세요`;
/**
 * 가져온 적이 없어 지난 기준이 원래 없는 전환: 예전 쪽 비밀번호가 바뀐 직원이 있으면 옛 표를 바꾸기 전에 멈춘다(ownPasswords 가 가릴 수 없다).
 * 새 직원이나 비밀번호가 그대로인 직원뿐이면 맞출 것이 없으므로 막지 않는다. 읽기만 한다
 */
async function checkPasswordBase(names: ReturnType<typeof syncDbs>, resuming: boolean) {
  if (await dumpRefOf(names.base)) return;
  // 멈춘 전환을 다시 하는 때는 적어 둔 지문이 먼저다(칸은 이미 덤프 값이거나 비어 있다)
  const [r] = await pool().query(
    `SELECT 1 FROM \`${names.stage}\`.fone_member s JOIN app_member_auth a ON a.neo_id = s.neo_id
       LEFT JOIN fone_member m ON m.neo_id = s.neo_id LEFT JOIN app_cutover_pass p ON p.neo_id = s.neo_id AND ?
      WHERE s.neo_pass <> '' AND SHA2(s.neo_pass, 256) <> COALESCE(p.pass_sha, SHA2(NULLIF(m.neo_pass, ''), 256)) LIMIT 1`,
    [resuming],
  );
  if ((r as unknown[]).length) throw new Error(noPassBase(names.base));
}

/** 멈춘 전환을 이어서 해야 하는데 처음 기준을 알 수 없다(cutover.cutoverBase). 화면은 예약을 받지 않고(cutoverRef), 명령줄로 시작했을 때 여기서 멈춘다 */
class NoCutoverBase extends Error {
  constructor() {
    super(
      "멈춘 전환이 처음에 어느 자료를 기준으로 시작했는지 적혀 있지 않아 이어서 하지 않았습니다. 그대로 이으면 새 인트라넷에서 바꾼 비밀번호가 예전 것으로 돌아갈 수 있습니다. " + BASE_LOST_DO,
    );
  }
}

/** 전환이 옛 표를 이미 갈아 끼웠는지 (실패했을 때 안내를 다르게 한다) */
let replaced = false;

/**
 * 전환이 쓸 두 자료를 갖춘다: 마지막으로 반영한 덤프(last → base)와 바꿀 덤프(ref → stage). 업무 자료는 건드리지 않는다. 갖추지 못하면 던진다.
 * 업체 이름·계좌·직원 비밀번호 가운데 「새 인트라넷에서 고친 것」은 마지막으로 반영한 덤프와 견주어 가린다. 그 기준이 없거나 다른 덤프면(DB 를 되살린 직후 등)
 * 예전 인트라넷에서 바꾼 계좌를 옛 값으로 덮거나 새 인트라넷에서 바꾼 비밀번호를 예전 것으로 되돌리므로, 아무것도 바꾸기 전에 갖춘다.
 * 멈춘 전환을 다시 할 때도(resuming) 갖춘다: 떠 둔 업체 계좌는 비밀번호를 가려 주지 않는다
 */
export async function cutoverSources(x: DumpCtx, ref: string, last: string, resuming = false) {
  const names = syncDbs(x.database);
  const busy = "Cloud SQL에서 다른 작업이 진행 중입니다. 잠시 뒤 다시 실행하세요";
  if (last) {
    if ((await ensureDump(x, last, names.base, BASE_NAME)) === "busy") throw new Error(busy);
    // 운영 DB 와 같은 글자로 견주게 한다(바뀐 것만 가져오기도 세 DB 를 이렇게 맞춘다. 여러 번 해도 같다)
    const c = await pool().getConnection();
    try {
      await decodeOldEntities(c, names.base);
    } finally {
      c.release();
    }
  }
  await checkPartnerBase(names.base, resuming);
  if ((await receiveDump(x, ref, names.stage)) === "busy") throw new Error(busy);
  await checkPasswordBase(names, resuming);
}

async function fullReplace(
  a: { project: string; bucket: string; instance: string; database: string; ref: string; last: string; files: DumpFiles; dumps: Dumps; names: ReturnType<typeof syncDbs>; resuming: boolean },
): Promise<string> {
  // 바꾸기 전 검사는 읽기만 한다. 운영 표에 처음 쓰는 일은 아래 백업 뒤다.
  // 구버전(2025·2026) 자료 파일이 없으면 그 자료가 빠진 채 '끝남'이 되므로, 아무것도 바꾸기 전에 멈춘다
  const cafe24 = await readObject(a.bucket, CAFE24_OBJECT);
  if (cafe24 === null) throw new Error(`cafe24 인트라넷(2025·2026) 자료 파일(gs://${a.bucket}/${CAFE24_OBJECT})이 없어 전환을 시작하지 않았습니다`);
  checkCafe24(cafe24); // 다른 파일이면 운영 표를 바꾸기 전에 멈춘다
  // 구버전 자료의 번호 기록이 있어야 아래에서 새 인트라넷 자료와 가려 지운다. 기록은 회차 첫머리(work)가 적는다.
  // 멈춘 전환을 다시 하는 때는 앞 회차가 이미 비웠을 수 있다(구버전 페이먼트 기록은 파일 번호로 옮겨 둔 채라 그대로 이어진다)
  if (!a.resuming && !(await cafe24Recorded()))
    throw new Error("cafe24 인트라넷(2025·2026) 자료의 번호 기록이 없어 전환을 시작하지 않았습니다. 자동 가져오기 기록에서 cafe24 인트라넷 자료 오류를 먼저 확인해 주세요");
  // 견줄 기준을 맞추고, 덤프를 먼저 따로 받아 원본 지문과 견준다. 다르면 운영 DB에는 손대지 않고 멈춘다
  log(`먼저 따로 받아 확인: gs://${a.bucket}/${a.files.dump}`);
  await cutoverSources(a, a.ref, a.last, a.resuming);
  // 실패할 수 있는 버킷 일은 바꾸기 전에 한다(날수 설정 확인, 이 덤프 한 벌 남기기)
  keepDays();
  await keepDump(a.bucket, a.dumps, a.ref);
  log("바꾸기 전 백업을 만듭니다");
  await backup(a.project, a.instance);
  // 업체 계좌 나눈 값은 바꾸는 동안 화면이 다시 나눠 덮을 수 있어 먼저 따로 떠 둔다
  await keepPartnerAccounts(a.names.base, a.resuming);
  // 바꾸기 전 비밀번호 칸의 지문을 적어 둔다: 바꾼 뒤 달라진 직원은 예전 인트라넷에서 마지막으로 비밀번호를 바꾼 사람이다(notePasswordsBefore 머리말)
  await notePasswordsBefore(a.resuming);
  // 멈춘 전환을 다시 하는 것이면 앞 시도가 끝에 건 중복·연결 장치를 먼저 뺀다. 덤프가 옛 표를 지우고 다시 만들 때 막히거나 어긋나지 않게
  const dropped = await dropCutoverConstraints(pool());
  if (dropped.length) log(`전환 뒤 장치 뺌(다시 전환): ${dropped.join(", ")}`);
  log(`통째로 바꾸기: gs://${a.bucket}/${a.files.dump}`);
  // 가져오기를 요청한 뒤로는 도중에 실패해도 옛 표가 일부 바뀌었을 수 있다
  const guarded = await prepareDump(a.bucket, a.files.dump, a.database, a.database);
  replaced = true;
  if ((await importDump(a.project, a.instance, guarded, a.database)) === "busy") {
    replaced = false;
    throw new Error("Cloud SQL에서 다른 작업이 진행 중입니다. 잠시 뒤 다시 실행하세요");
  }
  // 옛 표는 덤프의 원래 모양으로 돌아왔다. 새 표(app_*)는 그대로라 다시 만들 것은 없고, 옛 표에 더한 것(넓힌 칸·색인)만 다시 맞춘다
  await fitOldTables(pool(), log);
  await mustMatchSource(a.bucket, a.files, a.ref, a.database, "새 DB");
  log("지문 일치: 새 DB의 옛 표가 예전 인트라넷과 같습니다");
  return cutoverBody(a, {
    cafe24: () => applyCafe24(async () => cafe24, log, { replaced: true }),
  });
}

/**
 * 전환 본체: 덤프로 옛 표를 바꾸고 지문이 맞은 뒤의 DB 일 전부.
 * 빈 날짜·바꿔 적은 기호 → 비밀번호 맞추기 → 시험 자료 비우기 → 구버전 자료 → 새 번호 시작 → 지웠던 프로젝트·번호 → 업체 계좌 → 옛 값 정리 →
 * 연결 표·전환 뒤 장치 → 평문 비밀번호 비우기 → 전환 사진·대조표 → 변경 기록. 클라우드(버킷·Cloud SQL) 일은 steps 로만 받아
 * tests/cutover-body.test.ts 가 로컬 DB 에서 이 순서 그대로 돌려 본다.
 */
export async function cutoverBody(
  a: { database: string; ref: string; names: ReturnType<typeof syncDbs> },
  steps: { cafe24: () => Promise<Cafe24Result> },
): Promise<string> {
  const zc = await pool().getConnection();
  try {
    log(`빈 날짜(0000-00-00)를 NULL로 바꿈: ${await zeroDatesToNull(zc, a.database)}칸`);
    log(`예전 인트라넷이 바꿔 적은 기호(&gt; 등)를 되돌림: ${await decodeOldEntities(zc, a.database)}칸`);
  } finally {
    zc.release();
  }
  // 비밀번호: 이 시스템에서 바꾼 것은 둔다. 새로 생긴 직원과, 마지막 가져오기 뒤 예전 인트라넷에서만 비밀번호를 바꾼 직원만 맞춘다(양쪽에서 바꿨으면 이 시스템의 것, ownPasswords)
  // 지문이 없는 직원(새 직원·바꾸기 전 칸이 빈 직원)은 이 덤프 값을 기준으로 먼저 적는다. 새 직원은 아래 rehash 가 같은 값으로 만든다
  await notePasswordsMissing();
  const r = await rehash("missing");
  // 적어 둔 지문과 다른 직원만 맞추고, 맞출 때마다 그 값으로 기준을 고친다(중간에 끊겨도 다시 할 때 남은 직원만 맞춘다)
  let changed = 0;
  let own = 0;
  for (const m of await passwordsChangedSince()) {
    // 해시와 기준을 한 번에 바꾼다(둘 사이에서 끊기면 다시 할 때 어긋난 기준과 견주게 된다)
    const mine = await tx(async (conn) => {
      if ((await ownPasswords(conn, a.names.base, [m.neo_id])).size) return true;
      await setPassword(m.neo_id, m.neo_pass, conn);
      await notePasswordApplied(m.neo_id, m.neo_pass, conn);
      return false;
    });
    if (mine) own++;
    else changed++;
  }
  log(`비밀번호: 새 직원 ${r.made}명 만듦, 예전 인트라넷에서 방금 바뀐 ${changed}명 맞춤, 양쪽에서 바꿔 새 인트라넷 것을 둔 ${own}명, 나머지는 그대로`);
  // 시험 자료의 번호에 붙은 기록은 비운다. 시스템 설정(app_setting)·변경 기록(app_audit_log)·비밀번호(app_member_auth)는 남긴다
  for (const { table, where } of CUTOVER_WIPE) {
    await pool().query(`DELETE FROM \`${table}\`${where ? ` WHERE ${where}` : ""}`);
    log(`비움: ${table}`);
  }
  // 지난 기준(base)은 여기서 버리지 않는다: 이 뒤에서 멈추면 다시 할 때 업체 계좌를 가리는 데 쓴다(finishCutoverDone 이 완료 뒤 지운다).
  // 걸러 받은 이번 덤프(stage)는 「전환에 쓴 예전 인트라넷 자료」로 한 달 남겨 대조표와 전환 뒤 감시(watchAfterCutover)가 쓴다
  // 구버전 자료를 다시 넣는다(번호 기록을 새로 하고, 구버전 페이먼트에 붙은 기록을 새 번호로 옮긴다)
  // 전환 뒤 자료는 마지막 모습이라 확인표가 어긋나면 끝남으로 치지 않는다(다시 예약하면 처음부터 다시 넣고 다시 확인한다)
  const c24 = await steps.cafe24();
  if (c24.state !== "ok") throw new Error("cafe24 인트라넷(2025·2026) 자료를 넣지 못했습니다");
  if (c24.mismatch) throw new Error(c24.mismatch);
  // 덤프가 되돌린 다음 번호를 다시 올린다. 남는 변경 기록이 번호로 이어지므로, 거기 나온 번호는 새 자료에 다시 쓰지 않는다
  const bands = await pool().getConnection();
  try {
    const [m] = await bands.query("SELECT COALESCE(MAX(target_num), 0) n FROM app_audit_log");
    await ensureIdBands(bands, a.database, log, Number((m as { n: number }[])[0].n));
  } finally {
    bands.release();
  }
  // 새 인트라넷에서 지웠던 예전·구버전 프로젝트를 다시 지우고, 번호가 겹치거나 없는 프로젝트(2027년 번호부터)에 새 번호를 붙인다.
  // 가져오기 기록을 비운 뒤에 해야 「예전 번호 → 새 번호」 기록이 남는다. 구버전 자료를 넣은 뒤에 해야 지웠던 구버전 프로젝트도 다시 지운다
  const settle = await pool().getConnection();
  let settled;
  try {
    settled = await settleImportedProjects(settle, a.database, log);
  } finally {
    settle.release();
  }
  await carryPartnerAccounts();
  // 옛 표에 섞인 값(승인·PO 칸 빈칸, 카드 구분 옛 이름, 줄 상태, 공통 칸, 팀·국·아이디 빈칸, 줄 번호·계산서 빈 줄·날짜 모양)을 한 모양으로.
  // 전환 때만 한다(가져오기 중엔 옛 승인을 막게 된다). 팀 이름은 설정의 팀 목록 글자로 맞춘다
  const nv = await normalizeLegacyValues(pool(), allSubteamsOf(await getSettings()));
  log(normalizeSummary(nv));
  // 사용 중지한 비용 분류 표시는 남기되, 전환으로 없어진 분류(새 인트라넷에서 시험으로 만든 것)의 표시는 치운다
  const [gone] = await pool().query(cateOffOrphanSql(a.database));
  log(`없어진 비용 분류의 사용 중지 표시 치움: ${(gone as { affectedRows: number }).affectedRows}건`);
  // 페이먼트에 묶은 견적 줄 표를 옛 칸에서 다시 만들고(위에서 비웠고 줄 번호 모양도 막 맞췄다), 전환 뒤 중복·연결 장치를 건다
  const relinked = await rebuildPaymentLines(pool());
  log(`페이먼트에 묶은 견적 항목: ${relinked}건 다시 만듦`);
  const guard = await ensureCutoverConstraints(pool());
  // 이 시스템에서 이름을 맞춰 둔 등록이 예전 이름으로 돌아와 한 사업자등록번호에 업체명이 둘이 될 수 있다. 어느 이름이 맞는지는 사람이 정한다
  guard.problems.push(...(await splitBizNames(pool(), a.database)).map((x) => x.detail));
  if (guard.cleaned.length) log(`가리키는 곳이 없어진 기록 정리: ${guard.cleaned.join(", ")}`);
  log(`전환 뒤 장치 걸음: ${guard.added.length}개${guard.problems.length ? ` · 확인 필요 ${guard.problems.length}건` : ""}`);
  // 전환 뒤에는 옛 글자 그대로의 비밀번호를 쓸 일이 없으므로 비운다 (해시가 만들어진 직원만).
  // 비교 기준은 처음 시도 때 적은 지문(app_cutover_pass)이라, 여기서 비운 뒤 멈춰도 다시 할 때 바뀐 비밀번호를 놓치지 않는다(코덱스 검토 12-17)
  const [wiped] = await pool().query("UPDATE fone_member m JOIN app_member_auth a ON a.neo_id = m.neo_id SET m.neo_pass = '' WHERE m.neo_pass <> ''");
  log(`옛 비밀번호 칸 비움: ${(wiped as { affectedRows: number }).affectedRows}명`);
  const msg = `${dumpWhen(a.ref)} 시점의 예전 인트라넷 자료(지문 일치)와 cafe24 인트라넷 자료로 바꿨습니다. 그대로 둔 것: ${CUTOVER_KEEP}.${
    settled.dropped || settled.kept ? ` 새 인트라넷에서 지웠던 프로젝트 ${settled.dropped}건은 다시 지웠습니다${settled.kept ? `(딸린 자료가 있어 남긴 것 ${settled.kept}건)` : ""}.` : ""
  }${settled.renumbered ? ` 번호가 겹치거나 없던 프로젝트 ${settled.renumbered}건에 새 번호를 붙였습니다(가져오기 기록의 「번호부여」).` : ""} ` +
    `이제 예전 인트라넷 자료는 가져오지 않고, 자동 실행이 켜져 있으면 ${AFTER_CUTOVER_DAYS}일 동안 예전 인트라넷에 입력이 들어오는지만 살핍니다.` +
    (guard.problems.length ? `\n[확인 필요] ${guard.problems.join(" ")}` : "");
  // 전환 직후 옛 표 사진과 대조표. 사진은 모든 정리가 끝난 이 모습이다: 이 뒤로 바뀐 것은 모두 이 시스템에서 바꾼 것
  const at = kst(new Date());
  log(`전환 직후 사진: 옛 표 ${await snapshotLegacy(a.database, a.names.snapshot)}개를 ${a.names.snapshot} 에 떴습니다`);
  const notes = [
    settled.dropped ? `새 인트라넷에서 지웠던 프로젝트 ${settled.dropped}건을 다시 지움` : "",
    settled.kept ? `지웠던 프로젝트 가운데 딸린 자료가 있어 남긴 것 ${settled.kept}건` : "",
    settled.renumbered ? `번호가 겹치거나 없던 프로젝트 ${settled.renumbered}건에 새 번호` : "",
    ...guard.problems.map((x) => `확인 필요: ${x}`),
  ].filter(Boolean);
  const report = await cutoverReport(a.names.stage, a.database, a.ref, at, notes);
  // 변경 기록은 남기므로, 어디까지가 시험 기간의 기록인지 한 줄 적어 둔다(결과와 같은 트랜잭션)
  await tx(async (c) => {
    await noteCutoverResult(a.ref, at, JSON.stringify(report), c);
    await c.query(
      "INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, target_num, pro_num, title, detail) VALUES (?, ?, '시스템', 'setting', '수정', NULL, NULL, ?, ?)",
      [kst(new Date()), SYSTEM_ACTOR, "전환 실행: 이 기록보다 앞선 기록은 시험 기간의 것", JSON.stringify({ note: msg })],
    );
  });
  log(`끝: ${msg}`);
  return msg;
}

/** 한 번에 한 회차만: DB에 이름표 잠금을 걸고 끝날 때까지 쥔다. 못 걸면 앞 회차가 아직 도는 중이다 */
export const SYNC_LOCK = "plant8_intranet_sync";
/** 이름표 잠금을 따로 연 연결로 쥔다(연결을 닫으면 풀린다). waitSec 안에 못 쥐면 null */
async function takeLock(name: string, waitSec: number): Promise<mysql.Connection | null> {
  const c = await mysql.createConnection(connectionOptions({ database: undefined }));
  const [r] = await c.query("SELECT GET_LOCK(?, ?) ok", [name, waitSec]);
  if (Number((r as { ok: number | null }[])[0]?.ok) === 1) return c;
  await c.end().catch(() => {});
  return null;
}

/** 스스로 푼 뒤 닫는다: 닫기만 하면 DB 가 끊긴 것을 알아챌 때까지 잠금이 남아, 바로 이어 돌린 회차가 「앞선 회차가 진행 중」으로 건너뛴다 */
async function dropLock(c: mysql.Connection, name: string) {
  await c.query("SELECT RELEASE_LOCK(?)", [name]).catch(() => {});
  await c.end().catch(() => {});
}

/** 사람이 일부러 돌린 회차인가(전환·새 자료 요구·한 달 뒤 정리). 건너뛰면 「한 것」으로 오해하므로, 하지 못했으면 실패로 끝내 다시 돌리게 한다 */
const byHand = () => ["FULL_REPLACE", "REQUIRE_NEW", "CLOSE_ROLLBACK"].some((k) => process.env[k] === "1");

/** 한 회차(Cloud Run 작업 한 번). tests/sync-job-flow.test.ts 가 가짜 버킷·Cloud SQL API 로 갈래마다 돌려 본다 */
export async function runOnce() {
  const project = env("PROJECT_ID");
  const bucket = env("BUCKET");
  const instance = env("INSTANCE");
  const database = env("DB_NAME");

  const lock = await takeLock(SYNC_LOCK, 0);
  if (!lock) {
    if (byHand()) throw new NotRun("앞선 가져오기·전환이 아직 진행 중입니다. 끝난 뒤 다시 실행하세요");
    return log("앞선 회차가 아직 진행 중이라 이번 회차는 건너뜁니다");
  }
  try {
    // DB 를 되살리는 중이면(deploy/restore-db.sh 가 표시 DB 를 만든다) 운영 DB 에 쓰는 일(가져오기·업체 계좌 나눔)을 아무것도 하지 않는다.
    // 되살리는 중인 DB 에 쓰거나 지우려는 DB 를 붙잡지 않게. 스크립트가 15분 실행도 멈추지만, 손으로 돌린 회차도 여기서 멈춘다
    // 사람이 일부러 돌린 회차는 실패로 끝낸다: 성공으로 끝내면 전환·정리 스크립트가 「끝났다」고 하고 다음 일(작업·업로드 통로 지우기)을 한다
    if (await restoreHeld(database)) {
      if (byHand()) throw new NotRun("DB를 되살리는 중이라 실행하지 않았습니다. 아무것도 바뀌지 않았습니다. 되살리기가 끝난 뒤 다시 실행하세요");
      return log("DB를 되살리는 중이라 이번 회차는 아무것도 하지 않습니다");
    }
    // 배포 뒤처짐 확인은 가져오기 성공·실패와 상관없이 먼저 한다(가져오기가 계속 실패하는 까닭이 옛 버전일 수도 있다)
    await checkDeployLag().catch((e) => log(`배포 뒤처짐 확인 중 오류: ${e instanceof Error ? e.message : e}`));
    await work(project, bucket, instance, database);
    // 가져온 업체 계좌(예전 한 칸)를 은행·계좌번호·예금주로 나눠 적는 곳은 여기 한 곳이다(화면은 읽기만 한다, accounts.ts 머리말).
    // 바꾼 것만 다루므로 가져올 것이 없던 회차에도 돌려 둔다(전환 뒤 첫 회차 포함).
    // 전환이 중간에 멈춰 옛 표가 온전하지 않으면 하지 않는다(scripts/migrate.ts 와 같은 판단): 비어 있는 업체 표를 보고 계좌를 지운다
    if (await oldTablesWhole(pool())) {
      const split = await syncPartnerAccounts();
      if (split) log(`업체 계좌 나눔: ${split}곳`);
    }
  } finally {
    await dropLock(lock, SYNC_LOCK);
  }
}

/**
 * 운영 버전이 main 보다 뒤처졌는지 한 시간에 한 번 본다(src/lib/deployLag.ts). 매시 첫 회차(5분)에만 묻는다.
 * GitHub 에 닿지 못하거나 한도에 걸리면(403·429·5xx) 기록만 남긴다(경고하면 GitHub 사정으로 경보가 잦아진다).
 * 404 는 저장소 이름(deploy/config.env CODE_REPO)이나 운영 커밋이 GitHub 에 없는 것이라 설정을 고쳐야 해 경고한다
 */
export async function checkDeployLag(now = new Date(), get: typeof fetch = fetch) {
  if (now.getUTCMinutes() >= 15) return;
  const repo = process.env.CODE_REPO;
  // 직원 접속을 받는 웹의 커밋(deploy/common.sh follow_web). 이 작업 자신의 커밋(APP_COMMIT)은 접속을 못 넘긴 배포에서도 새것이다
  const commit = process.env.WEB_COMMIT || process.env.APP_COMMIT;
  if (!repo || !commit || commit === "unknown") return log("운영 커밋(WEB_COMMIT)·저장소(CODE_REPO)를 몰라 배포 뒤처짐을 보지 않았습니다");
  const base = `${process.env.GITHUB_API_BASE || "https://api.github.com"}/repos/${repo}`;
  const headers = { Accept: "application/vnd.github+json", "User-Agent": "intranet-sync" };
  let r: Response;
  try {
    r = await get(`${base}/compare/${commit}...main?per_page=100`, { headers, signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    return log(`배포 뒤처짐을 보지 못했습니다(GitHub 접속 실패: ${e instanceof Error ? e.message : e})`);
  }
  if (r.status === 404) return warn(`배포 뒤처짐을 볼 수 없습니다: GitHub 에 저장소(${repo}) 또는 운영 커밋(${commit.slice(0, 7)})이 없습니다. deploy/config.env CODE_REPO 를 확인하세요`);
  if (!r.ok) return log(`배포 뒤처짐을 보지 못했습니다(GitHub 답 ${r.status})`);
  // 더 묻다가 실패하면(한도 등) 이번 시간은 기록만 남기고 넘어간다(runOnce 가 받는다)
  const more = async <T>(p: string) => {
    const x = await get(p, { headers, signal: AbortSignal.timeout(15_000) });
    if (!x.ok) throw new Error(`GitHub 답 ${x.status}`);
    return (await x.json()) as T;
  };
  /** 100개씩 끝까지(또는 done 이 그만이라고 할 때까지) 읽는다. 다 읽지 못하면 모자란 채로 판정하지 않고 오류로 끝낸다 */
  const pages = async <T>(p: string, done: (page: T[]) => boolean = () => false) => {
    const out: T[] = [];
    for (let n = 1; n <= 30; n++) {
      const x = await more<T[]>(`${p}${p.includes("?") ? "&" : "?"}per_page=100&page=${n}`);
      out.push(...x);
      if (x.length < 100 || done(x)) return out;
    }
    throw new Error("GitHub 목록이 너무 길어 끝까지 읽지 못함");
  };
  // 커밋은 100개씩, 바뀐 파일은 첫 쪽에만 온다. 커밋을 끝까지 모아야 오래 밀린 것이 빠지지 않는다
  const cmp = (await r.json()) as Compare;
  for (let n = 2; (cmp.commits?.length ?? 0) < (cmp.total_commits ?? 0); n++) {
    const next = (await more<Compare>(`${base}/compare/${commit}...main?per_page=100&page=${n}`)).commits ?? [];
    if (!next.length) throw new Error("GitHub 커밋 목록을 끝까지 읽지 못함");
    cmp.commits!.push(...next);
  }
  const lag = await deployLag(cmp, commit, now, {
    until: async (sha) => (await more<Compare>(`${base}/compare/${commit}...${sha}?per_page=1`)).files ?? [],
    files: (pr) => pages<ChangedFile>(`${base}/pulls/${pr}/files`),
    // 합친 뒤에 고쳐진 PR 도 고친 때가 합친 때보다 뒤라, 고친 때 차례로 since 까지 읽으면 그 뒤에 합친 PR 이 모두 들어 있다
    urgent: async (since) => {
      const pulls = await pages<MergedPull>(`${base}/pulls?state=closed&base=main&sort=updated&direction=desc`, (p) => Date.parse(p.at(-1)!.updated_at ?? "") < since);
      const events = await pages<LabelEvent>(`${base}/issues/events`, (e) => Date.parse(e.at(-1)!.created_at) < since);
      return urgentAtMerge(pulls, events);
    },
  });
  if (lag) warn(lag);
}

/** 이 회차가 맡은 전환의 예약 번호(app_cutover.requested_at). null = 전환을 맡지 않음, undefined = 전환 상태를 아직 읽지 못함. 실패 기록에 함께 적는다(cutover.showsFail) */
let booking: string | null | undefined;
export async function work(project: string, bucket: string, instance: string, database: string) {
  booking = undefined;
  // 새 표(app_*)를 먼저 맞춘다. 아래에서 읽고 쓰는 전환 상태·가져오기 기록 표가 늘 있게 한다
  await applyAppTables(log, { job: true });
  // sql/105 는 웹이 새로 뜰 때 한 번 돈다. 작업은 그 뒤에 배포되어 그 사이 옛 작업이 '-' 기록을 다시 남길 수 있으므로 회차마다 맞춘다(색인으로 찾아 없으면 바로 끝난다)
  await pool().query("UPDATE app_audit_log SET actor_id = ? WHERE actor_id = '-' AND actor_name = ?", [SYSTEM_ACTOR, OLD_INTRANET_NAME]);
  // 전환이 끝났으면 더는 가져오지 않는다. 예약이 있으면 이번 회차가 전환을 실행한다
  const cut = await getCutover();
  booking = cut?.status === "requested" ? cut.requested_at : null;
  const forced = process.env.FULL_REPLACE === "1";
  // 한 달 뒤 정리(deploy/stop-sync.sh 가 이 값을 주고 한 번 돌린다)
  if (process.env.CLOSE_ROLLBACK === "1") return closeAfterCutover(project, bucket, instance, database, cut);
  // 전환이 끝났으면 더는 가져오지 않고, 예전 인트라넷에 입력이 들어오는지만 본다
  if (cut?.status === "done" && !forced) {
    await watchAfterCutover(project, bucket, instance, database, cut);
    return;
  }
  // 끝난 전환은 다시 하지 않는다: 전환 뒤 입력한 자료가 통째로 사라진다. 되돌리는 길은 DB 되살리기(deploy/restore-db.sh) 하나다
  if (cut?.status === "done")
    throw new NotRun("이미 전환이 끝났습니다. 다시 실행하면 전환 뒤에 입력한 자료가 모두 사라지므로 멈춥니다. 전환 전으로 되돌리려면 DB를 되살립니다(deploy/restore-db.sh).");
  // 잠금을 쥐었는데 '진행 중'으로 남아 있으면 지난 전환이 중간에 끊긴 것이다
  // 자료가 일부만 바뀌었을 수 있으므로 「멈춤」으로 적어 저장을 계속 막는다(다시 예약해 끝낼 때까지)
  if (cut?.status === "running")
    await finishCutover(false, "지난 전환이 중간에 끊겼습니다. 자료가 일부만 바뀌었을 수 있어 저장을 막아 두었습니다. 다시 예약하면 처음부터 다시 합니다(직전 백업 있음).", true);
  // 반쯤 바뀐 DB에는 바뀐 것만 가져오기를 하지 않는다(다시 예약하면 처음부터 통째로 바꾼다)
  // 자료를 바꾸다 멈춘 DB(멈춘 전환을 다시 예약한 것 포함)
  const stopped = cut?.status === "running" || cut?.status === "broken";
  const halfway = stopped || (cut?.status === "requested" && cut.from_broken === 1);
  const d = await listDumps(bucket);
  const latest = d.latest;
  const last = await importedRef();
  // 화면이 보여 줄 「지금 반영된 예전 인트라넷 자료」와 반영 전인 더 새 자료. 전환이 멈춘 동안에도 적는다:
  // 멈춘 전환은 이 최신 자료로 다시 예약하므로 화면이 지금 버킷의 최신 자료를 알아야 한다
  // 명령줄 전환도 반영 전인 새 자료는 적는다: 그 자료 때문에 멈춘 뒤 화면이 같은 옛 자료로 다시 예약받지 않게(팔-01)
  const newer = latest && (!last || latest > last) ? latest : null;
  await (forced ? notePendingRef(newer) : noteSyncState(last || null, newer));
  // 예전 서버가 평일 하루 넘게 자료를 보내지 않으면 경보. 화면도 같은 함수로 보인다
  const silent = forced ? null : sourceSilent(latest);
  if (silent) warn(silent);
  // 반쯤 바뀐 DB에는 바뀐 것만 가져오기를 하지 않는다(다시 예약하면 처음부터 통째로 바꾼다)
  if (stopped && !forced) return log("전환이 중간에 멈춘 상태라 가져오지 않습니다. 할 일은 「자료 가져오기·전환」 화면의 전환 상태에 있습니다");

  // 전환은 예약할 때 화면에 보인 자료(dump_ref)로만 한다. 그 뒤 자료가 바뀌었으면 아무것도 바꾸지 않고 실패로 끝낸다
  // 명령줄(forced)도 기다리는 예약이 있으면 그 예약을 집어 같은 검사를 거친다: 관리팀이 확인한 자료와 다른 자료로 바꾸지 않는다(칠-02)
  const taken = forced && cut?.status !== "requested" ? null : await takeCutover();
  if (forced && cut?.status === "requested" && !taken) throw new NotRun("그사이 화면에서 전환 예약이 바뀌었습니다. 아무것도 바꾸지 않았습니다. 상태를 확인하고 다시 실행하세요");
  // 이 회차가 맡은 것은 처음 읽은 예약이 아니라 실제로 집은 예약이다(그사이 취소하고 다시 예약했을 수 있다, 팔-03)
  booking = taken?.requested_at ?? null;
  // 멈춘 전환을 다시 예약했다가 그 사이 취소했으면(다시 「멈춤」) 반쯤 바뀐 DB이므로 바뀐 것만 가져오기를 하지 않는다
  if (halfway && !taken && !forced) return log("전환이 중간에 멈춘 상태라 가져오지 않습니다. 할 일은 「자료 가져오기·전환」 화면의 전환 상태에 있습니다");
  let ref = latest;
  if (taken) {
    const p = cutoverPick(taken.dump_ref, d);
    if (!p.go) {
      await finishCutover(false, p.msg);
      throw new Error(p.msg);
    }
    ref = p.ref;
  }
  if (!ref) {
    if (forced) throw new Error("버킷에 덤프가 없어 전환하지 못했습니다");
    return skip("버킷에 아직 올라온 덤프가 없습니다");
  }
  const names = syncDbs(database);
  // 파일 이름이 시각순이라, 이미 반영한 것보다 앞선 덤프로는 되돌리지 않는다(전환도 같다: 과거 자료로 통째로 바꾸지 않는다)
  if (last && ref < last) {
    const m = `쓸 덤프(${ref})가 이미 반영한 것(${last})보다 오래됐습니다. 과거로 되돌리지 않고 멈춥니다.`;
    if (taken) await finishCutover(false, `전환하지 못했습니다. 아무것도 바뀌지 않았습니다.\n${m}`);
    throw new Error(m);
  }
  // 구버전 자료 번호 기록을 자료를 바꾸거나 합치기 전에 갖춘다: 합치기의 중복 의심 찾기가 이 기록으로 구버전 자료와 새 입력을 가르고, 전환도 이것이 있어야 시작한다.
  // 전환이면 예약한 자료인지 확인한 뒤에 넣는다: 먼저 넣으면 「아무것도 바뀌지 않았습니다」가 틀린다(팔-04). 반쯤 바뀐 DB에는 넣지 않는다(전환이 처음부터 다시 넣는다)
  const fillCafe24 = (): Promise<Cafe24Result> => applyCafe24(() => readObject(bucket, CAFE24_OBJECT), log);
  if (forced || taken) {
    try {
      // 「진행 중」으로 적어 그동안 화면이 저장을 받지 않게 한다. 견줄 기준은 이 전환이 처음 시작할 때 적은 것이다(cutover.startSet)
      const cur = taken ?? (await markCutoverRunning());
      booking = cur.requested_at;
      if (cur.base_ref == null) throw new NoCutoverBase();
      await settleSaves();
      if (!halfway) await fillCafe24();
      // 옛 표를 갈아 끼우는 동안 새로 켜지는 서버가 표 맞추기(schema.applySchema)를 하지 못하게 같은 잠금을 쥔다
      const schemaLock = await takeLock(MIGRATE_LOCK, MIGRATE_WAIT_SEC);
      if (!schemaLock) throw new Error("다른 곳에서 표를 맞추는 중입니다. 잠시 뒤 다시 하세요");
      const msg = await fullReplace({ project, bucket, instance, database, ref, last: cur.base_ref, files: d.all.get(ref)!, dumps: d, names, resuming: halfway }).finally(() => dropLock(schemaLock, MIGRATE_LOCK));
      await finishCutoverDone(msg, names.base, async () => {
        await noteSyncState(ref, null);
        await pruneKeep(bucket, d, ref);
      });
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      // 옛 표를 바꾸기 전에 멈췄으면 떠 둔 업체 계좌도 버린다. 남기면 다음 전환이 그 사이 직원이 고친 계좌 대신 이 옛 사본을 되돌린다.
      // 멈춘 전환을 다시 하는 중이면 버리지 않는다: 그 사본은 처음 바꾸기 전에 뜬 것이고, 지금 DB는 반쯤 바뀌어 다시 뜰 수 없다
      if (!replaced && !halfway) {
        await clearPartnerKeep().catch((x) => log(`떠 둔 업체 계좌·이름을 비우지 못함: ${x instanceof Error ? x.message : x}`));
        await clearPasswordNotes().catch((x) => log(`비밀번호 기준을 비우지 못함: ${x instanceof Error ? x.message : x}`)); // 같은 까닭(sql/023)
      }
      const where = e instanceof NoCutoverBase ? "이번에는 아무것도 바꾸지 않았습니다." : replaced
        ? "자료를 바꾸기 시작한 뒤에 멈췄습니다. 시험으로 입력한 자료가 일부 또는 전부 지워졌고 cafe24 인트라넷 자료가 아직 안 들어갔을 수 있습니다. 입력하지 말고 다시 예약해 주세요. 처음부터 다시 합니다(직전 백업 있음)."
        : "아무것도 바뀌지 않았습니다. 다시 예약할 수 있습니다.";
      await finishCutover(false, `전환하지 못했습니다. ${where}\n${m.slice(0, 600)}`, replaced);
      throw e;
    }
    return;
  }
  const c24 = await fillCafe24();
  if (last === ref) {
    // 반영한 덤프는 keep/ 에 한 벌 둔다(예전 인트라넷이 이틀 넘게 바뀌지 않아 sync/ 에서 지워져도 쓸 수 있게)
    await keepDump(bucket, d, last);
    // 가져올 것이 없어도 거짓 중복 의심은 치운다(출처 기록이 갖춰졌을 때만. syncMerge.ts clearFalseDuplicates)
    if (c24.state === "ok" && (await cafe24Recorded())) {
      const cc = await pool().getConnection();
      try {
        const cleared = await clearFalseDuplicates(cc, database);
        if (cleared) log(`거짓 중복 의심 ${cleared}건 지움`);
      } finally {
        cc.release();
      }
    }
    await noteSyncCheck(`바뀐 것 없음 (${importedNote(last)}됨)${cafe24Note(c24)}`);
    return skip(`변경 없음 (마지막: ${last})`);
  }

  const conn = await pool().getConnection();
  try {
    // 견줄 기준(<DB>_aws)은 지난번에 반영한 덤프(last)를 온전히 받은 것이어야 한다. 아니면 그 덤프로 다시 만들고, 버킷에 없으면 멈춘다:
    // 빈 기준·틀린 기준으로 견주면 예전 인트라넷 줄을 모두 「추가」로 보아 이 시스템에서 고친 값을 예전 값으로 덮는다.
    const x: DumpCtx = { project, instance, bucket, database, dumps: d };
    const later = "Cloud SQL에서 다른 작업이 진행 중이라 다음 회차로 미룹니다";
    if ((await ensureDump(x, last, names.base, BASE_NAME)) === "busy") return skip(later);
    log(`받기: gs://${bucket}/${d.all.get(ref)!.dump}`);
    const t0 = Date.now();
    // 받은 덤프가 원본과 같은지도 여기서 본다. 다르면 새 DB에는 손대지 않고 멈춘다
    if ((await receiveDump(x, ref, names.stage)) === "busy") return skip(later);
    log(`받기 끝 (${Math.round((Date.now() - t0) / 1000)}초)`);

    // 빈 날짜(0000-00-00)는 세 DB 모두 NULL로 맞춘 뒤 견준다(한쪽만 바꾸면 고친 줄처럼 보인다)
    let zero = 0;
    for (const d of [names.stage, names.base, names.live]) zero += await zeroDatesToNull(conn, d);
    if (zero) log(`빈 날짜(0000-00-00) ${zero}칸을 NULL로 바꿈`);
    // 예전 인트라넷이 바꿔 적은 기호(&gt; 등)도 세 DB 모두 같이 되돌린 뒤 견준다
    let ent = 0;
    for (const d of [names.stage, names.base, names.live]) ent += await decodeOldEntities(conn, d);
    if (ent) log(`예전 인트라넷이 바꿔 적은 기호(&gt; 등) ${ent}칸을 원래 글자로 되돌림`);
    await ensureIdBands(conn, names.live, log);
    // 구버전 자료 기록을 갖추지 못했으면(파일 없음) 출처를 보는 일은 건너뛴다. 기록이 비면 구버전 자료를 모두 새 입력으로 본다
    const originKnown = c24.state === "ok" && (await cafe24Recorded());
    // 실패할 수 있는 버킷 복사는 반영하기 전에 한다. 반영한 뒤에 실패할 수 있는 일은 다음 회차가 다시 해도 되는 것만 남긴다
    keepDays(); // 날수 설정이 없으면 반영하기 전에 멈춘다
    await keepDump(bucket, d, ref);
    // 비밀번호와 「여기까지 반영함」은 자료와 한 번에 확정한다: 따로 적다가 실패하면 다음 회차가 같은 덤프를 다시 반영해 그사이 직원이 고친 것을 되돌린다
    const r = await mergeAws(conn, names, { originKnown, beforeCommit: async (c, m) => {
      const own = await ownPasswords(c, names.base, m.passwordChanged);
      for (const id of m.passwordChanged) {
        if (own.has(id)) {
          await c.query(
            `INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) SELECT ?, ?, 'fone_member', neo_no, '비밀번호: 양쪽에서 바꿔 새 인트라넷 것을 둠' FROM fone_member WHERE neo_id = ? LIMIT 1`,
            [nowKst(), SYNC_DROP_KIND, id],
          );
          m.conflicts++;
          continue;
        }
        const [who] = await c.query("SELECT neo_pass FROM fone_member WHERE neo_id = ? LIMIT 1", [id]);
        const pass = (who as { neo_pass: string | null }[])[0]?.neo_pass;
        if (pass) await setPassword(id, pass, c);
      }
      await noteSyncState(ref, null, c);
    } }, log);
    await noteSyncRun(
      `예전 인트라넷에서 추가 ${r.inserted}, 수정 ${r.updated}, 삭제 ${r.deleted}` +
        (r.conflicts ? `, 확인 필요 ${r.conflicts}` : "") + (r.duplicates ? `, 중복 의심 ${r.duplicates}` : "") +
        (r.tidied ? `, 딸린 기록 정리 ${r.tidied}` : "") + (r.codeDup ? `, 번호 겹침·없음 ${r.codeDup}` : "") +
        (r.differing || r.missing ? ` · 새 인트라넷에서 고쳐 예전과 다른 줄 ${r.differing}, 지운 줄 ${r.missing}` : " · 예전 인트라넷과 같은 내용"),
    );
    log(
      `반영: 추가 ${r.inserted}, 수정 ${r.updated}, 삭제 ${r.deleted}, 예전 쪽에서 비밀번호 바뀐 ${r.passwordChanged.length}명, 잠근 시간 ${(r.lockedMs / 1000).toFixed(1)}초(먼저 잠근 ${r.lockedRows}줄)` +
        (r.conflicts ? `, 확인 필요 ${r.conflicts}건(app_sync_log)` : "") +
        (r.duplicates ? `, 양쪽 입력 의심 ${r.duplicates}건` : ""),
    );
    log(
      r.differing || r.missing
        ? `예전 인트라넷 줄 가운데 새 인트라넷에서 고쳐 내용이 다른 줄 ${r.differing}, 지워서 없는 줄 ${r.missing}`
        : "예전 인트라넷의 모든 줄이 새 DB에 같은 내용으로 있습니다",
    );
    // 여기서 실패하면 기준만 뒤처진다: 다음 새 덤프 때 반영한 덤프(ref)로 다시 만든다(ensureDump)
    await promoteStage(conn, names);
  } finally {
    conn.release();
  }
  await pruneKeep(bucket, d, ref);
  // 덤프 이름의 시각(UTC, 20261125T094029Z)을 한국 시간으로 바꿔 알린다
  log(`${dumpWhen(ref)} 시점 예전 인트라넷까지 반영했습니다 [${ref.replace(/^sync\/|\.fp\.txt$/g, "")}]`);
  await noteSyncCheck(`${importedNote(ref)}함${cafe24Note(c24)}`);
}

/**
 * 전환 뒤 감시(한 달 동안 예전 서버 보내기를 그대로 두고, 예전 쪽에 입력이 들어오면 경보).
 * 예전 서버는 자료가 바뀌었을 때만 보낸다(로그인만 해도 보낸다). 새 덤프가 오면 걸러 받아(<DB>_old_input) 전환에 쓴 자료(<DB>_aws_new)와
 * 줄 단위로 견준다. 지문(fp.txt)은 건수·합계라 글자만 고친 것을 놓치므로 받은 것이 온전한지 보는 데만 쓴다. 경고의 상태 규칙은 cutover.nextOldInput.
 * 운영 DB 의 업무 자료는 건드리지 않는다(예전 쪽 입력은 사람이 확인해 이 시스템에 다시 입력한다).
 * 어느 갈래로 끝나든(새 덤프 없음·같은 내용·Cloud SQL 바쁨·실패) 확인하지 않은 경고를 다시 알릴 때인지 마지막에 본다.
 * 돌려주는 값: 지금 있는 자료까지 비교를 마쳤는가(다른 작업 때문에 미뤘으면 false)
 */
async function watchAfterCutover(project: string, bucket: string, instance: string, database: string, cut: Cutover): Promise<boolean> {
  if (cut.closed_at) {
    log("전환 뒤 한 달 정리를 마쳐 아무것도 하지 않습니다");
    return true;
  }
  if ((await readObject(bucket, CLOSE_MARK)) !== null) {
    const m = "전환 뒤 한 달 정리가 도중에 멈춰 예전 인트라넷 자료를 더 비교하지 않습니다. 시스템 담당이 bash deploy/stop-sync.sh 를 다시 실행해 끝내야 합니다";
    warn(m);
    await noteSyncCheck(m);
    return false;
  }
  try {
    return await compareOldInput({ project, instance, bucket, database }, cut);
  } finally {
    // 여기서 실패해도 위 비교의 오류를 덮지 않는다
    await (async () => {
      const again = remindOldInput(await getSyncState());
      if (!again) return;
      warn(again);
      await noteOldInputTold();
    })().catch((e) => logError("sync", "확인하지 않은 경고를 다시 알리지 못함", e));
  }
}
async function compareOldInput(at: Omit<DumpCtx, "dumps">, cut: Cutover): Promise<boolean> {
  const names = syncDbs(at.database);
  const { d, base, newest, st, held } = await seeOldDumps(at.bucket, cut, names.oldInput);
  const x: DumpCtx = { ...at, dumps: d };
  const done = async () => {
    const now = await getSyncState();
    const m = now?.old_input_ref ? `전환 뒤 예전 인트라넷 입력 있음 (${dumpWhen(now.old_input_ref)} 자료)` : `전환 뒤 예전 인트라넷 입력 없음 (${newest ? `${dumpWhen(newest)} 자료까지 봄` : "감시 중"})`;
    log(m);
    await noteSyncCheck(m);
    return true;
  };
  if (!newest) return done();
  const noSig = !!st?.old_input_ref && !st.old_input_sig;
  const stage = await dumpRefOf(names.stage);
  if (st?.old_watched_ref === newest) {
    // 이미 견준 덤프: 견준 두 자료가 온전히 남아 있거나, 다시 만들 파일이 버킷에 없으면(그 결과는 이미 적혀 있다) 지난 결과를 그대로 둔다
    const whole = held === newest && stage === base;
    const canMake = (held === newest || d.all.has(newest)) && (stage === base || d.all.has(base));
    if ((whole && !noSig) || !canMake) return done();
  } else if (held !== newest && !d.all.has(newest))
    throw new Error(`비교할 예전 인트라넷 자료(${dumpWhen(newest)})가 버킷에 없어 전환 뒤 예전 인트라넷 입력을 비교하지 못했습니다. 예전 인트라넷에 한 번 로그인하면 새 자료가 와서 다시 비교합니다. 계속되면 시스템 담당에게 알려 주세요.`);
  const later = () => {
    log("Cloud SQL에서 다른 작업이 진행 중이라 다음 회차에 봅니다");
    return false;
  };
  if ((await ensureDump(x, base, names.stage, "전환에 쓴 예전 인트라넷 자료")) === "busy") return later();
  // 지문이 없는 경고(sql/098 전에 적힌 것)는 그때 견준 덤프로 지문부터 채운다. 그래야 새 덤프가 같은 내용인지 가려 이미 확인한 것을 다시 열지 않는다
  const was = noSig ? st.old_watched_ref : null;
  for (const ref of new Set([...(was && (was === held || d.all.has(was)) ? [was] : []), newest])) {
    if ((await ensureDump(x, ref, names.oldInput, "예전 인트라넷이 보낸 새 자료")) === "busy") return later();
    const seen = await watchDiff(names.stage, names.oldInput);
    // 적은 뒤 알리기 전에 끊겨도 빠지지 않는다: 알린 때(old_input_told_at)가 비어 있어 다음 회차가 다시 알린다(remindOldInput)
    if (await noteOldInput(ref, seen)) {
      warn(`전환 뒤 예전 인트라넷에 입력이 있습니다(${dumpWhen(ref)} 자료): ${seen!.note}. 이 내용은 새 인트라넷에 들어오지 않았습니다`);
      await noteOldInputTold();
    }
  }
  return done();
}
/** 버킷이 예전 서버가 올린 덤프를 지우는 날수(deploy/bucket-folders.json) */
const SYNC_KEEP_DAYS = bucketFolders.folders.find((f) => f.prefix === "sync/")!.days!;
/**
 * 전환 뒤 버킷에 온 가장 새 덤프를 보고 화면이 볼 상태(pending_ref)에 적는다. 감시와 한 달 뒤 정리가 함께 쓴다.
 * 견주지 못한 채 버킷이 지운 새 덤프는 더 새 덤프가 올 때까지 「아직 견주지 않음」으로 남긴다(지워졌다고 입력이 없던 것이 되지 않게).
 * 감시가 버킷 보관 날수 넘게 멎었으면 그 사이 왔다가 지워진 덤프를 알 길이 없다. 새 덤프가 없으면 「지금까지의 자료를 아직 견주지 않음」으로 적는다
 * (지금 시각의 덤프 이름. 그런 파일은 없으므로 예전 인트라넷에서 더 새 자료가 와야 풀린다).
 * closing: 지우다 멈춘 정리를 이어서 할 때. 감시는 정리가 스스로 끈 것이고 올리는 통로도 막혀 있으므로 「멎음」으로 보지 않는다
 */
async function seeOldDumps(bucket: string, cut: Cutover, oldInput: string, closing = false) {
  const d = await listDumps(bucket);
  const base = cut.dump_ref || (await importedRef());
  if (!base) throw new Error("전환에 쓴 예전 인트라넷 자료를 알 수 없어 전환 뒤 감시를 하지 못했습니다");
  const st = await getSyncState();
  const held = await dumpRefOf(oldInput);
  const unseen = st?.pending_ref && st.pending_ref !== st.old_watched_ref ? st.pending_ref : "";
  // held: 온전히 받아 둔 것이 적힌 결과보다 새것이면(운영 DB 를 되살려 기록만 앞으로 돌아감) 그것까지 다시 견준다
  const known = [base, unseen, st?.old_watched_ref ?? "", held ?? ""].sort().pop()!;
  const quiet = st ? Date.now() - Date.parse(`${st.checked_at.replace(" ", "T")}+09:00`) : 0;
  const missed = !closing && quiet >= SYNC_KEEP_DAYS * 86_400_000 && (d.latest ?? "") <= known ? dumpRefAt(new Date()) : "";
  if (missed) warn(`전환 뒤 감시가 ${Math.floor(quiet / 86_400_000)}일 동안 멎어 그 사이 예전 인트라넷에서 온 자료를 놓쳤을 수 있습니다. 예전 인트라넷에 한 번 로그인하면 새 자료가 와서 다시 비교합니다`);
  const top = [d.latest ?? "", known, missed].sort().pop()!;
  const newest = top > base ? top : null;
  await noteSyncState(base, newest);
  return { d, base, newest, st, held };
}

/**
 * 한 달 뒤 정리. deploy/stop-sync.sh 가 CLOSE_ROLLBACK=1 로 한 번 돌린다(업로드 통로를 먼저 막고).
 * 전환 직후 사진·전환에 쓴 자료·예전 쪽 새 자료 DB와 예전 비밀번호 지문(app_cutover_pass)을 지우고, 버킷의 예전 인트라넷 덤프(평문 비밀번호가 들어 있다)를 모두 지운다.
 * 먼저 그때까지 온 자료를 스스로 마지막으로 견준다. 전환한 지 30일이 안 됐거나, 비교를 마치지 못했거나(실패·아직 안 봄), 확인하지 않은 예전 쪽 입력 경고가 있으면 멈춘다(CLOSE_FORCE=1 이면 그래도 한다: 스크립트가 사람에게 한 번 더 묻고 준다).
 * 어디까지 했는지는 버킷의 두 파일로 남긴다. deploy/stop-sync.sh 는 기다리던 응답이 아니라 이것을 읽는다(응답은 정리를 마친 뒤에도 끊길 수 있다):
 *   CLOSE_MARK   첫 삭제 바로 앞에 쓰고 모두 마치면 지운다. 있으면 지우는 중이거나 지우다 멈춘 것
 *   CLOSE_RESULT 「<CLOSE_RUN> <done|refused|half> <까닭>」. done 은 closed_at 을 적은 뒤, CLOSE_MARK 를 지우기 전에 쓴다(둘 다 없으면 시작하지 않은 것이 확실하게).
 *                done 을 적은 뒤의 실패로는 고치지 않는다. refused 는 지운 것이 없을 때만 적는다: 이미 마친 정리(closed_at)를 다시 돌리다 실패하면 half
 */
async function closeAfterCutover(project: string, bucket: string, instance: string, database: string, cut: Cutover | null) {
  const at = { deleting: !!cut?.closed_at, done: false };
  const note = (how: "done" | "refused" | "half", why = "") => writeObject(bucket, CLOSE_RESULT, `${process.env.CLOSE_RUN || "-"} ${how} ${why.replace(/\s+/g, " ")}`.trim());
  try {
    await closeSteps(project, bucket, instance, database, cut, at, () => note("done"));
  } catch (e) {
    if (!at.done) await note(at.deleting ? "half" : "refused", errorSummary(e)).catch((x) => logError("sync", "정리 결과를 버킷에 적지 못함", x));
    throw e;
  }
}
/** 한 달 뒤 정리를 시작했다는 표시 파일 */
export const CLOSE_MARK = "state/close-started.txt";
/** 정리 회차의 결과. 정리가 지우는 폴더 밖이다(남은 것으로 세지 않게) */
export const CLOSE_RESULT = "closed/result.txt";
/** 한 달 뒤 정리가 지우는 버킷 폴더. 폴더 목록·보관 규칙 한 곳(deploy/bucket-folders.json)의 close 표시를 따른다 */
const CLOSE_PREFIXES = bucketFolders.folders.filter((f) => f.close).map((f) => f.prefix);
async function closeSteps(project: string, bucket: string, instance: string, database: string, cut: Cutover | null, at: { deleting: boolean; done: boolean }, finished: () => Promise<void>) {
  if (cut?.status !== "done") throw new Error("전환이 끝나지 않아 정리하지 않았습니다(정리는 전환 한 달 뒤에 합니다)");
  const force = process.env.CLOSE_FORCE === "1";
  const days = daysSinceCutover(cut) ?? 0;
  if (days < AFTER_CUTOVER_DAYS && !force && !cut.closed_at) throw new Error(`전환한 지 ${days}일입니다. ${AFTER_CUTOVER_DAYS}일이 지난 뒤 정리합니다`);
  const names = syncDbs(database);
  const resumed = (await readObject(bucket, CLOSE_MARK)) !== null;
  const listAll = async () => {
    const all: string[] = [];
    for (const p of CLOSE_PREFIXES) all.push(...(await listPrefix(bucket, p)));
    return all.filter((n) => n !== CLOSE_MARK);
  };
  let files: string[];
  // 끝까지 마친 정리(closed_at)를 다시 돌릴 때는 견줄 것이 없다
  if (!force && !cut.closed_at) {
    // 마지막 회차 뒤에 온 덤프까지 견준다. 앞선 정리가 도중에 멈췄으면 견줄 자료가 이미 지워졌을 수 있어 새 덤프가 있는지만 본다
    let compared = true;
    if (resumed) await seeOldDumps(bucket, cut, names.oldInput, true);
    else
      compared = await watchAfterCutover(project, bucket, instance, database, cut).catch((e) => {
        throw new Error(`전환 뒤 예전 인트라넷 비교가 실패한 채라 정리하지 않았습니다(${errorSummary(e).slice(0, 200)}). 비교를 마친 뒤 다시 정리합니다`);
      });
    const [st, health] = [await getSyncState(), await syncHealth()];
    // 화면이 보이는 것과 같은 판단(cutover.oldInputWatch)
    const w = oldInputWatch(st, health);
    if (w.compare === "failed") throw new Error(`전환 뒤 예전 인트라넷 비교가 실패한 채라 정리하지 않았습니다(${health.failed!.detail.slice(0, 200)}). 자동 가져오기가 비교를 마친 뒤 다시 정리합니다`);
    if (!compared || w.compare === "pending")
      throw new Error(`전환 뒤 예전 인트라넷 자료${st?.pending_ref ? `(${dumpWhen(st.pending_ref)})` : ""}를 아직 비교하지 않아 정리하지 않았습니다. ${resumed ? "앞선 정리가 도중에 멈춰 이제는 비교할 수 없습니다. 내용을 확인할 수 없어도 되면 확인 글자를 적어 정리합니다" : "비교를 마친 뒤 다시 정리합니다"}`);
    if (w.open) throw new Error(`전환 뒤 예전 인트라넷 입력 경고를 아직 확인하지 않았습니다(${dumpWhen(st!.old_input_ref!)} 자료: ${st!.old_input_note ?? ""}). 시스템 설정 > 자료 가져오기·전환 화면에서 「확인함」을 누른 뒤 정리합니다`);
    // 지울 목록은 비교를 마친 이때 정한다. 견준 것보다 새 파일(지문이 아직 안 온 덤프 포함)이 있으면 올라오는 중이다
    files = await listAll();
    const seen = [cut.dump_ref ?? st!.imported_ref ?? "", st!.old_watched_ref ?? ""].sort().pop()!;
    const late = files.filter((n) => /^sync\/\d{8}T\d{6}Z\./.test(n) && `${n.split(".")[0]}.fp.txt` > seen);
    if (late.length) throw new Error(`비교를 마친 뒤 예전 인트라넷 자료가 더 올라오는 중이라 정리하지 않았습니다(${late.join(", ")}). 다 올라온 뒤 다시 정리합니다`);
  } else files = await listAll();
  await writeObject(bucket, CLOSE_MARK, `${kst(new Date())} 정리 시작`);
  at.deleting = true;
  try {
    for (const n of copyDbs(database)) await pool().query(`DROP DATABASE IF EXISTS \`${n}\``);
    await clearPasswordNotes();
    await clearPartnerKeep(); // 완료 뒤 지우지 못하고 남았으면(finishCutoverDone)
    for (const n of files) await deleteObject(bucket, n);
    const left = await listAll();
    if (left.length) throw new Error(`지우는 사이 버킷에 새 파일이 올라왔습니다(${left.slice(0, 5).join(", ")}). 업로드 통로가 막혔는지 확인하세요`);
    const msg = `전환 뒤 ${days}일 정리: 전환 직후 사진과 예전 인트라넷 자료 사본(DB ${names.snapshot} 등)·예전 비밀번호 지문을 지우고, 버킷의 예전 인트라넷 덤프 등 ${files.length}개 파일(${CLOSE_PREFIXES.join("·")})을 지웠습니다${force ? " (30일 전 또는 경고가 남은 채 사람이 확인하고 정리)" : ""}`;
    await tx(async (c) => {
      await noteCutoverClosed(c);
      await c.query(
        "INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, target_num, pro_num, title, detail) VALUES (?, ?, '시스템', 'setting', '수정', NULL, NULL, ?, ?)",
        [kst(new Date()), SYSTEM_ACTOR, "전환 뒤 한 달 정리", JSON.stringify({ note: msg })],
      );
    });
    await finished();
    at.done = true;
    await deleteObject(bucket, CLOSE_MARK).catch(async (e) => {
      if ((await readObject(bucket, CLOSE_MARK)) !== null) throw e; // 지워졌는데 응답만 끊긴 것이면 끝난 것이다
    });
    log(msg);
  } catch (e) {
    throw new Error(`한 달 뒤 정리를 하다 멈췄습니다. 일부는 이미 지워졌고 나머지는 남아 있습니다. 원인을 고친 뒤 bash deploy/stop-sync.sh 를 다시 실행하면 남은 것을 마저 지웁니다. 원인: ${errorSummary(e)}`);
  }
}

/**
 * 회차가 실패한 까닭을 화면에 보일 기록(app_sync_log 「실패」)으로 남긴다. 사람이 돌린 한 달 뒤 정리는 적지 않는다:
 * 정리가 멈춘 것(30일 전, 확인 안 한 경고)은 비교 실패가 아닌데, 적으면 화면이 「비교 실패」라 하고 다시 돌린 정리도 그 때문에 막힌다.
 * 정리를 돌린 사람은 작업 기록에서 까닭을 본다(deploy/stop-sync.sh 안내)
 */
export async function noteRunFail(e: unknown) {
  if (process.env.CLOSE_ROLLBACK === "1" || e instanceof NotRun) return;
  // 도는 사이 되살리기가 시작됐으면 운영 DB 에 적지 않는다(다시 들어오는 표와 부딪히거나 지워진다). 작업 기록에는 남아 있다
  if (await restoreHeldNoDb().catch(() => false)) return;
  // 전환 상태를 읽기 전에 멈췄으면 지금 기다리는 예약이 이 회차가 맡을 것이었다
  if (booking === undefined) {
    const cut = await getCutover();
    booking = cut?.status === "requested" ? cut.requested_at : null;
  }
  await noteSyncFail(errorSummary(e), booking);
}

if (require.main === module) {
  runOnce()
    .then(() => pool().end())
    .catch(async (e) => {
      logError("sync", "실패", e);
      // 실패 기록마저 못 남기면 화면에는 지난 성공만 보이므로, 그 사실도 작업 기록(Cloud Logging)에 따로 남긴다
      await noteRunFail(e).catch((x) => logError("sync", "실패 기록을 남기지 못함", x));
      await pool().end().catch(() => {});
      process.exit(1);
    });
}
