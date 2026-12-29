/** 배포 스크립트 시험(ops-*.test.ts)이 함께 쓰는 가짜 gcloud·curl 과 스크립트 실행기 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { vi } from "vitest";

// 이 도우미를 쓰는 시험은 배포 스크립트(bash)를 시험 하나에서 여러 번 띄운다. 일반 시험의 한도(20초)로는 컴퓨터가 바쁠 때 내용과 상관없이 떨어지므로 여기 한 곳에서 늘린다
vi.setConfig({ testTimeout: 90_000 });

export const root = process.cwd();
export const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
export const workflow = read("../.github/workflows/deploy-intranet.yml");
export const common = path.resolve("deploy/common.sh");

export const PROJECT = /^PROJECT_ID=(.+)$/m.exec(read("deploy/config.env"))![1].trim();
export const DB = /^DB=(.+)$/m.exec(read("deploy/config.env"))![1].trim();
/** 비밀 바꾸기 기록(common.sh ROTATE_JOB) */
export const ROTATE = `${/^SERVICE=(.+)$/m.exec(read("deploy/config.env"))![1].trim()}-rotate`;
export const HOLD = `${DB}_restoring`;
/** 운영 잠금(common.sh lock_take): 이름이 같은 Cloud Run 작업. 이미 있으면 만들기가 실패한다 */
export const LOCK = `${/^SERVICE=(.+)$/m.exec(read("deploy/config.env"))![1].trim()}-lock`;
export const UPLOAD = /^UPLOAD_SVC=(.+)$/m.exec(read("deploy/config.env"))![1].trim();
/** 첨부 파일 버킷(common.sh check_file_bucket·file_bucket_protect)이 바르게 준비된 모습 */
const cfg = (k: string) => new RegExp(`^${k}=(\\S+)$`, "m").exec(read("deploy/config.env"))![1];
export const sa = (k: string) => `serviceAccount:${cfg(k)}@${PROJECT}.iam.gserviceaccount.com`;
export const BUCKET = `${PROJECT}-${cfg("FILE_BUCKET_SUFFIX")}`;
export const BUCKET_DAYS = Number(cfg("FILE_DELETE_DAYS"));
export const BUCKET_SOFT = Number(cfg("FILE_SOFT_DELETE_DAYS"));
export const BUCKET_GRANTS = [{ role: "roles/storage.objectUser", members: [sa("WEB_SA_NAME")] }, { role: "roles/storage.legacyBucketReader", members: [sa("DEPLOY_SA_NAME")] }];
export const BUCKET_OK = {
  projectNumber: cfg("PROJECT_NUMBER"),
  iamConfiguration: { publicAccessPrevention: "enforced", uniformBucketLevelAccess: { enabled: true } },
  lifecycle: { rule: [{ action: { type: "Delete" }, condition: { age: BUCKET_DAYS } }] },
  softDeletePolicy: { retentionDurationSeconds: String(BUCKET_SOFT * 86400) },
  labels: { "web-access": "checked" },
};
/** 가짜 gcloud(bash)에 넣는, 이미 준비된 첨부 파일 버킷. 설정은 fakeCurl 이 답한다 */
export const fakeBucket = `case "$*" in "storage buckets list "*) echo ${BUCKET}; exit 0 ;; "storage buckets get-iam-policy "*) echo '${JSON.stringify({ bindings: BUCKET_GRANTS })}'; exit 0 ;; esac
`;
/** 가짜 gcloud(bash)에 넣는 잠금 흉내: 폴더의 lock 파일이 잠금이고 내용이 이름표다. 둘이 동시에 만들어도 하나만 된다(set -C) */
export const fakeLock = (dir: string) => `case "$*" in
  "run jobs create ${LOCK} "*) v="$*"; v="\${v#*p8-lock=}"; ( set -C; echo "\${v%% *}" > "${dir}/lock" ) 2>/dev/null || { echo "Job [${LOCK}] already exists." >&2; exit 1; }; exit 0 ;;
  "run jobs describe ${LOCK} "*) [ -e "${dir}/lock" ] || { echo NOT_FOUND >&2; exit 1; }; echo "{\\"metadata\\":{\\"creationTimestamp\\":\\"2026-12-28T10:00:00Z\\",\\"labels\\":{\\"p8-lock\\":\\"$(cat "${dir}/lock")\\"}}}"; exit 0 ;;
  "auth print-access-token"*) echo tok; exit 0 ;;
esac
`;
/**
 * 잠금 지우기(Cloud Run 주소를 바로 부름)를 흉내 내는 curl: 상태 표시(etag)가 지금 것과 같을 때만 지운다. 읽는 법과 지우는 법은 lock(자바스크립트 식)·drop(문장)
 * swap 을 주면 읽은 직후 다른 작업이 새로 얻은 것처럼 그 이름표로 바꾼다. put 은 이름표를 id 로 바꾸는 문장(PATCH).
 * 폴더에 conflict 파일이 있으면 그 줄 수만큼 바꾸기를 409 로 거절한다(주인은 그대로인데 Cloud Run 이 상태만 고친 때)
 */
