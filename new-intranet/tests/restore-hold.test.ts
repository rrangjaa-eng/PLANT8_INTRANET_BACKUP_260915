/**
 * DB 되살리기 동안 저장 막기(src/lib/restoreHold.ts).
 *  - 표시 DB 이름 규칙이 restore-db.sh 가 쓰는 deploy/common.sh HOLD_DB 와 같다.
 *  - 표시 DB 가 있으면 웹 저장 검사(savesBlocked)가 안내를 돌려주고 가져오기 작업은 그 회차를 건너뛴다. 없으면 막지 않는다.
 *  - 표시를 운영 DB 밖에 둔다(되살리기가 운영 DB 를 지우고 다시 만들어도 남게).
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, rows } from "@/lib/db";
import { savesBlocked } from "@/lib/cutover";
import { HOLD_SUFFIX, LOADED_SUFFIX, RESTORE_HOLD_MSG, RESTORE_LOST_MARK, restoreHeld, restoreLoading } from "@/lib/restoreHold";
import { VIEW_ACTION } from "@/lib/audit";
import { SECRET_KEYS } from "@/lib/settingsRules";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("되살리기 표시 이름 규칙", () => {
  it("common.sh HOLD_DB 와 같은 이름을 본다", () => {
    expect(read("deploy/common.sh")).toContain(`HOLD_DB="\${DB}${HOLD_SUFFIX}"`);
    expect(read("deploy/restore-db.sh")).toContain(`LOADED_DB="\${HOLD_DB}${LOADED_SUFFIX.slice(HOLD_SUFFIX.length)}"`);
  });
  it("restore-db.sh 는 표시를 만든 뒤 운영 DB 를 지운다", () => {
    const sh = read("deploy/restore-db.sh");
    const create = sh.indexOf('databases create "$HOLD_DB"'), drop = sh.indexOf('databases delete "$DB"');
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
  it("운영 DB 를 지우기 전에 기록을 받아 파일이 있는지 확인하고, 들여온 뒤 다시 넣는다", () => {
    const exp = sh.indexOf('gcloud sql export csv "$INSTANCE" "$LOST"'), seen = sh.indexOf('storage objects describe "$LOST"'), drop = sh.indexOf('databases delete "$DB"');
    const imp = sh.indexOf('gcloud sql import sql "$INSTANCE" "$OBJ"'), back = sh.indexOf("if put_back");
    expect(exp).toBeGreaterThan(0);
    expect(seen).toBeGreaterThan(exp);
    expect(drop).toBeGreaterThan(seen);
    expect(imp).toBeGreaterThan(drop);
    expect(back).toBeGreaterThan(imp);
    // 저장한 일만 표시를 붙이는 조건이 변경 기록의 열람 이름과 같다
    expect(read("deploy/common.sh")).toContain(`action = '${VIEW_ACTION}'`);
  });
});

describe("되살리기 변경 기록 내보내기·들여오기 (로컬 DB)", () => {
  const sh = read("deploy/restore-db.sh");
  const cols = /LOST_COLS="([^"]+)"/.exec(sh)![1];
  // 스크립트가 gcloud 에 주는 칸 규칙(16진수)을 MySQL 이 받는 글자로
  const opt = (k: string) => String.fromCharCode(parseInt(new RegExp(`--${k}=([0-9A-F]{2})`).exec(sh)![1], 16));
  const sqlChar = (c: string) => (c === "\\" ? "\\\\" : c === "\n" ? "\\n" : c === "'" ? "\\'" : c);
  const rule = `FIELDS TERMINATED BY '${sqlChar(opt("fields-terminated-by"))}' OPTIONALLY ENCLOSED BY '${sqlChar(opt("quote"))}' ESCAPED BY '${sqlChar(opt("escape"))}' LINES TERMINATED BY '${sqlChar(opt("lines-terminated-by"))}'`;
  // 스크립트의 SQL 을 그대로 쓰되 표 이름만 시험 표로 바꾼다
  const LIVE = "__t_restore_live", BACK = "__t_restore_back", TMP = "__t_restore_tmp";
  const shell = (fn: string) => spawnSync("bash", ["-c", `. deploy/common.sh; ${fn}`], { env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8" }).stdout
    .replaceAll("app_audit_restore_tmp", TMP).replaceAll("app_audit_log", BACK).split(";\n").map((q) => q.trim()).filter(Boolean);
  const run = async (fn: string) => { for (const q of shell(fn)) await exec(q); };
  const exportSql = /export csv "\$INSTANCE" "\$LOST"[^\n]*\n\s*--query="([^"]+)"/.exec(sh)![1]
    .replaceAll("${LOST_COLS}", cols).replaceAll("${LOST_FROM}", "2026-12-20 14:00:00").replace("app_audit_log", LIVE);
  let up = false, dir = "", list: string[] = [];
  beforeAll(async () => {
    up = await dbUp();
    if (up) dir = (await one<{ d: string | null }>("SELECT @@secure_file_priv d"))?.d ?? "";
  });
  const drop = async () => { for (const t of [LIVE, BACK, TMP]) await exec(`DROP TABLE IF EXISTS ${t}`); };
  afterAll(async () => { if (up) await drop(); });

  /** live(비우기 전 운영)의 기록을 내보내 back(되살린 DB)에 다시 넣고 back 을 돌려준다 */
  async function roundTrip(live: unknown[][], restored: unknown[][]) {
    expect(dir, "secure_file_priv 가 비어 있으면 파일 시험을 할 수 없다").not.toBe("");
    const file = path.posix.join(dir, `restore-lost-${process.pid}-${Date.now()}.csv`);
    await drop();
    for (const [t, list] of [[LIVE, live], [BACK, restored]] as const) {
      await exec(`CREATE TABLE ${t} LIKE app_audit_log`);
      for (const r of list) await exec(`INSERT INTO ${t} (${cols}) VALUES (?,?,?,?,?,?,?,?,?)`, r as never);
    }
    await run("lost_table_sql");
    await exec(`${exportSql} INTO OUTFILE '${file}' CHARACTER SET 'utf8mb4' ${rule}`);
    await exec(`LOAD DATA INFILE '${file}' INTO TABLE ${TMP} CHARACTER SET 'utf8mb4' ${rule} (${cols})`);
    // 안내 목록은 다시 넣기 전에(임시 표가 있을 때) 뽑는다
    list = (await rows<Record<string, string>>(shell("lost_list_sql")[0])).map((r) => Object.values(r)[0]);
    await run("lost_sql");
    expect(await rows(`SHOW TABLES LIKE '${TMP.replaceAll("_", "\\_")}'`)).toEqual([]);
    return rows<Record<string, unknown>>(`SELECT actor_id, actor_name, title, detail, target_num, pro_num FROM ${BACK} ORDER BY id`);
  }

  it("칸 목록이 변경 기록 표의 칸(번호 빼고)과 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const real = (await one<{ c: string }>(
      "SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_audit_log' AND COLUMN_NAME <> 'id'",
    ))!.c;
    expect(cols).toBe(real);
  });

  it("따옴표·쉼표·줄바꿈·역슬래시·빈 값이 그대로 돌아오고, 저장한 일에만 표시가 붙는다", async (ctx) => {
    if (!up) return ctx.skip();
    const detail = JSON.stringify({ values: { memo: '줄\n바꿈 "따옴표", 역\\슬래시' } });
    expect(await roundTrip([
      ["2026-12-20 15:01:00", "u1", "홍길동", "line", "수정", 5, null, '제목 "a", b', detail],
      ["2026-12-20 15:02:00", "u2", null, "login", "로그인", null, null, "로그인", null],
      ["2026-12-20 15:03:00", "u3", "김", "partner", VIEW_ACTION, 7, null, "업체", null],
      ["2026-12-20 15:04:00", "u5", "박", "line", "수정", 8, null, `${RESTORE_LOST_MARK}앞서 표시된 것`, null],
    ], [])).toEqual([
      { actor_id: "u1", actor_name: "홍길동", title: `${RESTORE_LOST_MARK}제목 "a", b`, detail, target_num: 5, pro_num: null },
      { actor_id: "u2", actor_name: null, title: "로그인", detail: null, target_num: null, pro_num: null },
      { actor_id: "u3", actor_name: "김", title: "업체", detail: null, target_num: 7, pro_num: null },
      { actor_id: "u5", actor_name: "박", title: `${RESTORE_LOST_MARK}앞서 표시된 것`, detail: null, target_num: 8, pro_num: null },
    ]);
  });

  it("되살린 DB 에 있는 기록은 또 넣지 않고, 같은 초에 적혔거나 그 시각 전에 적혔어도 없는 것은 넣는다", async (ctx) => {
    if (!up) return ctx.skip();
    const kept = ["2026-12-20 15:00:00", "u1", "홍", "line", "수정", 1, null, "남은 것", null];
    const back = await roundTrip([
      ["2026-12-20 14:58:00", "u2", "김", "line", "수정", 2, null, "저장이 늦게 끝난 것", null],
      kept,
      ["2026-12-20 15:00:00", "u3", "이", "line", "수정", 3, null, "같은 초", null],
      ["2026-12-20 13:00:00", "u4", "박", "line", "수정", 4, null, "한참 앞", null],
    ], [kept]);
    expect(back.map((r) => r.title)).toEqual(["남은 것", `${RESTORE_LOST_MARK}저장이 늦게 끝난 것`, `${RESTORE_LOST_MARK}같은 초`]);
  });

  it("기록이 하나도 없어도 파일이 생기고(표시 줄) 아무것도 넣지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await roundTrip([], [])).toEqual([]);
    expect(list).toEqual(["Z"]);
  });

  it("앞선 되살리기가 표시한 기록과 표시 없는 원래 기록은 같은 것으로 본다", async (ctx) => {
    if (!up) return ctx.skip();
    const row = (title: string) => ["2026-12-20 15:00:00", "u1", "홍", "line", "수정", 1, null, title, null];
    expect((await roundTrip([row(`${RESTORE_LOST_MARK}살아 있음`)], [row("살아 있음")])).map((r) => r.title)).toEqual(["살아 있음"]);
  });

  it("사람별 건수: 이번에 사라진 것만 세고(앞선 되살리기 때 표시한 것·로그인·열람 빼고), 이름은 가장 최근 것", async (ctx) => {
    if (!up) return ctx.skip();
    const old = ["2026-12-20 14:30:00", "u1", "홍길동", "line", "수정", 1, null, `${RESTORE_LOST_MARK}앞선 되살리기`, null];
    await roundTrip([
      old,
      ["2026-12-20 14:40:00", "u1", "홍길동", "line", "수정", 2, null, `${RESTORE_LOST_MARK}앞선 되살리기 둘`, null],
      ["2026-12-20 15:01:00", "u1", "홍길동", "line", "수정", 3, null, "하나", null],
      ["2026-12-20 15:02:00", "u1", "가나다", "line", "수정", 4, null, "둘", null], // MAX(이름)이면 홍길동이 나온다
      ["2026-12-20 15:03:00", "u1", "가나다", "login", "로그인", null, null, "로그인", null],
      ["2026-12-20 15:04:00", "u1", "가나다", "partner", VIEW_ACTION, 7, null, "업체", null],
      ["2026-12-20 15:05:00", "system", null, "line", "수정", 5, null, "가져오기", null],
    ], [old]);
    expect(list).toEqual(["W가나다 (u1): 2건", "Z"]);
  });

  it("되돌아간 직원 로그인·비밀번호·권한 목록: 바뀐 뒤 값을 보이고, 이름만 바꾼 것·잠금 풀기·일반 로그인은 뺀다", async (ctx) => {
    if (!up) return ctx.skip();
    const m = (time: string, action: string, title: string, detail: unknown, kind = "member") =>
      [`2026-12-20 ${time}:00`, "adm", "관리", kind, action, 9, null, title, detail == null ? null : typeof detail === "string" ? detail : JSON.stringify(detail)];
    const kept = m("14:50", "수정", "남음 (k)", { changes: { neo_auth: ["1", "0"] } });
    await roundTrip([
      kept,
      m("15:01", "수정", "갑 (a)", { changes: { neo_auth: ["1", "0"], neo_manager: ["기획1팀", ""] } }),
      m("15:02", "수정", "을 (b)", { changes: { neo_auth: [0, 1], neo_subteam: ["", "기획2팀"] }, note: "비밀번호를 바꿨습니다(값은 남기지 않음)." }),
      m("15:03", "수정", "병 (c)", { changes: { neo_name: ["병", "정"] } }),
      m("15:04", "잠금 풀기", "정 (d)", { note: "비밀번호를 연달아 틀려 잠긴 로그인을 풀었습니다." }),
      m("15:05", "추가", "무 (e)", { values: { neo_auth: 1 } }),
      m("15:06", "모든 기기 로그아웃", "관리 (adm)", null, "login"),
      m("15:07", "로그인", "관리 (adm)", null, "login"),
      m("15:08", "수정", "기 (f)", "{깨진 글"),
    ], [kept]);
    expect(list.filter((x) => x.startsWith("A")).sort()).toEqual([
      "A2026-12-20 15:01 관리 → 갑 (a): 로그인 차단, 결재 역할 없음",
      "A2026-12-20 15:02 관리 → 을 (b): 로그인 허용, 팀 기획2팀, 비밀번호 바꿈",
      "A2026-12-20 15:05 관리 → 무 (e): 추가",
      "A2026-12-20 15:06 관리 → 관리 (adm): 모든 기기 로그아웃",
    ]);
  });
});

