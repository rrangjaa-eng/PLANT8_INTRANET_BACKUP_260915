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
import { HOLD_SUFFIX, RESTORE_HOLD_MSG, RESTORE_LOST_MARK, restoreHeld } from "@/lib/restoreHold";
import { VIEW_ACTION } from "@/lib/audit";
import { MAIL_LINK_KEYS, SECRET_KEYS, SECTION_KEYS } from "@/lib/settingsRules";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("되살리기 표시 이름 규칙", () => {
  it("common.sh HOLD_DB 와 같은 이름을 본다", () => {
    expect(read("deploy/common.sh")).toContain(`HOLD_DB="\${DB}${HOLD_SUFFIX}"`);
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
  let up = false, dir = "";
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

  it("앞선 되살리기가 표시한 기록이라도 되살린 DB 에 표시 없는 원래 기록이 있으면(그 입력이 살아 있음) 사라졌다고 또 넣지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const rec = (title: string) => ["2026-12-20 15:00:00", "u1", "홍", "line", "수정", 1, null, title, null];
    const long = "가".repeat(255);
    expect((await roundTrip([rec(`${RESTORE_LOST_MARK}실행가`)], [rec("실행가")])).map((r) => r.title)).toEqual(["실행가"]);
    expect((await roundTrip([rec((RESTORE_LOST_MARK + long).slice(0, 255))], [rec(long)])).map((r) => r.title)).toEqual([long]);
    expect((await roundTrip([rec("실행가")], [rec(`${RESTORE_LOST_MARK}실행가`)])).map((r) => r.title)).toEqual([`${RESTORE_LOST_MARK}실행가`]);
  });

  it("기록이 하나도 없어도 파일이 생기고(표시 줄) 아무것도 넣지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await roundTrip([], [])).toEqual([]);
  });
});

describe("되살릴 때 메일 보내는 곳은 지금 것 그대로 (로컬 DB)", () => {
  const LIVE = "__t_restore_set_live", BACK = "__t_restore_set_back", TMP = "__t_restore_set_tmp";
  const shell = (fn: string) => spawnSync("bash", ["-c", `. deploy/common.sh; ${fn}`], { env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8" }).stdout;
  const run = async (fn: string) => {
    for (const q of shell(fn).replaceAll("app_setting_restore_tmp", TMP).replaceAll("app_setting", BACK).split(";\n").map((x) => x.trim()).filter(Boolean)) await exec(q);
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
      await run("keep_sql");
      expect(await rows(`SHOW TABLES LIKE '${TMP.replaceAll("_", "\\_")}'`)).toEqual([]);
      return Object.fromEntries((await rows<{ k: string; v: string }>(`SELECT k, v FROM ${BACK}`)).map((r) => [r.k, r.v]));
    };
    const old = { smtpHost: "그때서버", smtpUser: "그때계정", smtpPass: "enc1:그때", mailPrefix: "그때" };
    expect(await trip({ smtpHost: "지금서버", smtpPort: "465", smtpUser: "지금계정", smtpPass: "enc1:지금", mailPrefix: "지금" }, old))
      .toEqual({ smtpHost: "지금서버", smtpPort: "465", smtpUser: "지금계정", smtpPass: "enc1:지금", mailPrefix: "그때" });
    expect(await trip({ smtpHost: "지금서버", smtpPass: "" }, old)).toEqual({ smtpHost: "지금서버", smtpPass: "", mailPrefix: "그때" });
    expect(await trip({}, old)).toEqual({ mailPrefix: "그때" });
    // 파일이 끝까지 들어오지 않았으면(표시 줄 없음) 되살린 것을 지우지 않는다
    expect(await trip({}, old, true)).toEqual(old);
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

    await exec(`DROP DATABASE \`${hold}\``);
    expect(await savesBlocked()).toBe(before);
    expect(await restoreHeld()).toBe(false);
  });
});
