/**
 * DB 되살리기 동안 저장 막기(src/lib/restoreHold.ts).
 *  - 표시 DB 이름 규칙이 restore-db.sh 가 쓰는 deploy/common.sh HOLD_DB 와 같다.
 *  - 표시 DB 가 있으면 웹 저장 검사(savesBlocked)가 안내를 돌려주고 가져오기 작업은 그 회차를 건너뛴다. 없으면 막지 않는다.
 *  - 표시를 운영 DB 밖에 둔다(되살리기가 운영 DB 를 지우고 다시 만들어도 남게).
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool, rows } from "@/lib/db";
import { savesBlocked } from "@/lib/cutover";
import { HOLD_SUFFIX, RESTORE_HOLD_MSG, RESTORE_LOST_MARK, restoreHeld } from "@/lib/restoreHold";
import { VIEW_ACTION } from "@/lib/audit";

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
  it("운영 DB 를 지우기 전에 그 시각 뒤 변경 기록을 받고, 들여온 뒤 다시 넣는다", () => {
    const exp = sh.indexOf('gcloud sql export csv "$INSTANCE" "$LOST"'), drop = sh.indexOf('databases delete "$DB"');
    const imp = sh.indexOf('gcloud sql import sql "$INSTANCE"'), back = sh.indexOf('gcloud sql import csv "$INSTANCE" "$LOST"');
    expect(exp).toBeGreaterThan(0);
    expect(drop).toBeGreaterThan(exp);
    expect(back).toBeGreaterThan(imp);
    // 저장한 일만 표시를 붙이는 조건이 변경 기록의 열람 이름과 같다
    expect(sh).toContain(`action = '${VIEW_ACTION}'`);
  });
});

describe("되살리기 변경 기록 내보내기·들여오기 (로컬 DB)", () => {
  const sh = read("deploy/restore-db.sh");
  const cols = /LOST_COLS="([^"]+)"/.exec(sh)![1];
  const title = /LOST_TITLE="([^"]+)"/.exec(sh)![1].replace("${LOST_MARK}", RESTORE_LOST_MARK);
  // 스크립트가 gcloud 에 주는 칸 규칙(16진수)을 MySQL 이 받는 글자로
  const opt = (k: string) => String.fromCharCode(parseInt(new RegExp(`--${k}=([0-9A-F]{2})`).exec(sh)![1], 16));
  const sqlChar = (c: string) => (c === "\\" ? "\\\\" : c === "\n" ? "\\n" : c === "'" ? "\\'" : c);
  const rule = `FIELDS TERMINATED BY '${sqlChar(opt("fields-terminated-by"))}' OPTIONALLY ENCLOSED BY '${sqlChar(opt("quote"))}' ESCAPED BY '${sqlChar(opt("escape"))}' LINES TERMINATED BY '${sqlChar(opt("lines-terminated-by"))}'`;
  let up = false, dir = "";
  const T = "__t_restore_lost";
  beforeAll(async () => {
    up = await dbUp();
    if (up) dir = (await one<{ d: string | null }>("SELECT @@secure_file_priv d"))?.d ?? "";
  });
  afterAll(async () => {
    if (up) await exec(`DROP TABLE IF EXISTS ${T}`);
  });

  it("칸 목록이 변경 기록 표의 칸(번호 빼고)과 같다", async (ctx) => {
    if (!up) return ctx.skip();
    const real = (await one<{ c: string }>(
      "SELECT GROUP_CONCAT(COLUMN_NAME ORDER BY ORDINAL_POSITION) c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'app_audit_log' AND COLUMN_NAME <> 'id'",
    ))!.c;
    expect(cols).toBe(real);
  });

  it("따옴표·쉼표·줄바꿈·역슬래시·빈 값이 그대로 돌아오고, 저장한 일에만 표시가 붙는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(dir, "secure_file_priv 가 비어 있으면 파일 시험을 할 수 없다").not.toBe("");
    const file = path.posix.join(dir, `restore-lost-${process.pid}-${Date.now()}.csv`);
    await exec(`DROP TABLE IF EXISTS ${T}`);
    await exec(`CREATE TABLE ${T} LIKE app_audit_log`);
    const detail = JSON.stringify({ values: { memo: '줄\n바꿈 "따옴표", 역\\슬래시' } });
    await exec(`INSERT INTO ${T} (${cols}) VALUES ('2026-12-20 15:01:00','u1','홍길동','line','수정',5,NULL,'제목 "a", b',?), ('2026-12-20 15:02:00','u2',NULL,'login','로그인',NULL,NULL,'로그인',NULL), ('2026-12-20 15:03:00','u3','김','partner',?,7,NULL,'업체',NULL), ('2026-12-20 14:00:00','u4','이','line','수정',1,NULL,'그 앞',NULL)`, [detail, VIEW_ACTION]);
    await exec(`SELECT ${cols.replace("title", title)} FROM ${T} WHERE created_at > '2026-12-20 15:00:00' ORDER BY id INTO OUTFILE '${file}' CHARACTER SET 'utf8mb4' ${rule}`);
    await exec(`DELETE FROM ${T}`);
    await exec(`LOAD DATA INFILE '${file}' INTO TABLE ${T} CHARACTER SET 'utf8mb4' ${rule} (${cols})`);
    const back = await rows<{ actor_name: string | null; title: string; detail: string | null; target_num: number | null; pro_num: number | null }>(`SELECT actor_name, title, detail, target_num, pro_num FROM ${T} ORDER BY created_at`);
    expect(back).toEqual([
      { actor_name: "홍길동", title: `${RESTORE_LOST_MARK}제목 "a", b`, detail, target_num: 5, pro_num: null },
      { actor_name: null, title: "로그인", detail: null, target_num: null, pro_num: null },
      { actor_name: "김", title: "업체", detail: null, target_num: 7, pro_num: null },
    ]);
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