describe("되살릴 때 메일 비밀번호는 지금 것 그대로 (로컬 DB)", () => {
  const LIVE = "__t_restore_set_live", BACK = "__t_restore_set_back", TMP = "__t_restore_set_tmp";
  const shell = (fn: string) => spawnSync("bash", ["-c", `. deploy/common.sh; ${fn}`], { env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8" }).stdout;
  const run = async (fn: string) => {
    for (const q of shell(fn).replaceAll("app_setting_restore_tmp", TMP).replaceAll("app_setting", BACK).split(";\n").map((x) => x.trim()).filter(Boolean)) await exec(q);
  };
  const drop = async () => { for (const t of [LIVE, BACK, TMP]) await exec(`DROP TABLE IF EXISTS ${t}`); };
  let up = false;
  beforeAll(async () => { up = await dbUp(); });
  afterAll(async () => { if (up) await drop(); });

  it("비밀 칸 이름이 settingsRules.SECRET_KEYS 와 같다", () => {
    expect(/SECRET_SETTINGS="([^"]+)"/.exec(read("deploy/common.sh"))![1].split(" ").sort()).toEqual([...SECRET_KEYS].sort());
  });
  it("되살린 값(예전 열쇠로 잠김·없음)을 지금 값으로 바꾸고 다른 설정은 되살린 그대로 둔다. 지금 값이 없으면 되살린 값을 남긴다", async (ctx) => {
    if (!up) return ctx.skip();
    const trip = async (live: string | null, restored: string | null) => {
      await drop();
      for (const [t, v, mail] of [[LIVE, live, "지금"], [BACK, restored, "그때"]] as const) {
        await exec(`CREATE TABLE ${t} LIKE app_setting`);
        await exec(`INSERT INTO ${t} VALUES ('smtpHost', ?, NOW(), 'u')`, [mail]);
        if (v !== null) await exec(`INSERT INTO ${t} VALUES ('smtpPass', ?, NOW(), NULL)`, [v]);
      }
      await run("secret_table_sql");
      await exec(`INSERT INTO ${TMP} (k, v, updated_at, updated_by) ${shell("secret_query").replace("app_setting", LIVE)}`);
      await run("secret_sql");
      expect(await rows(`SHOW TABLES LIKE '${TMP.replaceAll("_", "\\_")}'`)).toEqual([]);
      return Object.fromEntries((await rows<{ k: string; v: string }>(`SELECT k, v FROM ${BACK}`)).map((r) => [r.k, r.v]));
    };
    expect(await trip("enc1:지금", "enc1:그때")).toEqual({ smtpHost: "그때", smtpPass: "enc1:지금" });
    expect(await trip("enc1:지금", null)).toEqual({ smtpHost: "그때", smtpPass: "enc1:지금" });
    expect(await trip(null, "enc1:그때")).toEqual({ smtpHost: "그때", smtpPass: "enc1:그때" });
    expect(await trip("", null)).toEqual({ smtpHost: "그때" });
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

    // 들여옴 표시가 생기기 전에는 새로 켜진 서버가 표를 건드리지 않고, 생기면 맞춘다
    const loaded = hold.slice(0, -HOLD_SUFFIX.length) + LOADED_SUFFIX;
    expect(await restoreLoading()).toBe(true);
    await exec(`CREATE DATABASE \`${loaded}\``);
    expect(await restoreLoading()).toBe(false);
    await exec(`DROP DATABASE \`${loaded}\``);

    await exec(`DROP DATABASE \`${hold}\``);
    expect(await restoreLoading()).toBe(false);
    expect(await savesBlocked()).toBe(before);
    expect(await restoreHeld()).toBe(false);
  });
});
