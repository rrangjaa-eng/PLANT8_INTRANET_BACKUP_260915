/**
 * DB 되살리기 동안 저장 막기(src/lib/restoreHold.ts).
 *  - 표시 DB 이름 규칙이 restore-db.sh 가 쓰는 deploy/common.sh HOLD_DB 와 같다.
 *  - 표시 DB 가 있으면 웹 저장 검사(savesBlocked)가 안내를 돌려주고 가져오기 작업은 그 회차를 건너뛴다. 없으면 막지 않는다.
 *  - 표시를 운영 DB 밖에 둔다(되살리기가 운영 DB 를 지우고 다시 만들어도 남게).
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, rows } from "@/lib/db";
import { savesBlocked } from "@/lib/cutover";
import { HOLD_SUFFIX, RESTORE_HOLD_MSG, RESTORE_LOST_MARK, restoreHeld, restoreHeldNoDb } from "@/lib/restoreHold";
import { PASS_CHANGED_NOTE, VIEW_ACTION } from "@/lib/audit";
import { withOnceSlot } from "@/lib/once";
import { SAVE_MAX_MIN, enterSave } from "@/lib/saveGate";
import { MAIL_LINK_KEYS, SECRET_KEYS, SECTION_KEYS } from "@/lib/settingsRules";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("되살리기 표시 이름 규칙", () => {
  it("common.sh HOLD_DB 와 같은 이름을 본다", () => {
    expect(read("deploy/common.sh")).toContain(`HOLD_DB="\${DB}${HOLD_SUFFIX}"`);
  });
  it("restore-db.sh 는 표시를 만든 뒤 운영 DB 를 지운다", () => {
    const sh = read("deploy/restore-db.sh");
    const create = sh.indexOf('databases create "$HOLD_DB"'), drop = sh.indexOf('db_delete "$DB"');
    expect(create).toBeGreaterThan(0);
    expect(drop).toBeGreaterThan(create);
    // 가져오기 작업이 표시를 보면 그 회차에 운영 DB 에 아무것도 하지 않는지는 tests/sync-job-flow.test.ts 가 실제로 돌려 본다
  });
});

describe("되살리기로 사라지는 입력 목록", () => {
  const sh = read("deploy/restore-db.sh");
  it("표시 글자가 common.sh LOST_MARK 와 같다", () => {
    expect(read("deploy/common.sh")).toContain(`LOST_MARK="${RESTORE_LOST_MARK}"`);
  });
  it("비밀번호를 바꾼 기록의 글이 common.sh PASS_NOTE 와 같고, 있는 직원의 비밀번호를 바꾸는 곳은 모두 그 값을 쓴다", () => {
    expect(read("deploy/common.sh")).toContain(`PASS_NOTE="${PASS_CHANGED_NOTE}"`);
    const files = ["src", "scripts"].flatMap((d) => (fs.readdirSync(path.join(process.cwd(), d), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => `${d}/${f}`));
    const callers = files.filter((f) => f !== "src/lib/repo/members.ts" && /await (updateMember|saveOwnProfile)\(/.test(read(f)));
    expect(callers.sort()).toEqual(["scripts/recover-admin.ts", "src/app/(app)/members/actions.ts", "src/app/(app)/profile/actions.ts"]);
    for (const f of callers) expect(read(f), f).toMatch(/note:[^\n]*PASS_CHANGED_NOTE/);
  });
  it("운영 DB 를 지우기 전에 기록을 받아 파일이 있는지 확인하고, 들여온 뒤 다시 넣는다", () => {
    const exp = sh.indexOf('export_csv "$S_files-lost.csv" "$(lost_query)"'), seen = sh.indexOf('storage objects describe "$S_files-lost.csv"'), drop = sh.indexOf('db_delete "$DB"');
    const imp = sh.indexOf('gcloud sql import sql "$INSTANCE" "$OBJ"'), back = sh.lastIndexOf("\nfinish\n");
    expect(exp).toBeGreaterThan(0);
    expect(seen).toBeGreaterThan(exp);
    expect(drop).toBeGreaterThan(seen);
    expect(imp).toBeGreaterThan(drop);
    expect(back).toBeGreaterThan(imp);
    // 저장한 일만 표시를 붙이는 조건이 변경 기록의 열람 이름과 같다
    expect(read("deploy/common.sh")).toContain(`action <> '${VIEW_ACTION}'`);
  });
});

describe("되살리기 변경 기록 내보내기·들여오기 (로컬 DB)", () => {
  const sh = read("deploy/restore-db.sh");
  const cols = /LOST_COLS="([^"]+)"/.exec(read("deploy/common.sh"))![1];
  // 스크립트가 gcloud 에 주는 칸 규칙(16진수)을 MySQL 이 받는 글자로
  const opt = (k: string) => String.fromCharCode(parseInt(new RegExp(`--${k}=([0-9A-F]{2})`).exec(sh)![1], 16));
  const sqlChar = (c: string) => (c === "\\" ? "\\\\" : c === "\n" ? "\\n" : c === "'" ? "\\'" : c);
  const rule = `FIELDS TERMINATED BY '${sqlChar(opt("fields-terminated-by"))}' OPTIONALLY ENCLOSED BY '${sqlChar(opt("quote"))}' ESCAPED BY '${sqlChar(opt("escape"))}' LINES TERMINATED BY '${sqlChar(opt("lines-terminated-by"))}'`;
  // 스크립트의 SQL 을 그대로 쓰되 표 이름만 시험 표로 바꾼다
  const LIVE = "__t_restore_live", BACK = "__t_restore_back", TMP = "__t_restore_tmp", PRO = "__t_restore_pro";
  const out = (fn: string, log = BACK) => spawnSync("bash", ["-c", `. deploy/common.sh; ${fn}`], { env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8" }).stdout
    .replaceAll("app_audit_restore_tmp", TMP).replaceAll("app_audit_log", log).replaceAll("fone_project", PRO);
  // 확정·되돌리기가 있는 SQL 이라 한 연결에서 차례로 돌린다(gcloud 가 mysql 로 돌리는 것과 같게, 오류가 나면 거기서 끝)
  const run = async (fn: string) => {
    const c = await pool().getConnection();
    try { for (const q of out(fn).split(";\n").map((x) => x.trim()).filter(Boolean)) await c.query(q); }
    catch (e) { await c.query("ROLLBACK"); throw e; }
    finally { c.release(); }
  };
  let up = false, dir = "";
  beforeAll(async () => {
    up = await dbUp();
    if (up) dir = (await one<{ d: string | null }>("SELECT @@secure_file_priv d"))?.d ?? "";
  });
  const drop = async () => { for (const t of [LIVE, BACK, TMP, PRO]) await exec(`DROP TABLE IF EXISTS ${t}`); };
  afterAll(async () => { if (up) await drop(); });

  type Rec = [id: number, at: string, actor: string, name: string | null, kind: string, action: string, target: number | null, pro: number | null, title: string, detail: string | null];
  const mark = RESTORE_LOST_MARK;
  /** live(비우기 전 운영)의 기록을 내보내 back(되살린 DB, 프로젝트는 1·2번만 있음)에 다시 넣고 back 과 「이번에 사라진 입력」을 돌려준다. times 번 거듭 넣어 본다 */
  async function roundTrip(live: Rec[], restored: Rec[], kept = 1, times = 1) {
    expect(dir, "secure_file_priv 가 비어 있으면 파일 시험을 할 수 없다").not.toBe("");
    const file = path.posix.join(dir, `restore-lost-${process.pid}-${Date.now()}.csv`);
    await drop();
    await exec(`CREATE TABLE ${PRO} (pro_num INT PRIMARY KEY)`);
    await exec(`INSERT INTO ${PRO} VALUES (1), (2)`);
    for (const [t, list] of [[LIVE, live], [BACK, restored]] as const) {
      await exec(`CREATE TABLE ${t} LIKE app_audit_log`);
      for (const r of list) await exec(`INSERT INTO ${t} (${cols}) VALUES (?,?,?,?,?,?,?,?,?,?)`, r as never);
    }
    await exec(`${out("lost_query", LIVE)} INTO OUTFILE '${file}' CHARACTER SET 'utf8mb4' ${rule}`);
    for (let i = 0; i < times; i++) {
      await run("lost_table_sql");
      await exec(`LOAD DATA INFILE '${file}' INTO TABLE ${TMP} CHARACTER SET 'utf8mb4' ${rule} (${cols})`);
      await run(`lost_sql ${kept}`);
    }
    const who = (await rows<Record<string, unknown>>(out("lost_who_query"))).map((r) => Object.values(r).map(String).join("|")).filter((x) => !x.startsWith("끝"));
    return { who, back: await rows<Record<string, unknown>>(`SELECT id, actor_id, actor_name, title, detail, target_num, pro_num FROM ${BACK} ORDER BY id`) };
  }
  const rec = (id: number, title: string, o: { at?: string; actor?: string; kind?: string; action?: string; pro?: number; detail?: string } = {}): Rec =>
    [id, o.at ?? "2026-12-20 15:00:00", o.actor ?? "u1", null, o.kind ?? "line", o.action ?? "수정", 1, o.pro ?? null, title, o.detail ?? null];
  const titles = async (live: Rec[], restored: Rec[], kept = 1, times = 1) => (await roundTrip(live, restored, kept, times)).back.map((r) => `${r.id} ${r.title}`);

  it("칸 목록이 변경 기록 표의 칸과 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const real = (await one<{ c: string }>(
      "SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_audit_log'",
    ))!.c;
    expect(cols).toBe(real);
  });

  it("따옴표·쉼표·줄바꿈·역슬래시·빈 값이 그대로 돌아오고, 저장한 일에만 표시가 붙는다", async (ctx) => {
    if (!up) return ctx.skip();
    const detail = JSON.stringify({ values: { memo: '줄\n바꿈 "따옴표", 역\\슬래시' } });
    expect((await roundTrip([
      [11, "2026-12-20 15:01:00", "u1", "홍길동", "line", "수정", 5, null, '제목 "a", b', detail],
      [12, "2026-12-20 15:02:00", "u2", null, "login", "로그인", null, null, "로그인", null],
      [13, "2026-12-20 15:03:00", "u3", "김", "partner", VIEW_ACTION, 7, null, "업체", null],
      [14, "2026-12-20 15:04:00", "u5", "박", "line", "수정", 8, null, `${mark}앞서 표시된 것`, null],
    ], [])).back).toEqual([
      { id: 11, actor_id: "u1", actor_name: "홍길동", title: `${mark}제목 "a", b`, detail, target_num: 5, pro_num: null },
      { id: 12, actor_id: "u2", actor_name: null, title: "로그인", detail: null, target_num: null, pro_num: null },
      { id: 13, actor_id: "u3", actor_name: "김", title: "업체", detail: null, target_num: 7, pro_num: null },
      { id: 14, actor_id: "u5", actor_name: "박", title: `${mark}앞서 표시된 것`, detail: null, target_num: 8, pro_num: null },
    ]);
  });

  it("되살린 DB 에 있는 기록은 또 넣지 않는다. 같은 초·같은 내용이 여럿이어도 건수가 맞고, 거듭 넣어도 늘지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const live = [rec(1, "남은 것"), rec(2, "같은 것"), rec(3, "같은 것"), rec(4, "같은 것"), rec(5, "늦게 끝난 것", { at: "2026-12-20 14:58:00" })];
    const want = ["1 남은 것", "2 같은 것", `3 ${mark}같은 것`, `4 ${mark}같은 것`, `5 ${mark}늦게 끝난 것`];
    expect(await titles(live, live.slice(0, 2))).toEqual(want);
    const twice = await roundTrip(live, live.slice(0, 2), 1, 2);
    expect(twice.back.map((r) => `${r.id} ${r.title}`)).toEqual(want);
    expect(twice.who).toEqual(["사람|u1|3|2026-12-20"]);
  });

  it("그 번호를 되살린 DB 의 다른 기록이 쓰고 있으면(그사이 로그인 등) 새 번호로 넣고, 거듭 넣어도 늘지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const other = rec(3, "로그인", { kind: "login", action: "로그인", at: "2026-12-21 09:00:00" });
    const got = await titles([rec(3, "사라진 것"), rec(4, "다음 것")], [other], 1, 2);
    expect(got).toHaveLength(3);
    expect(got.slice(0, 2)).toEqual(["3 로그인", `4 ${mark}다음 것`]);
    expect(got[2]).toMatch(new RegExp(`^[5-9]\\d* \\${mark}사라진 것$`));
  });

  it("새 번호로 들어간 기록은 원래 번호를 기억한다: 되살리기 전으로 되돌리면 살아 있는 원래 기록 옆에 「사라짐」 줄이 더 생기지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const login = rec(3, "로그인", { kind: "login", action: "로그인", at: "2026-12-21 09:00:00" });
    const first = [rec(2, "그대로"), rec(3, "사라진 것", { detail: JSON.stringify({ note: "메모" }) }), rec(4, "내용 없음"), rec(5, "깨진 내용", { detail: "{" }), rec(6, "같은 것"), rec(7, "같은 것"), rec(8, "로그인", { kind: "login", action: "로그인" })];
    const taken = [login, ...[4, 5, 6, 7, 8].map((id) => rec(id, `새 로그인${id}`, { kind: "login", action: "로그인", at: `2026-12-21 09:0${id}:00` }))];
    const all = async () => (await rows<Record<string, unknown>>(`SELECT ${cols.replace("created_at", "DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') created_at")} FROM ${BACK} ORDER BY id`)).map((r) => Object.values(r) as Rec);
    // 1) 되살리는 동안 로그인이 번호를 차지 → 사라진 입력은 새 번호로
    const one1 = await roundTrip(first, [first[0], ...taken], 1, 2);
    expect(one1.back).toHaveLength(1 + 6 + 6);
    const after1 = await all();
    expect(after1.filter((r) => r[9]?.includes("restoreId")).map((r) => JSON.parse(r[9]!).restoreId)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(JSON.parse(after1.find((r) => r[8] === `${mark}사라진 것`)![9]!)).toEqual({ note: "메모", restoreId: 3 });
    // 2) 되살리기 전 백업으로 되돌림 → 원래 기록이 모두 살아 있으므로 표시 줄은 하나도 없고, 그사이 로그인만 새 번호로 더해진다
    const back2 = await roundTrip(after1, first, 1, 2);
    expect(back2.back.filter((r) => String(r.title).startsWith(mark))).toEqual([]);
    expect(back2.back).toHaveLength(first.length + 6);
    expect(back2.who).toEqual([]);
    // 3) 다시 1)의 끝 상태로 되돌려도(두 번 옮긴 기록) 늘지 않는다
    const after2 = await all();
    expect((await roundTrip(after2, after1, 1, 2)).back).toHaveLength(after1.length);
    // 4) 원래 기록이 없던 때로 또 되살리면 앞선 표시와 원래 번호가 그대로 남는다
    await roundTrip(after1, [first[0], rec(20, "또 다른 로그인", { kind: "login", action: "로그인", at: "2026-12-22 09:00:00" })]);
    expect((await all()).filter((r) => r[8].startsWith(mark)).map((r) => JSON.parse(r[9]!).restoreId)).toEqual([3, 4, 5, 6, 7]);
  });

  it("앞선 되살리기의 손실은 이번 건수에 넣지 않는다. 되살린 DB 에 표시 없는 원래 기록이 있으면(그 입력이 살아 있음) 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    const old = await roundTrip([rec(1, `${mark}지난번 손실`), rec(2, "이번 손실", { at: "2026-12-19 23:59:59", actor: "u2" }), rec(3, "새 직원", { kind: "member", action: "추가" })], []);
    expect(old.back.map((r) => r.title)).toEqual([`${mark}지난번 손실`, `${mark}이번 손실`, `${mark}새 직원`]);
    expect(old.who.sort()).toEqual(["계정|새 직원|추가|2026-12-20 15:00", "사람|u1|1|2026-12-20", "사람|u2|1|2026-12-19"]);
    expect(await titles([rec(1, `${mark}실행가`)], [rec(1, "실행가")])).toEqual(["1 실행가"]);
    const long = "가".repeat(255);
    expect(await titles([rec(1, (mark + long).slice(0, 255))], [rec(1, long)])).toEqual([`1 ${long}`]);
  });

  it("사람별 건수: 이번에 사라진 것만 세고(앞선 되살리기 때 표시한 것·로그인·열람·가져오기 빼고), 이름은 가장 최근 것", async (ctx) => {
    if (!up) return ctx.skip();
    const by = (id: number, at: string, name: string | null, title: string, kind = "line", action = "수정", actor = "u1"): Rec => [id, `2026-12-20 ${at}:00`, actor, name, kind, action, id, null, title, null];
    const old = by(1, "14:30", "홍길동", `${mark}앞선 되살리기`);
    const { who } = await roundTrip([
      old,
      by(2, "14:40", "홍길동", `${mark}앞선 되살리기 둘`),
      by(3, "15:01", "홍길동", "하나"),
      by(4, "15:02", "가나다", "둘"), // MAX(이름)이면 홍길동이 나온다
      by(5, "15:03", "가나다", "로그인", "login", "로그인"),
      by(6, "15:04", "가나다", "업체", "partner", VIEW_ACTION),
      by(7, "15:05", null, "가져오기", "line", "수정", "system"),
    ], [old]);
    expect(who).toEqual(["사람|가나다 (u1)|2|2026-12-20"]);
  });

  it("되돌아간 직원 로그인·비밀번호·권한 목록: 바뀐 뒤 값을 보이고, 이름만 바꾼 것·잠금 풀기·일반 로그인은 뺀다", async (ctx) => {
    if (!up) return ctx.skip();
    const m = (id: number, time: string, action: string, title: string, detail: unknown, kind = "member"): Rec =>
      [id, `2026-12-20 ${time}:00`, "adm", "관리", kind, action, 9, null, title, detail == null ? null : typeof detail === "string" ? detail : JSON.stringify(detail)];
    const kept = m(1, "14:50", "수정", "남음 (k)", { changes: { neo_auth: ["1", "0"] } });
    const { who } = await roundTrip([
      kept,
      m(2, "15:01", "수정", "갑 (a)", { changes: { neo_auth: ["1", "0"], neo_manager: ["기획1팀", ""] } }),
      m(3, "15:02", "수정", "을 (b)", { changes: { neo_auth: [0, 1], neo_subteam: ["", "기획2팀"] }, note: PASS_CHANGED_NOTE }),
      m(9, "15:09", "수정", "본인 (g)", { note: `본인이 ${PASS_CHANGED_NOTE}` }),
      m(10, "15:10", "수정", "복구 (h)", { note: `복구 명령으로 관리팀 계정으로 되돌리고 ${PASS_CHANGED_NOTE}` }),
      // 이 글로 바꾸기 전의 복구 명령이 남긴 기록(운영에 그대로 있다)
      m(11, "15:11", "수정", "옛복구 (i)", { note: "복구 명령으로 관리팀 계정으로 되돌리고 비밀번호를 새로 정함(값은 남기지 않음)." }),
      m(4, "15:03", "수정", "병 (c)", { changes: { neo_name: ["병", "정"] } }),
      m(5, "15:04", "잠금 풀기", "정 (d)", { note: "비밀번호를 연속으로 잘못 입력해 잠긴 로그인을 해제했습니다." }),
      m(6, "15:05", "추가", "무 (e)", { values: { neo_auth: 1 } }),
      m(7, "15:07", "로그인", "관리 (adm)", null, "login"),
      m(8, "15:08", "수정", "기 (f)", "{깨진 글"),
    ], [kept]);
    expect(who.filter((x) => x.startsWith("계정")).sort()).toEqual([
      "계정|갑 (a)|로그인 차단 · 결재 역할 없음|2026-12-20 15:01",
      "계정|무 (e)|추가|2026-12-20 15:05",
      "계정|복구 (h)|비밀번호 바꿈|2026-12-20 15:10",
      "계정|본인 (g)|비밀번호 바꿈|2026-12-20 15:09",
      "계정|옛복구 (i)|비밀번호 바꿈|2026-12-20 15:11",
      "계정|을 (b)|로그인 허용 · 팀 기획2팀 · 비밀번호 바꿈|2026-12-20 15:02",
    ]);
  });

  it("지금 것으로 둔 메일 보내는 곳만 바꾼 설정 기록은 사라졌다고 하지 않는다. 다른 칸도 바꿨거나 지금 것으로 두지 못했으면 표시한다", async (ctx) => {
    if (!up) return ctx.skip();
    const set = (id: number, ...keys: string[]) => rec(id, `설정${id}`, { kind: "setting", detail: JSON.stringify({ changes: Object.fromEntries(keys.map((k) => [k, ["a", "b"]])) }) });
    const live = [set(1, "smtpHost", "smtpPass"), set(2, "smtpHost", "perAudit"), rec(3, "깨진 기록", { kind: "setting", detail: "{" })];
    expect(await titles(live, [])).toEqual(["1 설정1", `2 ${mark}설정2`, `3 ${mark}깨진 기록`]);
    expect((await titles(live, [], 0))[0]).toBe(`1 ${mark}설정1`);
  });

  it("되살린 자료에 없는 프로젝트의 기록은 연결을 끊고 원래 번호를 글로 남긴다(그 번호를 받은 새 프로젝트에 붙지 않게)", async (ctx) => {
    if (!up) return ctx.skip();
    const { back } = await roundTrip([
      rec(1, "있는 프로젝트", { pro: 2 }),
      rec(2, "새 프로젝트", { pro: 9, kind: "project", action: "추가", detail: JSON.stringify({ values: { a: "1" }, note: "메모" }) }),
      rec(3, "새 프로젝트 항목", { pro: 9 }),
    ], []);
    expect(back.map((r) => [r.pro_num, r.target_num])).toEqual([[2, 1], [null, null], [null, 1]]);
    expect(JSON.parse(back[1].detail as string)).toEqual({ values: { a: "1" }, note: "메모 되살린 자료에 없는 프로젝트입니다(원래 번호 9)." });
    expect(JSON.parse(back[2].detail as string).note).toContain("원래 번호 9");
  });

  it("기록이 하나도 없어도 파일이 생기고(표시 줄) 아무것도 넣지 않는다. 표시 줄이 없으면(파일이 끝까지 오지 않음) 실패한다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await roundTrip([], [])).toEqual({ who: [], back: [] });
    await run("lost_table_sql");
    await expect(run("lost_sql 1")).rejects.toThrow(/cannot be null/);
  });

  it("진행 중인 저장을 세는 질의는 살아 있는 줄만 센다(saveGate.ts 와 같은 표·같은 시간)", async (ctx) => {
    if (!up) return ctx.skip();
    expect(read("deploy/common.sh")).toContain(`-d '-${SAVE_MAX_MIN} min'`);
    const n = async () => Number(Object.values((await one<Record<string, unknown>>(out("saves_query")))!)[0]);
    const before = await n();
    const leave = await withOnceSlot(() => enterSave());
    expect(await n()).toBe(before + 1);
    await leave!();
    expect(await n()).toBe(before);
  });
});

