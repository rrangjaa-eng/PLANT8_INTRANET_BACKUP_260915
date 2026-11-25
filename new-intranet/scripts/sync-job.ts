/**
 * 주기 동기화(Cloud Run 작업). 옛 EC2가 버킷 sync/에 올린 최신 덤프를 새 Cloud SQL로 가져온다.
 *   1) sync/ 에서 가장 최근 지문(.fp.txt)을 찾고, 이미 가져온 것이면 아무것도 안 한다
 *   2) Cloud SQL 가져오기(옛 표는 덮어쓰고 새 표 app_*는 그대로)
 *   3) 새 표 확인 + 새 직원·바뀐 비밀번호만 해시 갱신
 *   4) 옮긴 DB 지문을 원본 지문과 대조. 다르면 실패로 끝나서 작업 기록에 빨갛게 남는다
 *      (지문이 맞아야만 "가져옴"으로 기록한다. 실패하면 다음 회차가 같은 덤프를 다시 가져와 검증한다)
 *   5) 구버전(cafe24) 2025·2026 자료를 다시 넣는다. 가져오기가 옛 표를 통째로 바꾸기 때문 (scripts/cafe24.ts, 이미 있으면 건너뜀)
 * 안전장치:
 *   - 새 인트라넷에서 이미 결재·등록을 한 흔적이 마지막 동기화보다 뒤에 있으면 덮어쓰지 않고 멈춘다 (FORCE_OVERWRITE=1 로만 무시)
 *   - 이미 반영한 것보다 오래된 덤프로는 되돌리지 않는다
 *   - REQUIRE_NEW=1 (넘어가는 날 마지막 실행): 새 덤프가 없거나 Cloud SQL이 바빠 미뤄지면 성공이 아니라 실패로 끝난다
 * 넘어가는 날(새 인트라넷에 입력 시작) 전에 반드시 끈다: deploy/stop-sync.sh
 * 필요 환경 변수: PROJECT_ID BUCKET INSTANCE DB_NAME DB_USER DB_PASSWORD DB_SOCKET
 */
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import { pool } from "../src/lib/db";
import { applyAppTables, rehash } from "./dbSetup";
import { applyCafe24 } from "./cafe24";

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error(`환경 변수 ${k}가 없습니다`);
  return v;
};
const STORAGE = process.env.STORAGE_BASE || "https://storage.googleapis.com";
const SQLADMIN = process.env.SQLADMIN_BASE || "https://sqladmin.googleapis.com";
const METADATA = process.env.METADATA_BASE || "http://metadata.google.internal";
const log = (m: string) => console.log(`[sync] ${m}`);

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
export async function fingerprint(): Promise<string> {
  const file = path.join(__dirname, "..", "deploy", "fingerprint.sql");
  const sql = fs.readFileSync(file, "utf8").replace(/^--.*$/gm, "");
  const c = await mysql.createConnection({
    socketPath: process.env.DB_SOCKET || undefined,
    host: process.env.DB_SOCKET ? undefined : process.env.DB_HOST || "127.0.0.1",
    port: process.env.DB_SOCKET ? undefined : Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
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

/** 새 인트라넷에서 직접 입력한 흔적(결재 기록·등록 표)의 가장 늦은 시각(KST 문자열). 표가 없으면 빈 값 */
async function lastNativeWrite(): Promise<string> {
  let latest = "";
  for (const sql of ["SELECT MAX(created_at) t FROM app_approval_log", "SELECT MAX(created_at) t FROM app_submit_token"]) {
    try {
      const [r] = await pool().query(sql);
      const t = String((r as { t: string | null }[])[0]?.t ?? "");
      if (t && t !== "null" && t > latest) latest = t;
    } catch {
      /* 표가 아직 없으면 입력한 적이 없는 것 */
    }
  }
  return latest;
}
const kst = (d: Date) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 19).replace("T", " ");
/** 넘어가는 날 마지막 실행에서는 "할 일 없음"도 실패로 본다 */
function skip(msg: string) {
  if (process.env.REQUIRE_NEW === "1") throw new Error(`${msg} (REQUIRE_NEW=1: 최신 자료가 반영되지 않았습니다)`);
  log(msg);
}

async function main() {
  const project = env("PROJECT_ID");
  const bucket = env("BUCKET");
  const instance = env("INSTANCE");
  const database = env("DB_NAME");

  const names = await listSync(bucket);
  const fps = names.filter((n) => n.endsWith(".fp.txt")).sort();
  const latest = fps.filter((f) => names.includes(f.replace(/\.fp\.txt$/, ".sql.gz"))).pop();
  if (!latest) return skip("버킷에 아직 올라온 덤프가 없습니다");
  const last = norm((await readObject(bucket, "state/last-imported.txt")) || "");
  if (last === latest) {
    // 지난 회차가 가져오기까지만 하고 끊겼을 수 있어, 구버전 자료가 빠져 있으면 여기서 채운다
    await applyCafe24(log);
    return skip(`변경 없음 (마지막: ${latest})`);
  }
  // 파일 이름이 시각순이라, 이미 반영한 것보다 앞선 덤프로는 되돌리지 않는다
  if (last && latest < last) throw new Error(`버킷의 최신 덤프(${latest})가 이미 반영한 것(${last})보다 오래됐습니다. 과거로 되돌리지 않고 멈춥니다.`);

  // 새 인트라넷에서 이미 일을 시작했다면 옛 자료로 덮어쓰지 않는다
  const okAt = norm((await readObject(bucket, "state/last-ok.txt")) || "").split("\n")[1] ?? "";
  const native = await lastNativeWrite();
  if (native && process.env.FORCE_OVERWRITE !== "1" && (!okAt || native > kst(new Date(okAt)))) {
    throw new Error(
      `새 인트라넷에서 ${native}에 결재·등록한 기록이 있습니다. 지금 가져오면 새 인트라넷에서 입력한 내용이 옛 자료로 덮여 사라집니다. ` +
        "시험 입력이라 지워도 되면 FORCE_OVERWRITE=1 을 주고 다시 실행하세요.",
    );
  }

  const dump = latest.replace(/\.fp\.txt$/, ".sql.gz");
  log(`가져오기: gs://${bucket}/${dump}`);
  const t0 = Date.now();
  if ((await importDump(project, instance, `gs://${bucket}/${dump}`, database)) === "busy") {
    return skip("Cloud SQL에서 다른 작업이 진행 중이라 다음 회차로 미룹니다");
  }
  log(`가져오기 끝 (${Math.round((Date.now() - t0) / 1000)}초)`);

  await applyAppTables(log);
  const r = await rehash("changed");
  log(`비밀번호 해시 갱신: ${r.made}명`);

  const source = norm((await readObject(bucket, latest)) || "");
  const target = norm(await fingerprint());
  if (source !== target) {
    const msg = `지문 불일치 ${latest}\n[원본]\n${source}\n[새 DB]\n${target}`;
    await writeObject(bucket, "state/last-error.txt", msg);
    throw new Error(msg);
  }
  // 해시 갱신·지문 대조가 모두 끝난 뒤에만 "가져옴"으로 적는다 (중간에 실패하면 다음 회차가 다시 한다)
  await writeObject(bucket, "state/last-imported.txt", latest);
  await writeObject(bucket, "state/last-ok.txt", `${latest}\n${new Date().toISOString()}`);
  // 덤프 이름의 시각(UTC, 20261125T094029Z)을 한국 시간으로 바꿔 알린다
  const at = latest.replace(/^sync\/|\.fp\.txt$/g, "");
  const u = at.match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/);
  const when = u ? kst(new Date(Date.UTC(+u[1], +u[2] - 1, +u[3], +u[4], +u[5], +u[6]))).slice(0, 16).replace(/-/g, ".") + " (한국 시간)" : at;
  log(`지문 일치. 새 DB가 ${when} 시점 옛 DB와 같습니다 [${at}]`);
  // 지문 대조가 끝난 뒤에 넣는다(구버전 자료는 옛 DB에 없어서 먼저 넣으면 지문이 달라진다)
  await applyCafe24(log);
}

if (require.main === module) {
  main()
    .then(() => pool().end())
    .catch(async (e) => {
      console.error(`[sync] 실패: ${e instanceof Error ? e.message : e}`);
      await pool().end().catch(() => {});
      process.exit(1);
    });
}