export const fakeCurl = (dir: string, lock: string, drop: string, swap = "", put = "") => fs.writeFileSync(path.join(dir, "curl"), `#!/usr/bin/env node
const fs = require("fs"); const a = process.argv.slice(2); const url = a.find((x) => x.startsWith("https://run.googleapis.com/v2/"));
if (a.some((x) => x.startsWith(${JSON.stringify(`https://storage.googleapis.com/storage/v1/b/${BUCKET}?`)}))) { console.log(${JSON.stringify(JSON.stringify(BUCKET_OK))}); process.exit(0); }
if (!url) process.exit(0);
if (!/Authorization: Bearer tok/.test(fs.readFileSync(0, "utf8")) || a.join(" ").includes("tok")) { console.log("{}\\n401"); process.exit(0); }
const now = ${lock}; const say = (o, c) => process.stdout.write(JSON.stringify(o) + "\\n" + c);
if (!now) say({}, 404);
else if (!a.includes("DELETE") && !a.includes("PATCH")) { say({ template: {}, etag: '"' + now + '"', labels: { "p8-lock": now } }, 200); ${swap} }
else if (fs.existsSync(${JSON.stringify(path.join(dir, "conflict"))})) { const f = ${JSON.stringify(path.join(dir, "conflict"))}; const n = Number(fs.readFileSync(f, "utf8")) - 1; if (n > 0) fs.writeFileSync(f, String(n)); else fs.rmSync(f); say({}, 409); }
else if (a.includes("PATCH")) { const b = JSON.parse(a[a.indexOf("--data") + 1]); if (b.etag !== '"' + now + '"' || !b.template) say({}, 409); else { const id = b.labels["p8-lock"]; fs.appendFileSync(${JSON.stringify(path.join(dir, "log"))}, "PATCH " + now + " " + id + "\\n"); ${put}; say({}, 200); } }
else if (new URL(url).searchParams.get("etag") !== '"' + now + '"') say({}, 409);
else { ${drop}; say({}, 200); }
`, { mode: 0o755 });
export const lockFile = (dir: string) => JSON.stringify(path.join(dir, "lock"));
export const fakeLockCurl = (dir: string, swapTo = "") => fakeCurl(dir, `fs.existsSync(${lockFile(dir)}) ? fs.readFileSync(${lockFile(dir)}, "utf8").trim() : ""`, `fs.rmSync(${lockFile(dir)})`, swapTo && `fs.writeFileSync(${lockFile(dir)}, ${JSON.stringify(swapTo)});`, `fs.writeFileSync(${lockFile(dir)}, id)`);
/** 끝난 가져오기 회차 하나가 든 목록. 도는 회차가 없다는 답은 빈 목록이 아니라 이것이다(실제로는 끝난 회차가 늘 있다) */
export const DONE_RUNS = JSON.stringify([{ metadata: { name: "exec-1" }, status: { completionTime: "2026-12-28T01:02:03Z" } }]);
/** state: 되살리기 기록(버킷 state/restore.txt)의 앞선 내용, sqlBusy: 도는 Cloud SQL 작업이 있음, sched: 자동 가져오기의 처음 상태(멈추기·켜기 명령대로 바뀐다), saves: 진행 중 저장 건수를 물을 때마다의 답, steal: 그 글자가 든 명령 때 다른 창이 잠금을 이어받음, who: 「사라진 입력」 목록 파일(null 이면 못 받음), resumeLies: 자동 가져오기가 켜졌는데도 켜기 명령은 실패로 답함 */
export type RestoreStart = { hold?: boolean; noLive?: boolean; lock?: string; state?: string; sqlBusy?: boolean; sched?: string; saves?: string[]; steal?: string; who?: string | null; resumeLies?: boolean; /** 비우기 전 운영 DB 의 한 달 뒤 정리를 마친 때(null 이면 받아 둔 파일이 없음) */ closed?: string | null; /** 되살린 자료가 전환이 끝나기 전의 것(정리 결과를 적는 SQL 이 아무것도 하지 않음) */ notDone?: boolean | "broken"; /** 되살린 자료의 전환이 끝난 때(정리를 마친 전환과 다른 전환이면 다른 값) */ fin?: string; /** 앞선 실행이 쓴 버킷(after().objs)을 이어 씀 */ objs?: string; /** 버킷에서 없어진 받아 둔 파일(이름 끝) */ gone?: string; /** 끝까지 오지 않은 받아 둔 파일(이름 끝) */ cut?: string; /** 그 글자가 든 명령 때 자동 가져오기 작업이 지워짐 */ jobGone?: string };
/** 가짜 운영의 전환이 끝난 때 */
export const CUT_AT = "2027-01-01 09:00:00";
const WHO = '"사람","홍길동","3","2026-12-19"\n"사람","김","1","2026-12-20"\n"계정","이, 신입","수정","2026-12-21"\n"끝","","",""\n';
/** 앞선 되살리기가 남긴 기록 한 벌 */
export const restoreState = (stage: string, o: Record<string, string> = {}) =>
  Object.entries({ stage, sched: "ENABLED", stopped: "1", run: "restore-1-1", files: "gs://b/restore/first", backup: "777", what: '"2026-12-20 15:00"', ...o }).map(([k, v]) => `${k}=${v}\n`).join("");
/**
 * 가짜 gcloud(부른 인자를 log 에 적는다)로 되살리기 스크립트를 돌린다. Cloud SQL DB 는 dbs 폴더의 파일로 흉내 낸다:
 * databases create/delete/list 가 그 파일을 만들고·지우고·늘어놓는다. failOn 글자가 든 명령은 실패한다
 */
export function runRestore(args: string[], answer = "", failOn = "", start: RestoreStart = {}) {
  const f = restoreFakes(failOn, start);
  const r = spawnSync("bash", [path.join(root, "deploy/restore-db.sh"), PROJECT, ...args], { env: f.env, input: answer, encoding: "utf8" });
  return { ...r, ...f.after() };
}
/** 위 가짜 한 벌. 두 창이 같은 운영을 보는 시험은 이것 하나를 함께 쓴다 */
export function restoreFakes(failOn = "", start: RestoreStart = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "restore-"));
  const log = path.join(dir, "log");
  const objs = start.objs ?? path.join(dir, "objs");
  fs.mkdirSync(objs, { recursive: true });
  const dbs = path.join(dir, "dbs");
  fs.mkdirSync(dbs);
  if (!start.noLive) fs.writeFileSync(path.join(dbs, DB), "");
  if (start.hold) fs.writeFileSync(path.join(dbs, HOLD), "");
  if (start.lock) fs.writeFileSync(path.join(dir, "lock"), start.lock);
  const state = path.join(dir, "state"), saves = path.join(dir, "saves"), sched = path.join(dir, "sched");
  // 앞선 기록이 있으면 되살리기가 멈춰 둔 채다
  if (start.sched !== "none") fs.writeFileSync(sched, `${start.sched ?? (start.state ? "PAUSED" : "ENABLED")}\n`);
  if (start.state) fs.writeFileSync(state, start.state);
  if (start.who !== null) fs.writeFileSync(path.join(dir, "who"), start.who ?? WHO);
  fs.writeFileSync(saves, (start.saves ?? ["0"]).map((x) => `${x}\n`).join(""));
  const gone = start.jobGone ? `case "$*" in *"${start.jobGone}"*) rm -f "${sched}";; esac\n` : "";
  const noJob = `[ -e "${sched}" ] || { echo "ERROR: NOT_FOUND: Job not found" >&2; exit 1; }`;
  const steal = start.steal ? `case "$*" in *"${start.steal}"*) echo restore-9-9 > "${dir}/lock";; esac\n` : "";
  const fail = failOn ? `case "$*" in *"${failOn}"*) echo 실패 >&2; exit 1;; esac\n` : "";
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${log}"
[ "$1 $2 $3" != "storage cp -" ] || { cat > "${dir}/in"; [[ "$4" != *-closed.sql ]] || { cat "${dir}/in" >> "${log}"; cp "${dir}/in" "${dir}/closedsql"; }; }
${steal}${gone}${fail}${fakeLock(dir)}case "$*" in "scheduler jobs "*) ${noJob};; esac
# 진짜처럼: 같은 이름의 파일이 있으면 내보내기는 실패한다(gcloud sql export csv --help 「If the file already exists, the operation fails」)
case "$1 $2 $3" in "sql export csv"|"sql export sql") o="${objs}/$(basename "$5")"; [ ! -e "$o" ] || { echo "ERROR: file already exists: $5" >&2; exit 1; }; touch "$o"; echo op-1; exit 0;; esac
case "$*" in
  ${start.gone ? `"storage objects describe "*${start.gone}|"storage cat "*${start.gone}) echo "ERROR: $4 not found: 404." >&2; exit 1;;` : ""}
  ${start.cut ? `"storage cat "*${start.cut}) echo '"1","2026'; exit 0;;` : ""}
  "storage objects describe "*/state/restore.txt) [ -e "${state}" ] && exit 0; echo "ERROR: $4 not found: 404." >&2; exit 1;;
  "storage cat "*-lost.csv) printf '%s\n' '"9000000000000000000","2000-01-01 00:00:00","system",\N,"login","표시",\N,\N,"",\N'; exit 0;;
  "storage cat "*-mail.csv) printf '%s\n' '"_none","","2000-01-01 00:00:00",\N'; exit 0;;
esac
case "$*" in
  "storage cp - "*/state/restore.txt) cp "${dir}/in" "${state}"; cat "${dir}/in" >> "${dir}/states"; exit 0;;
  "storage cat "*/state/restore.txt) [ -e "${state}" ] && { cat "${state}"; exit 0; }; echo "ERROR: The following URLs matched no objects or files" >&2; exit 1;;
  "storage rm "*/state/restore.txt) rm -f "${state}"; exit 0;;
  "storage cat "*-saves-*) head -1 "${saves}"; sed -i 1d "${saves}"; exit 0;;
  "storage cp - "*/closings/list.txt) cp "${dir}/in" "${objs}/closings"; exit 0;;
  "storage objects describe "*/closings/list.txt) [ -e "${objs}/closings" ] && exit 0; echo "ERROR: $4 not found: 404." >&2; exit 1;;
  "storage cat "*/closings/list.txt) cat "${objs}/closings"; exit 0;;
  "storage cat "*-closed-now.csv) at="$(sed -n "s/.*closed_at = '\\([^']*\\)' WHERE .*finished_at = '${start.fin ?? CUT_AT}'.*/\\1/p" "${dir}/closedsql" 2>/dev/null)"; printf '%s\n' ${start.notDone ? `'"${start.notDone === true ? "canceled" : start.notDone}||"'` : `"\\"done|${start.fin ?? CUT_AT}|$at\\""`} '"끝"'; exit 0;;
  "storage objects describe "*-closed.csv) ${start.closed === null ? `echo "ERROR: $4 not found: 404." >&2; exit 1` : "exit 0"};;
  "storage cat "*-closed.csv) ${start.closed === null ? `echo "ERROR: The following URLs matched no objects or files" >&2; exit 1` : `printf '%s\\n' ${start.closed ? `'"done|${CUT_AT}|${start.closed}"' ` : ""}'"끝"'; exit 0`};;
  "storage cat "*-lost-who.csv) ${start.who === null ? "exit 1" : `cat "${dir}/who"; exit 0`};;
  "scheduler jobs resume"*) echo ENABLED > "${sched}"; ${start.resumeLies ? "echo FAILED_PRECONDITION >&2; exit 1" : "exit 0"};;
  "scheduler jobs pause"*) echo PAUSED > "${sched}"; exit 0;;
  "sql operations list"*) ${start.sqlBusy ? "echo op-9" : ":"}; exit 0;;
  "sql backups list"*) echo 777; exit 0;;
  "sql backups describe"*) printf 'SUCCESSFUL\\t2026-11-30T18:05:00.123Z\\n'; exit 0;;
esac
case "$1 $2 $3" in
  "sql databases create") touch "${dbs}/$4"; echo op-1; exit 0;;
  "sql databases delete") [ -e "${dbs}/$4" ] && { rm -f "${dbs}/$4"; exit 0; }; echo "HTTPError 404: Not Found" >&2; exit 1;;
  "sql databases list") ls "${dbs}"; exit 0;;
esac
case "$*" in
  *"executions list"*) echo '${DONE_RUNS}'; exit 0;;
  *"scheduler jobs describe"*"value(state)"*) cat "${sched}"; exit 0;;
  "run jobs describe ${ROTATE} "*) echo NOT_FOUND >&2; exit 1;;
  "run services describe"*) echo '{"status":{"traffic":[{"revisionName":"r-1","percent":100}]}}'; exit 0;;
  "run revisions describe"*) echo '${JSON.stringify({ spec: { containers: [{ image: "img-serving", env: [ref("DB_PASSWORD", "5")] }] } })}'; exit 0;;
esac
echo op-1
`, { mode: 0o755 });
  fakeLockCurl(dir);
  const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, READ_WAIT_SEC: "0", SAVE_WAIT_SEC: "0", SAVE_BLIND_SEC: "0" };
  const opt = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
  const after = () => ({ objs, state: opt(state), stages: [...opt(path.join(dir, "states")).matchAll(/^stage=(.*)$/gm)].map((m) => m[1]), calls: fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "", holdLeft: fs.existsSync(path.join(dbs, HOLD)), lock: fs.existsSync(path.join(dir, "lock")) ? fs.readFileSync(path.join(dir, "lock"), "utf8").trim() : "" });
  return { dir, env, after };
}