describe("되살릴 때 메일 보내는 곳은 지금 것 그대로 (로컬 DB)", () => {
  const LIVE = "__t_restore_set_live", BACK = "__t_restore_set_back", TMP = "__t_restore_set_tmp";
  const shell = (fn: string) => spawnSync("bash", ["-c", `. deploy/common.sh; ${fn}`], { env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8" }).stdout;
  const run = async (fn: string) => {
    const c = await pool().getConnection();
    try { for (const q of shell(fn).replaceAll("app_setting_restore_tmp", TMP).replaceAll("app_setting", BACK).split(";\n").map((x) => x.trim()).filter(Boolean)) await c.query(q); }
    catch (e) { await c.query("ROLLBACK"); throw e; }
    finally { c.release(); }
  };
  const drop = async () => { for (const t of [LIVE, BACK, TMP]) await exec(`DROP TABLE IF EXISTS ${t}`); };
  let up = false;
  beforeAll(async () => { up = await dbUp(); });
  afterAll(async () => { if (up) await drop(); });

  it("그대로 두는 칸이 settingsRules.MAIL_LINK_KEYS 와 같고, 비밀 칸과 메일 서버 칸이 모두 들어 있다", () => {
    expect(/KEEP_SETTINGS="([^"]+)"/.exec(read("deploy/common.sh"))![1].split(" ")).toEqual([...MAIL_LINK_KEYS]);
    for (const k of [...SECRET_KEYS, ...SECTION_KEYS.mail.filter((x) => x.startsWith("smtp"))]) expect(MAIL_LINK_KEYS as readonly string[]).toContain(k);
  });
  it("서버·계정·비밀번호를 한 벌로 지금 것으로 바꾼다. 지금 비웠거나 없는 칸은 그대로 비고, 다른 설정은 되살린 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    type Set = Record<string, string>;
    const trip = async (live: Set, restored: Set, cut = false) => {
      await drop();
      for (const [t, set] of [[LIVE, live], [BACK, restored]] as const) {
        await exec(`CREATE TABLE ${t} LIKE app_setting`);
        for (const [k, v] of Object.entries(set)) await exec(`INSERT INTO ${t} VALUES (?, ?, NOW(), NULL)`, [k, v]);
      }
      await run("keep_table_sql");
      await exec(`INSERT INTO ${TMP} (k, v, updated_at, updated_by) ${shell("keep_query").replace("app_setting", LIVE)}`);
      if (cut) await exec(`DELETE FROM ${TMP} WHERE k = '_none'`);
      if (cut) await expect(run("keep_sql")).rejects.toThrow(/cannot be null/);
      else await run("keep_sql");
      if (!cut) expect(await rows(`SHOW TABLES LIKE '${TMP.replaceAll("_", "\\_")}'`)).toEqual([]);
      return Object.fromEntries((await rows<{ k: string; v: string }>(`SELECT k, v FROM ${BACK}`)).map((r) => [r.k, r.v]));
    };
    const old = { smtpHost: "그때서버", smtpUser: "그때계정", smtpPass: "enc1:그때", mailPrefix: "그때" };
    expect(await trip({ smtpHost: "지금서버", smtpPort: "465", smtpUser: "지금계정", smtpPass: "enc1:지금", mailPrefix: "지금" }, old))
      .toEqual({ smtpHost: "지금서버", smtpPort: "465", smtpUser: "지금계정", smtpPass: "enc1:지금", mailPrefix: "그때" });
    expect(await trip({ smtpHost: "지금서버", smtpPass: "" }, old)).toEqual({ smtpHost: "지금서버", smtpPass: "", mailPrefix: "그때" });
    expect(await trip({}, old)).toEqual({ mailPrefix: "그때" });
    // 파일이 끝까지 들어오지 않았으면(표시 줄 없음) 실패로 알리고 되살린 한 벌을 그대로 둔다(그때 서버와 지금 계정이 섞이지 않게)
    expect(await trip({ smtpUser: "지금계정" }, old, true)).toEqual(old);
  });
});

