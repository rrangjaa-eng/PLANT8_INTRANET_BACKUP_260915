/**
 * 전환 본체(scripts/sync-job.ts cutoverBody)를 처음부터 끝까지 돌린다.
 * 덤프 받기·지문 견주기·구버전 자료 넣기는 따로 시험이 있어(dump-guard·cutover-ref·sync-merge 등) 여기서는 바꿔 끼우고,
 * 그 뒤의 일(비밀번호·시험 자료 비우기·옛 값 정리·페이먼트 줄 다시 만들기·전환 뒤 장치·사진·대조표·기록)이 한 번에 끝나는지 본다.
 * 로컬 DB 의 옛 표를 시험용 DB 에 복사해 돌리고 끝에 지운다. DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import bcrypt from "bcryptjs";
import { dbUp } from "./dbUp";

import { connectionOptions, pool } from "@/lib/db";
import { markDump, syncDbs } from "@/lib/afterCutover";
import { isLegacyTable } from "@/lib/legacyTables";
import { CUTOVER_WIPE } from "@/lib/cutover";
import { applyAppTables } from "../scripts/dbSetup";
import { cutoverBody, finishCutoverDone, keepPartnerAccounts } from "../scripts/sync-job";

// 복사해 올 곳(로컬 DB)은 지금 설정의 DB, 시험은 새로 만든 DB 에서 (pool 은 처음 쓸 때 DB 이름을 읽는다)
const SRC = process.env.DB_NAME || "PLANT8_INTRANET";
const LIVE = "__t_cutbody";
process.env.DB_NAME = LIVE;
const names = syncDbs(LIVE);
const ALL = [names.live, names.base, names.stage, names.snapshot];
const REF = "sync/20261217T010203Z.fp.txt";

let admin: mysql.Connection | undefined;
let up = false;
const q = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await pool().query(sql, p))[0] as T[];
const add = async (sql: string, p: unknown[] = []) => ((await pool().query(sql, p))[0] as mysql.ResultSetHeader).insertId;
const one = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await q<T>(sql, p))[0];

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  // 옛 덤프에는 빈 날짜(0000-00-00)가 있다. 덤프를 올릴 때처럼 받아 두고, 전환 본체가 NULL 로 바꾸는지 본다
  await admin.query("SET SESSION sql_mode = ''");
  for (const d of ALL) await admin.query(`DROP DATABASE IF EXISTS \`${d}\``);
  for (const d of [names.live, names.base, names.stage]) await admin.query(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
  // 옛 표: 운영 DB(live)와 「전환에 쓴 예전 인트라넷 자료」(stage)에 같은 모습으로
  const [t] = await admin.query("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [SRC]);
  for (const { n } of t as { n: string }[]) {
    if (!isLegacyTable(n)) continue;
    for (const d of [names.live, names.stage]) {
      await admin.query(`CREATE TABLE \`${d}\`.\`${n}\` LIKE \`${SRC}\`.\`${n}\``);
      await admin.query(`INSERT INTO \`${d}\`.\`${n}\` SELECT * FROM \`${SRC}\`.\`${n}\``);
    }
  }
  await admin.query(`CREATE TABLE \`${names.base}\`.fone_partners LIKE \`${SRC}\`.fone_partners`);
  await admin.query(`INSERT INTO \`${names.base}\`.fone_partners SELECT * FROM \`${SRC}\`.fone_partners`);
  await applyAppTables(() => undefined);
});
afterAll(async () => {
  if (up) for (const d of ALL) await admin!.query(`DROP DATABASE IF EXISTS \`${d}\``);
  await admin?.end();
  await pool().end();
});

describe("전환 본체", () => {
  it("업체 계좌를 되살린 뒤에 멈추면, 다시 할 때 쓸 떠 둔 계좌와 지난 기준이 남아 있다", async (ctx) => {
    if (!up) return ctx.skip();
    await q("INSERT INTO fone_partners (company, account_number) VALUES ('__cb_partner', '국민 1 가')");
    const num = (await one<{ num: number }>("SELECT num FROM fone_partners WHERE company = '__cb_partner'"))!.num;
    await q("INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at) VALUES (?, '국민', '1', '가', '국민 1 가', 1, '', NOW())", [num]);
    await keepPartnerAccounts(names.base, false);
    await q("RENAME TABLE app_cate_off TO __cb_cate_off"); // 계좌 되살리기 바로 뒤 단계(없어진 분류 표시 치우기)에서 멈추게
    try {
      await expect(cutoverBody({ database: LIVE, ref: REF, names }, {
        cafe24: async () => ({ state: "ok", mismatch: null }),
      })).rejects.toThrow(/app_cate_off/);
    } finally {
      await q("RENAME TABLE __cb_cate_off TO app_cate_off");
    }
    expect((await q("SELECT 1 x FROM app_partner_account_keep WHERE partner_num = ?", [num])).length).toBe(1);
    expect((await q("SELECT 1 x FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'fone_partners'", [names.base])).length).toBe(1);
    await q("DELETE FROM fone_partners WHERE num = ?", [num]);
  });

  it("비밀번호·시험 자료·옛 값·페이먼트 줄·전환 뒤 장치·사진·대조표·기록을 한 번에 끝낸다", async (ctx) => {
    if (!up) return ctx.skip();
    // 시험 기간의 모습: 예약된 전환, 시험 입력(회계 원장 대조표), 비어 버린 페이먼트 줄 표
    await q("INSERT INTO app_cutover (id, status) VALUES (1, 'running') ON DUPLICATE KEY UPDATE status = 'running'");
    await q("INSERT IGNORE INTO app_sync_state (id) VALUES (1)");
    await q("INSERT INTO app_ledger (pro_num, year, sales, by_id, updated_at) SELECT pro_num, 2026, 1000, 'tester', NOW() FROM fone_project ORDER BY pro_num LIMIT 1");
    await q("DELETE FROM app_payment_line");
    // 직원 비밀번호 세 갈래
    //   new_one: 예전 인트라넷에만 있는 새 직원(해시 없음) → 예전 비밀번호로 해시를 만든다
    //   kept:    이 시스템에서 바꾼 직원(지문 = 덤프 값) → 이 시스템의 해시를 둔다
    //   changed: 마지막 가져오기 뒤 예전 인트라넷에서 바꾼 직원(지문 ≠ 덤프 값) → 새 값으로 맞춘다
    const member = (id: string, pass: string) =>
      q("INSERT INTO fone_member (neo_id, neo_name, neo_pass, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, ?, '기획실', '기획1팀', '', 1)", [id, id, pass]);
    await member("__cb_new", "dump-pass-1");
    await member("__cb_kept", "dump-pass-2");
    await member("__cb_changed", "changed-in-old");
    await q("INSERT INTO app_member_auth (neo_id, pass_hash, updated_at) VALUES (?, ?, NOW()), (?, ?, NOW())",
      ["__cb_kept", await bcrypt.hash("set-here-2", 4), "__cb_changed", await bcrypt.hash("set-here-3", 4)]);
    await q("INSERT INTO app_cutover_pass (neo_id, pass_sha) VALUES ('__cb_kept', SHA2('dump-pass-2', 256)), ('__cb_changed', SHA2('before-change', 256))");
    //   both: 마지막 가져오기 뒤 양쪽에서 바꾼 직원 → 이 시스템의 것을 둔다
    //   redo: 멈춘 앞 시도가 예전 값(redo-1)으로 맞춘 뒤 예전 쪽에서 또 바꾼 직원 → 직원이 이 시스템에서 바꾼 것이 아니므로 예전 새 값으로 맞춘다
    await member("__cb_both", "both-old-1");
    await member("__cb_redo", "redo-2");
    await q("INSERT INTO app_member_auth (neo_id, pass_hash, updated_at) VALUES (?, ?, NOW()), (?, ?, NOW())",
      ["__cb_both", await bcrypt.hash("both-mine", 4), "__cb_redo", await bcrypt.hash("redo-1", 4)]);
    await q("INSERT INTO app_cutover_pass (neo_id, pass_sha) VALUES ('__cb_both', SHA2('both-old-0', 256)), ('__cb_redo', SHA2('redo-1', 256))");
    await q(`CREATE TABLE \`${names.base}\`.fone_member AS SELECT * FROM fone_member WHERE neo_id IN ('__cb_both', '__cb_redo')`);
    await q(`UPDATE \`${names.base}\`.fone_member SET neo_pass = IF(neo_id = '__cb_both', 'both-old-0', 'redo-0')`);
    await markDump(names.base, "sync/20261216T010203Z.fp.txt");

    // 시험 기간에 지웠던 프로젝트: 예전 자료로 바꾼 뒤라 표에는 되살아나 있고, 지운 기록만 남아 있다.
    // 하나는 cafe24 자료를 다시 넣을 때 되살아난다. 행사일 없는 것도 똑같다(사용자 결정 2026-12-29)
    const back = (await q<{ pro_num: number }>("SELECT pro_num FROM fone_project ORDER BY pro_num LIMIT 2")).map((x) => x.pro_num);
    back.push(await add("INSERT INTO fone_project (project_name) VALUES ('[26999] 행사일 없이 저장')"));
    const cafe = await add("INSERT INTO fone_project (project_name) VALUES ('[26998] cafe24 프로젝트')");
    await q("INSERT INTO app_project_gone (pro_num, project_name, noted_at) SELECT pro_num, project_name, NOW() FROM fone_project WHERE pro_num IN (?)", [[...back, cafe]]);
    await q("DELETE FROM fone_project WHERE pro_num = ?", [cafe]);
    const before = Number((await one<{ n: number }>("SELECT COUNT(*) n FROM fone_project"))!.n);

    const called: string[] = [];
    const msg = await cutoverBody({ database: LIVE, ref: REF, names }, {
      cafe24: async () => {
        called.push("cafe24");
        await q("INSERT INTO fone_project (pro_num, project_name) VALUES (?, 'cafe24 프로젝트')", [cafe]);
        return { state: "ok", mismatch: null };
      },
    });

    expect(called).toEqual(["cafe24"]);
    expect(msg).toMatch(/^2026\.12\.17 10:02 \(한국 시간\) 시점의 예전 인트라넷 자료/);
    expect(msg).toMatch(/30일 동안 예전 인트라넷에 입력이 들어오는지만 살핍니다/);

    // 지웠던 프로젝트가 모두 있고, 지운 기록은 비었다. 다시 지웠다는 말도 하지 않는다
    expect(await q("SELECT pro_num FROM fone_project WHERE pro_num IN (?)", [[...back, cafe]])).toHaveLength(4);
    expect(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM fone_project"))!.n)).toBe(before + 1);
    expect(await q("SELECT pro_num FROM app_project_gone")).toEqual([]);
    expect(msg).not.toMatch(/지웠|삭제했/);

    // 빈 날짜(0000-00-00)는 NULL 로
    const [{ z }] = await q<{ z: number }>("SELECT COUNT(*) z FROM fone_project WHERE CAST(project_edate AS CHAR) LIKE '0000%'");
    expect(Number(z)).toBe(0);

    // 비밀번호
    const hash = async (id: string) => (await one<{ h: string }>("SELECT pass_hash h FROM app_member_auth WHERE neo_id = ?", [id]))!.h;
    expect(await bcrypt.compare("dump-pass-1", await hash("__cb_new"))).toBe(true);
    expect(await bcrypt.compare("set-here-2", await hash("__cb_kept"))).toBe(true);
    expect(await bcrypt.compare("changed-in-old", await hash("__cb_changed"))).toBe(true);
    expect(await bcrypt.compare("both-mine", await hash("__cb_both"))).toBe(true);
    expect(await bcrypt.compare("redo-2", await hash("__cb_redo"))).toBe(true);
    // 해시가 생긴 직원의 옛 글자 비밀번호는 비운다
    expect(await one("SELECT neo_id FROM fone_member m JOIN app_member_auth a USING (neo_id) WHERE m.neo_pass <> ''")).toBeUndefined();

    // 시험 자료 비우기·지난 기준 지우기
    // (페이먼트에 묶은 견적 줄 표는 비운 뒤 옛 칸에서 다시 만들므로 아래에서 따로 본다)
    const left = [];
    for (const { table, where } of CUTOVER_WIPE)
      if (table !== "app_payment_line" && (await one(`SELECT 1 x FROM \`${table}\`${where ? ` WHERE ${where}` : ""} LIMIT 1`))) left.push(table);
    expect(left).toEqual([]);
    // 다시 할 때 업체 계좌를 가리는 데 쓰는 지난 기준은 「완료」로 적을 때까지 남고, 적은 뒤 지운다
    const dbs = async () => (await q<{ d: string }>("SELECT SCHEMA_NAME d FROM information_schema.SCHEMATA")).map((x) => x.d);
    expect(await dbs()).toContain(names.base);
    // 순서: 「완료」로 적은 뒤에 가져오기 기록을 적는다. 그 기록이 실패해도 완료는 그대로고 지난 기준은 지운다
    const status = async () => (await one<{ status: string }>("SELECT status FROM app_cutover WHERE id = 1"))!.status;
    let at = "";
    await finishCutoverDone(msg, names.base, async () => { at = await status(); throw new Error("시험"); });
    expect([at, await status()]).toEqual(["done", "done"]);
    expect(await dbs()).not.toContain(names.base);
    expect(await q("SELECT 1 FROM app_partner_account_keep LIMIT 1")).toEqual([]);

    // 페이먼트에 묶은 견적 줄을 옛 칸에서 다시 만들고, 전환 뒤 장치(중복 막기·연결)를 걸었다
    const [{ n: src }] = await q<{ n: number }>(`SELECT COUNT(*) n FROM \`${SRC}\`.app_payment_line`);
    if (src > 0) expect(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_payment_line"))!.n)).toBeGreaterThan(0);
    const cons = await q("SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = ? AND CONSTRAINT_TYPE IN ('UNIQUE', 'FOREIGN KEY')", [LIVE]);
    expect(cons.length).toBeGreaterThan(0);

    // 전환 직후 사진(옛 표 모두)과 대조표·전환 기록
    const legacy = async (d: string) => (await q<{ n: string }>("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ?", [d])).map((x) => x.n).filter(isLegacyTable).sort();
    expect(await legacy(names.snapshot)).toEqual(await legacy(LIVE));
    expect(Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM \`${names.snapshot}\`.fone_member WHERE neo_id LIKE '\\_\\_cb\\_%'`))!.n)).toBe(5);
    const cut = (await one<{ dump_ref: string; snapshot_at: string | null; report: string | null }>("SELECT dump_ref, snapshot_at, report FROM app_cutover WHERE id = 1"))!;
    expect(cut.dump_ref).toBe(REF);
    expect(cut.snapshot_at).toBeTruthy();
    expect(JSON.parse(cut.report ?? "null")).toBeTruthy();
    const audit = await one<{ title: string; detail: string }>("SELECT title, detail FROM app_audit_log WHERE actor_id = 'system' ORDER BY id DESC LIMIT 1");
    expect(audit?.title).toBe("전환 실행: 이 기록보다 앞선 기록은 시험 기간의 것");
    expect(JSON.parse(audit!.detail).note).toBe(msg);
  });

  it("구버전 자료 확인표가 어긋나면 끝남으로 치지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const called: string[] = [];
    await expect(cutoverBody({ database: LIVE, ref: REF, names }, {
      cafe24: async () => (called.push("cafe24"), { state: "ok", mismatch: "cafe24 인트라넷 자료 확인 불일치: 페이먼트 기대 3 실제 2" }),
    })).rejects.toThrow(/cafe24 인트라넷 자료 확인 불일치/);
    expect(called).toEqual(["cafe24"]);
    await expect(cutoverBody({ database: LIVE, ref: REF, names }, {
      cafe24: async () => ({ state: "none" }),
    })).rejects.toThrow(/cafe24 인트라넷\(2025·2026\) 자료를 넣지 못했습니다/);
    expect(called).toEqual(["cafe24"]);
  });
});