// 비밀 판 고정: 배포가 「:latest」로 두면 서버마다 켜질 때 다른 판을 읽을 수 있다(로그인 서명 키면 무작위 로그아웃)
export function secretVer(svcEnv: unknown[] | null, latest: string | null, env = "SESSION_SECRET") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "secver-"));
  // 가장 새 설정(template)은 접속을 못 넘긴 99판, 접속을 받는 버전(r-1)이 svcEnv
  const stale = [ref("SESSION_SECRET", "99"), ref("DB_PASSWORD", "99")];
  const svc = svcEnv ? JSON.stringify({ spec: { template: { spec: { containers: [{ env: stale }] } } }, status: { traffic: [{ revisionName: "r-9", tag: "candidate" }, { revisionName: "r-1", percent: 100 }] } }) : "";
  fs.writeFileSync(path.join(dir, "svc"), svc);
  fs.writeFileSync(path.join(dir, "rev"), JSON.stringify({ spec: { containers: [{ env: svcEnv ?? [] }] } }));
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
case "$*" in
  "run services describe"*) [ -s "${dir}/svc" ] && cat "${dir}/svc" || { echo "NOT_FOUND" >&2; exit 1; } ;;
  "run revisions describe r-1 "*) cat "${dir}/rev" ;;
  "secrets versions describe latest"*) ${latest ? `echo "projects/1/secrets/s/versions/${latest}"` : `echo "PERMISSION_DENIED" >&2; exit 1`} ;;
  "run jobs describe ${ROTATE} "*) echo NOT_FOUND >&2; exit 1 ;;
  *) exit 9 ;;