describe("되살리는 동안 저장 막기 (로컬 DB)", () => {
  let up = false, hold = "";
  beforeAll(async () => {
    up = await dbUp();
    if (up) hold = `${(await one<{ d: string }>("SELECT DATABASE() d"))!.d}${HOLD_SUFFIX}`;
  });
  afterAll(async () => {
    if (up) await exec(`DROP DATABASE IF EXISTS \`${hold}\``);
    await pool().end();
  });

  it("표시 DB 가 있으면 저장마다 안내가 나오고, 지우면 풀린다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec(`DROP DATABASE IF EXISTS \`${hold}\``);
    const before = await savesBlocked();
    expect(before).not.toBe(RESTORE_HOLD_MSG);
    expect(await restoreHeld()).toBe(false);

    await exec(`CREATE DATABASE \`${hold}\``);
    expect(await savesBlocked()).toBe(RESTORE_HOLD_MSG);
    expect(await restoreHeld()).toBe(true);
    expect(await restoreHeld(hold.slice(0, -HOLD_SUFFIX.length))).toBe(true);
    expect(await restoreHeld("다른_DB")).toBe(false);

    // 서버가 켜질 때는 운영 DB 이름 없이 물어도(비우는 동안에는 그 DB 가 없다) 같은 답이다
    expect(await restoreHeldNoDb()).toBe(true);

    await exec(`DROP DATABASE \`${hold}\``);
    expect(await restoreHeldNoDb()).toBe(false);
    expect(await savesBlocked()).toBe(before);
    expect(await restoreHeld()).toBe(false);
  });
});