esac
`, { mode: 0o755 });
  return spawnSync("bash", ["-c", `. "${common}"; secret_ver ${env} intranet-session-secret`], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "" }, encoding: "utf8" });
}
export const ref = (name: string, key: string) => ({ name, valueFrom: { secretKeyRef: { name: "s", key } } });

/**
 * 가짜 gcloud 로 rotate-secret.sh 를 실제로 돌린다. 운영 웹(버전·접속·비밀 판)과 비밀·DB 상태를 파일(state)에 두고 명령마다 바꾼다.
 * marks: 비밀 바꾸기 기록의 꼬리표(p8-session·p8-db), oldMark: 예전 스크립트의 꼬리표(db-rotate), blind: 끝났다고 적은 답이 끊기고 그 뒤 기록도 읽히지 않음, failAfter: 그 글자가 든 명령은 일을 마친 뒤 답만 실패,
 * noLog: 서버가 「모두 지금 열쇠로 풀림」을 남기지 않음, pinned: 접속이 이전 버전에 묶여 있음, failOn: 그 글자가 든 명령은 실패
 */
export type Web = { env: Record<string, string>; secrets: Record<string, number>; marks?: Record<string, string>; oldMark?: string; pinned?: boolean; tag?: boolean; job?: string; db?: string[]; dbs?: string[]; lock?: string };
export function rotate(what: string, web: Web, opt: { noLog?: boolean; failAfter?: string; onRuns?: Record<string, string>; failOn?: string; input?: string; jobBack?: string; blind?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rotate-"));
  const st = path.join(dir, "state.json");
  fs.writeFileSync(st, JSON.stringify({ rev: 1, dbs: web.dbs ?? [], lock: web.lock ?? "", env: web.env, secrets: web.secrets, marks: web.marks ?? null, oldMark: web.oldMark ?? "", blind: false, pinned: !!web.pinned, tag: !!web.tag, job: web.job ?? web.env.DB_PASSWORD, db: web.db ?? ["pw" + (web.env.DB_PASSWORD === "latest" ? Object.values(web.secrets)[1] : web.env.DB_PASSWORD)] }));
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env node
const fs = require("fs"); const a = process.argv.slice(2); const cmd = a.join(" ");
fs.appendFileSync(${JSON.stringify(path.join(dir, "log"))}, cmd + "\\n");
const s = JSON.parse(fs.readFileSync(${JSON.stringify(st)})); const save = () => fs.writeFileSync(${JSON.stringify(st)}, JSON.stringify(s));
const flag = (n) => { const x = a.find((v) => v.startsWith("--" + n + "=")); return x && x.slice(n.length + 3); };
const bad = ${JSON.stringify(opt.failOn ?? "")}; if (bad && cmd.includes(bad)) { console.error("실패"); process.exit(1); }
if (cmd.startsWith("run jobs create ${LOCK} ")) { if (s.lock) { console.error("Job already exists."); process.exit(1); } s.lock = flag("labels").split("=")[1]; save(); }
else if (cmd.startsWith("run jobs describe ${LOCK} ")) { if (!s.lock) { console.error("NOT_FOUND"); process.exit(1); } console.log(JSON.stringify({ metadata: { creationTimestamp: "2026-12-28T10:00:00Z", labels: { "p8-lock": s.lock } } })); }
else if (cmd.startsWith("run jobs describe ${ROTATE} ")) { if (s.blind) { console.error("UNAVAILABLE"); process.exit(1); } if (!s.marks) { console.error("NOT_FOUND"); process.exit(1); } console.log(JSON.stringify({ metadata: { labels: s.marks } })); }
else if (cmd.startsWith("run jobs create ${ROTATE} ") || cmd.startsWith("run jobs update ${ROTATE} ")) {
  s.marks = s.marks || {}; const put = flag("labels") || flag("update-labels"); if (put) s.marks[put.split("=")[0]] = put.split("=")[1]; if (flag("remove-labels")) { delete s.marks[flag("remove-labels")]; if (${!!opt.blind}) { s.blind = true; process.exitCode = 1; } } save(); }
else if (cmd.startsWith("secrets describe ")) console.log(JSON.stringify(s.oldMark ? { labels: { "db-rotate": s.oldMark } } : {}));
else if (cmd.startsWith("secrets update ")) { if (flag("remove-labels") === "db-rotate") s.oldMark = ""; save(); }
else if (cmd.startsWith("auth print-access-token")) console.log("tok");
else if (cmd.startsWith("run services describe")) {
  const envs = Object.entries(s.env).map(([name, key]) => ({ name, valueFrom: { secretKeyRef: { name: "x", key } } }));
  const rev = "r-" + s.rev;
  console.log(JSON.stringify({ spec: { template: { spec: { containers: [{ env: envs }] } } }, status: { url: "http://web", latestCreatedRevisionName: rev, latestReadyRevisionName: rev, traffic: [s.pinned ? { revisionName: "r-0", percent: 100 } : { revisionName: rev, latestRevision: true, percent: 100 }, ...(s.tag ? [{ revisionName: "r-0", tag: "candidate" }] : [])] } }));
} else if (cmd.startsWith("run services update-traffic")) { s.tag = false; save();
} else if (cmd.startsWith("run services update ")) {
  const was = JSON.stringify(s.env);
  for (const p of (flag("update-secrets") || "").split(",").filter(Boolean)) { const [k, v] = p.split("="); s.env[k] = v.split(":")[1]; }
  if (flag("remove-secrets")) delete s.env[flag("remove-secrets")];
  // 진짜처럼: 바뀐 것이 없으면 새 버전을 만들지 않는다
  if (flag("update-env-vars") || flag("remove-env-vars") || JSON.stringify(s.env) !== was) s.rev++;
  save();
} else if (cmd.startsWith("secrets versions describe latest")) console.log("projects/1/secrets/x/versions/" + s.secrets[flag("secret")]);
else if (cmd.startsWith("secrets versions add")) { fs.readFileSync(0); s.secrets[a[3]]++; save(); console.log("projects/1/secrets/x/versions/" + s.secrets[a[3]]); }
else if (cmd.startsWith("secrets versions access")) console.log("pw" + a[3]);
else if (cmd.startsWith("sql databases list")) console.log(["mysql", ...s.dbs].join("\\n"));
else if (cmd.startsWith("sql databases create")) { s.dbs.push(a[3]); save(); }
else if (cmd.startsWith("sql databases delete")) { s.dbs = s.dbs.filter((d) => d !== a[3]); save(); }
else if (cmd.startsWith("run jobs executions list")) { const back = ${JSON.stringify(opt.jobBack ?? "")}; if (back) { s.job = back; save(); } const env = ${JSON.stringify(opt.onRuns ?? null)}; if (env) { Object.assign(s.env, env); s.rev++; save(); } console.log(${JSON.stringify(DONE_RUNS)}); }
else if (cmd.startsWith("run jobs describe")) console.log(JSON.stringify({ spec: { template: { spec: { template: { spec: { containers: [{ env: [{ name: "DB_PASSWORD", valueFrom: { secretKeyRef: { name: "x", key: s.job } } }] }] } } } } } }));
else if (cmd.startsWith("run jobs update")) { s.job = flag("update-secrets").split(":")[1]; save(); }
// MySQL 8.0 과 같게: RETAIN 은 지금 것을 둘째로 두고 새것을 첫째로, DISCARD 는 둘째를 버린다. 새로 만든 비밀번호는 그 판의 "pw번호"로 본다
else if (cmd.startsWith("sql users set-password")) {
  const p = flag("password"); const id = p && (p.startsWith("pw") ? p : "pw" + Math.max(...Object.values(s.secrets)));
  s.db = a.includes("--discard-dual-password") ? [s.db[0]] : [id, s.db[0]]; save();
}
else if (cmd.startsWith("logging read")) { if (!${!!opt.noLog}) console.log("ok"); }
const late = ${JSON.stringify(opt.failAfter ?? "")}; if (late && cmd.includes(late)) { console.error("답이 끊김"); process.exitCode = 1; }
`, { mode: 0o755 });
  fakeCurl(dir, `JSON.parse(fs.readFileSync(${JSON.stringify(st)}, "utf8")).lock`, `const s = JSON.parse(fs.readFileSync(${JSON.stringify(st)}, "utf8")); s.lock = ""; fs.writeFileSync(${JSON.stringify(st)}, JSON.stringify(s))`, "",
    `const s = JSON.parse(fs.readFileSync(${JSON.stringify(st)}, "utf8")); s.lock = id; fs.writeFileSync(${JSON.stringify(st)}, JSON.stringify(s))`);
  const r = spawnSync("bash", [path.join(root, "deploy/rotate-secret.sh"), PROJECT, what], {
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, ROTATE_STEP_SEC: "0", READ_WAIT_SEC: "0" }, input: opt.input ?? "yes\n", encoding: "utf8",
  });
  const now = JSON.parse(fs.readFileSync(st, "utf8")) as { env: Record<string, string>; secrets: Record<string, number>; marks: Record<string, string> | null; oldMark: string; tag: boolean; job: string; db: string[]; dbs: string[]; lock: string };
  return { ...r, now, calls: fs.readFileSync(path.join(dir, "log"), "utf8") };
}

/**
 * 배포 함수(common.sh)를 가짜 gcloud 로 돌림. lock: 이미 있는 잠금, stolen: 올리는 사이 누가 잠금을 풀고 다른 일이 얻음, conflict: 잠금 바꾸기를 거절할 번수,
 * marks: 비밀 바꾸기 기록, revs: 버전별 [로그인 키 판, DB 비밀번호 판, 함께 넣은 예전 로그인 키 판], hold: 되살리는 중 표시 DB("fail" 이면 확인 실패), job·upload: 그 작업·받는 곳이 지금 올라가 있는 커밋(false 면 없음), web: 웹 상태를 통째로 바꿈,
 * imgs: 웹·작업·받는 곳이 지금 정말 쓰는 이미지, webCommit: 웹 버전의 커밋, stuck: 받는 곳을 고쳐도 새 버전이 뜨지 못함, noSa: 조회하면 아직 없다고 나오는 계정(이름 일부), noBind: 권한 주기가 늘 실패
 */
export function deployFn(cmd: string, o: { lock?: string; stolen?: boolean; marks?: Record<string, string>; revs?: Record<string, [session: string, db: string, prev?: string]>; readFail?: boolean; job?: false | { app: string; web: string }; upload?: false | string; swapTo?: string; conflict?: number; hold?: boolean | "fail"; web?: unknown; imgs?: { web?: string; job?: string; upload?: string }; webCommit?: string; stuck?: boolean; noSa?: string; noBind?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deployfn-"));
  const img = { web: "웹이미지", job: "웹이미지", upload: "웹이미지", ...o.imgs }, wc = o.webCommit ?? "웹커밋";
  const rev = JSON.stringify({ spec: { containers: [{ image: "꼬리표", env: [ref("SESSION_SECRET", "3"), ref("DB_PASSWORD", "5"), { name: "APP_COMMIT", value: wc }] }] }, status: { imageDigest: img.web } });
  if (o.lock) fs.writeFileSync(path.join(dir, "lock"), o.lock);
  if (o.conflict) fs.writeFileSync(path.join(dir, "conflict"), String(o.conflict));
  const envs = (image: string, e: Record<string, string>) => [{ image, env: Object.entries(e).map(([name, value]) => ({ name, value })) }];
  const job = o.job === false ? "" : JSON.stringify({ spec: { template: { spec: { template: { spec: { containers: envs(img.job, { APP_COMMIT: o.job?.app ?? "웹커밋", WEB_COMMIT: o.job?.web ?? "웹커밋" }) } } } } } });
  const upload = o.upload === false ? "" : JSON.stringify({ spec: { template: { spec: { containers: envs(img.web, { APP_COMMIT: wc }) } } }, status: { latestCreatedRevisionName: "u-2", traffic: [{ revisionName: "u-1", percent: 100 }] } });
  // 설정(template)은 늘 새것이라고 적혀 있다: 정말 올리기를 받는 버전(u-1)을 봐야 안다
  const up = JSON.stringify({ spec: { containers: envs("꼬리표", { APP_COMMIT: o.upload || "웹커밋" }) }, status: { imageDigest: img.upload } });
  const orNone = (json: string) => (json ? `echo '${json}'` : "echo NOT_FOUND >&2; exit 1");
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${dir}/log"
${o.readFail ? `case "$*" in "run jobs"*"${LOCK} "*) echo UNAVAILABLE >&2; exit 1 ;; esac` : ""}
${fakeLock(dir)}case "$*" in
  "sql databases list"*) ${o.hold === "fail" ? "echo UNAVAILABLE >&2; exit 1" : `printf '%s\\n' mysql ${DB} ${o.hold ? HOLD : `${HOLD}_x`}`} ;;
  "run services describe ${UPLOAD} "*) ${orNone(upload)} ;;
  "run services update ${UPLOAD} "*) ${o.stuck ? "echo 뜨지못함 >&2; exit 1" : `touch "${dir}/up"`} ;;
  "run revisions describe u-1 "*) [ -e "${dir}/up" ] && echo '${rev}' || echo '${up}' ;;
  "iam service-accounts describe"*) case "$4" in ${o.noSa ?? "없는이름"}@*) echo NOT_FOUND >&2; exit 1 ;; esac ;;
  "iam service-accounts add-iam-policy-binding"*) ${o.noBind ? "echo NOT_FOUND >&2; exit 1" : ":"} ;;
  "run services describe"*) echo '${JSON.stringify(o.web ?? { status: { traffic: [{ revisionName: "r-1", percent: 100 }] } })}' ;;