describe("되살리는 동안의 로그인·열람 기록", () => {
  const seen = async (held: boolean | "모름", e: { kind: "login" | "partner" | "line"; action: string }) => {
    const { audit } = await import("@/lib/audit");
    const out: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((s) => (out.push(String(s)), true));
    const db = { query: async (sql: string) => {
      if (!/INSERT/.test(sql) && held === "모름") throw new Error("Unknown database");
      return [/INSERT/.test(sql) ? { insertId: 1, affectedRows: 1 } : [{ held: held ? 1 : 0 }], []];
    } };
    try {
      await audit({ neo_id: "zq", neo_name: "홍길동" }, { ...e, num: 7, title: "가나업체" }, db as never);
    } finally {
      spy.mockRestore();
    }
    return out.join("");
  };
  it("서버 기록에도 남기고(이름·업체명 없이), 평소와 다른 저장에는 남기지 않는다", async () => {
    const a = await seen(true, { kind: "login", action: "로그인" });
    expect(a).toContain("[audit] 경고: 되살리는 중 로그인: zq");
    expect(a).not.toMatch(/홍길동|가나업체/);
    expect(await seen("모름", { kind: "partner", action: "열람" })).toContain("되살리는 중 열람(partner): zq 번호 7");
    expect(await seen(false, { kind: "login", action: "로그인" })).toBe("");
    expect(await seen(true, { kind: "line", action: "수정" })).toBe("");
  });
});