${Object.entries(o.revs ?? {}).map(([n, [s, d, p]]) => `  "run revisions describe ${n} "*) echo '${JSON.stringify({ spec: { containers: [{ env: [ref("SESSION_SECRET", s), ref("DB_PASSWORD", d), ...(p ? [ref("SESSION_SECRET_PREV", p)] : [])] }] } })}' ;;\n`).join("")}  "run revisions describe"*) echo '${rev}' ;;
  "run jobs describe ${ROTATE} "*) ${o.marks ? `echo '${JSON.stringify({ metadata: { labels: o.marks } })}'` : "echo NOT_FOUND >&2; exit 1"} ;;
  "secrets versions describe latest"*) echo projects/1/secrets/s/versions/5 ;;
  "run jobs describe"*) ${orNone(job)} ;;
  "run deploy"*|"run jobs deploy"*) ${o.stolen ? `echo rotate-9-9 > "${dir}/lock"` : ":"} ;;
esac
`, { mode: 0o755 });
  fakeLockCurl(dir, o.swapTo);
  const r = spawnSync("bash", ["-c", `. "${common}"; ${cmd}`], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "", READ_WAIT_SEC: "0", LOCK_WAIT_SEC: "0" }, encoding: "utf8" });
  return { ...r, dir, lock: fs.existsSync(path.join(dir, "lock")) ? fs.readFileSync(path.join(dir, "lock"), "utf8").trim() : "", calls: fs.existsSync(path.join(dir, "log")) ? fs.readFileSync(path.join(dir, "log"), "utf8") : "" };
}
