/**
 * 전환 때 업체 계좌(scripts/sync-job.ts keepPartnerNames·tidyPartnerInfo).
 * 시험용 DB 두 개(지금 DB·지난 가져오기 기준)를 만들어 돌리고 끝에 지운다. DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import mysql from "mysql2/promise";
import { dbUp } from "./dbUp";
const LIVE = "__t_cut_live";
const BASE = "__t_cut_base";
process.env.DB_NAME = LIVE;

import type { PoolConnection } from "mysql2/promise";
import { connectionOptions, pool } from "@/lib/db";
import { createTableSql } from "@/lib/schema";
import { CUTOVER_WIPE, wipeSql } from "@/lib/cutover";
import { syncPartnerAccounts } from "@/lib/repo/accounts";
import { clearPartnerKeep, finishCutoverDone, keepPartnerNames, tidyPartnerInfo, clearPasswordNotes, notePasswordApplied, notePasswordsBefore, notePasswordsMissing, passwordsChangedSince } from "../scripts/sync-job";

let c: PoolConnection | undefined;
let up = false;
const run = (sql: string, p: unknown[] = []) => c!.query(sql, p);

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  const admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  for (const d of [LIVE, BASE]) {
    await admin.query(`DROP DATABASE IF EXISTS \`${d}\``);
    await admin.query(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
  }
  await admin.end();
  c = await pool().getConnection();
});
afterAll(async () => {
  if (up) for (const d of [LIVE, BASE]) await run(`DROP DATABASE IF EXISTS \`${d}\``);
  c?.release();
  await pool().end();
});

describe("전환 때 업체", () => {
  it("은행·계좌번호·예금주는 새 인트라넷에서 고친 것도 비우고 예전 인트라넷 계좌로 다시 나눈다. 사업자등록번호·사용 중지는 같은 업체에만 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const d of [LIVE, BASE]) await run(`CREATE TABLE \`${d}\`.fone_partners (num INT PRIMARY KEY, company VARCHAR(100), account_number VARCHAR(100))`);
    for (const x of ["app_partner_account", "app_partner_account_keep", "app_partner_info"]) await run(createTableSql(x, LIVE));
    await run(`INSERT INTO \`${BASE}\`.fone_partners VALUES (1,'가','국민은행 111-11-111111 가'),(2,'나','신한은행 222-22-222222 나'),(5,'바','제일은행 666-66-666666 바'),(6,'아','')`);
    // 지금 DB: 1·5·6은 새 인트라넷에서 계좌를 고침(6은 업체 이름도), 2는 그대로, 7·1000001은 새 인트라넷에서 만든 업체
    await run(`INSERT INTO \`${LIVE}\`.fone_partners VALUES (1,'가','농협 999 가'),(2,'나','신한은행 222-22-222222 나'),(5,'바','씨티 123 바'),(6,'아 새이름','농협 601 아'),(7,'시험 업체',''),(1000001,'라','하나 555 라')`);
    await run(`INSERT INTO \`${LIVE}\`.app_partner_account VALUES
      (1,'농협','999','가','농협 999 가',1,'',NOW()),(2,'신한은행','222-22-222222','사람이 고친 예금주','신한은행 222-22-222222 나',1,'',NOW()),(5,'씨티','123','바','씨티 123 바',1,'',NOW()),
      (6,'농협','601','아','농협 601 아',1,'',NOW()),(1000001,'하나','555','라','하나 555 라',1,'',NOW())`);
    await run(`INSERT INTO \`${LIVE}\`.app_partner_info (partner_num, biz_no, off_at, updated_at) VALUES
      (1,'1234567891',NULL,NOW()),(5,'2208162517',NULL,NOW()),(6,'',NOW(),NOW()),(7,'1018192937',NULL,NOW()),(1000001,'',NOW(),NOW())`);

    await keepPartnerNames(BASE, false);
    // 통째로 바꾸기: 5번은 지워졌다가 다른 업체가 같은 번호를 받았고, 1000001은 cafe24 자료로 다시 들어온다
    await run(`DELETE FROM \`${LIVE}\`.fone_partners`);
    await run(`INSERT INTO \`${LIVE}\`.fone_partners VALUES (1,'가','국민은행 111-11-111111 가'),(2,'나','기업은행 777-77-777777 나'),(5,'다른 업체','수협은행 321-32-321321 사'),(6,'아',''),(1000001,'라','하나은행 555-55-555555 라')`);
    // 앞선 전환이 여기서 멈춰 다시 하더라도 처음 적은 이름을 쓴다: 다시 적으면 5가 같은 업체로 보인다
    await keepPartnerNames(BASE, true);
    await run(wipeSql(CUTOVER_WIPE.find((x) => x.table === "app_partner_account")!));
    await tidyPartnerInfo();
    await syncPartnerAccounts();

    const [acc] = await run(`SELECT partner_num n, bank, account_no a, holder h FROM \`${LIVE}\`.app_partner_account WHERE raw <> '' ORDER BY partner_num`);
    expect(acc).toEqual([
      { n: 1, bank: "KB국민은행", a: "111-11-111111", h: "가" },
      { n: 2, bank: "IBK기업은행", a: "777-77-777777", h: "나" },
      { n: 5, bank: "수협은행", a: "321-32-321321", h: "사" },
      { n: 1000001, bank: "하나은행", a: "555-55-555555", h: "라" },
    ]);
    const [p] = await run(`SELECT account_number a FROM \`${LIVE}\`.fone_partners WHERE num IN (1, 6) ORDER BY num`);
    expect(p).toEqual([{ a: "국민은행 111-11-111111 가" }, { a: "" }]); // 예전 칸에도 새 인트라넷에서 고친 계좌를 되쓰지 않는다
    const [info] = await run(`SELECT partner_num n, biz_no b, off_at IS NOT NULL off FROM \`${LIVE}\`.app_partner_info ORDER BY partner_num`);
    expect(info).toEqual([
      { n: 1, b: "1234567891", off: 0 },
      { n: 6, b: "", off: 1 }, // 새 인트라넷에서 이름도 고쳤지만 덤프 이름이 지난 기준 이름과 같아 같은 업체로 본다
      { n: 1000001, b: "", off: 1 },
    ]);
  });
  it("완료로 적은 뒤에만 적어 둔 업체 이름과 지난 기준을 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    // app_cutover 표가 없어 「완료」를 적지 못하면 아무것도 지우지 않는다
    await run(`DROP TABLE IF EXISTS \`${LIVE}\`.app_cutover`);
    await expect(finishCutoverDone("끝", BASE)).rejects.toThrow();
    const names = async () => (await run(`SELECT com_name c, has_base h FROM \`${LIVE}\`.app_partner_info ORDER BY partner_num`))[0];
    expect(await names()).toEqual([{ c: "가", h: 1 }, { c: "아 새이름", h: 1 }, { c: "라", h: 0 }]);
    await expect(run(`SELECT 1 FROM \`${BASE}\`.fone_partners`)).resolves.toBeTruthy();
    // 12-31 전 버전이 떠 둔 계좌 사본이 남아 있으면 함께 비운다
    await run(`INSERT INTO \`${LIVE}\`.app_partner_account_keep (partner_num, bank, account_no, holder, sure, note, updated_at) VALUES (1, '국민', '1', '가', 1, '', NOW())`);
    await clearPartnerKeep();
    expect(await names()).toEqual([1, 2, 3].map(() => ({ c: null, h: 0 })));
    expect((await run(`SELECT 1 FROM \`${LIVE}\`.app_partner_account_keep`))[0]).toEqual([]);
  });
});

describe("전환은 예약 화면에 보인 그 자료로만 한다 (예전 서버는 바꾸지 않음)", () => {
  const dump = (dir: string, s: string) => [`${dir}${s}.sql.gz`, `${dir}${s}.fp.txt`];
  const A = "sync/20261216T034500Z.fp.txt";
  const B = "sync/20261216T041500Z.fp.txt";
  it("덤프 목록: sync/ 와 keep/ 를 같은 이름으로 묶고, 두 파일이 다 있는 것만 본다", async () => {
    const { dumpsFrom } = await import("../scripts/sync-job");
    const d = dumpsFrom([...dump("sync/", "20261216T041500Z"), "sync/20261216T050000Z.sql.gz"], dump("keep/", "20261216T034500Z"));
    expect([...d.all.keys()].sort()).toEqual([A, B]);
    expect(d.all.get(A)).toEqual({ fp: "keep/20261216T034500Z.fp.txt", dump: "keep/20261216T034500Z.sql.gz" });
    expect(d.latest).toBe(B); // 지문 없는 05:00 덤프는 아직 올라오는 중이라 보지 않는다
    // 같은 덤프가 두 곳에 있으면 sync/ 것을 쓴다
    const both = dumpsFrom(dump("sync/", "20261216T034500Z"), dump("keep/", "20261216T034500Z"));
    expect(both.all.get(A)?.dump).toBe("sync/20261216T034500Z.sql.gz");
  });
  it("예약한 자료가 가장 새 것이고 버킷(sync/ 나 keep/)에 있으면 그것으로 시작한다", async () => {
    const { cutoverPick, dumpsFrom } = await import("../scripts/sync-job");
    // 예전 인트라넷이 며칠 바뀌지 않아 sync/ 가 비어도 keep/ 에 남긴 것으로 한다
    expect(cutoverPick(A, dumpsFrom([], dump("keep/", "20261216T034500Z")))).toEqual({ go: true, ref: A });
    expect(cutoverPick(A, dumpsFrom(dump("sync/", "20261216T034500Z"), []))).toEqual({ go: true, ref: A });
  });
  it("예약 뒤 더 새 자료가 올라왔으면(예전 인트라넷 입력이 안 멈춤) 아무것도 바꾸지 않고 실패", async () => {
    const { cutoverPick, dumpsFrom } = await import("../scripts/sync-job");
    const p = cutoverPick(A, dumpsFrom(dump("sync/", "20261216T041500Z"), dump("keep/", "20261216T034500Z")));
    expect(p.go).toBe(false);
    if (!p.go) expect(p.msg).toContain("2026.12.16 13:15");
  });
  it("예약한 자료 파일이 없거나 예약에 자료가 적혀 있지 않으면 실패", async () => {
    const { cutoverPick, dumpsFrom } = await import("../scripts/sync-job");
    expect(cutoverPick(A, dumpsFrom([], [])).go).toBe(false);
    expect(cutoverPick(null, dumpsFrom(dump("sync/", "20261216T034500Z"), [])).go).toBe(false);
  });
  it("덤프 시각은 한국 시간으로 보인다", async () => {
    const { dumpWhen, dumpTimeKst } = await import("@/lib/syncDump");
    expect(dumpWhen(A)).toBe("2026.12.16 12:45 (한국 시간)");
    expect(dumpTimeKst("sync/20261216T151500Z.fp.txt")).toBe("2026-12-17 00:15:00");
    expect(dumpTimeKst("sync/x.fp.txt")).toBeNull();
  });
});
describe("전환 비밀번호 비교 기준 (코덱스 검토 12-17)", () => {
  it("비밀번호 칸을 비운 뒤 멈춘 전환을 새 덤프로 다시 해도, 그 사이 예전 인트라넷에서 바꾼 비밀번호를 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    await run(`DROP TABLE IF EXISTS \`${LIVE}\`.fone_member`);
    await run(`CREATE TABLE \`${LIVE}\`.fone_member (neo_id VARCHAR(45) PRIMARY KEY, neo_pass VARCHAR(100))`);
    await run(createTableSql("app_cutover_pass", LIVE));
    // 처음 시도: 덤프 A 앞의 값을 적는다
    await run(`INSERT INTO \`${LIVE}\`.fone_member VALUES ('kim','a1'),('lee','b1'),('park','')`);
    await notePasswordsBefore(false);
    // 덤프 A로 바꾸고 칸을 비운 뒤 멈춤 → 그 사이 예전 인트라넷에서 kim 이 비밀번호를 바꿈 → 덤프 B로 다시 함
    await run(`UPDATE \`${LIVE}\`.fone_member SET neo_pass = ''`);
    await notePasswordsBefore(true); // 다시 할 때는 적은 것을 그대로 둔다
    await run(`UPDATE \`${LIVE}\`.fone_member SET neo_pass = CASE neo_id WHEN 'kim' THEN 'a2' WHEN 'lee' THEN 'b1' ELSE 'c1' END`);
    expect(await passwordsChangedSince()).toEqual([{ neo_id: "kim", neo_pass: "a2" }]);
  });

  it("다시 할 때 견주는 값은 앞 회차가 맞춘 값이다: 새로 생긴 직원의 변경, 원래 값으로 되돌린 변경도 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    await run(`DELETE FROM \`${LIVE}\`.fone_member`);
    await run(`INSERT INTO \`${LIVE}\`.fone_member VALUES ('kim','a')`);
    await notePasswordsBefore(false);
    // 덤프 A: kim 이 b 로 바꿈, choi 가 새로 생김(c) → 새 직원 채우고, kim 을 맞춘 뒤 칸을 비우고 멈춤
    await run(`UPDATE \`${LIVE}\`.fone_member SET neo_pass = 'b'`);
    await run(`INSERT INTO \`${LIVE}\`.fone_member VALUES ('choi','c')`);
    await notePasswordsMissing();
    expect(await passwordsChangedSince()).toEqual([{ neo_id: "kim", neo_pass: "b" }]);
    await notePasswordApplied("kim", "b");
    await run(`UPDATE \`${LIVE}\`.fone_member SET neo_pass = ''`);
    // 덤프 B: kim 은 원래 값 a 로 되돌림, choi 는 d 로 바꿈 → 둘 다 맞춰야 한다
    await notePasswordsBefore(true);
    await run(`UPDATE \`${LIVE}\`.fone_member SET neo_pass = IF(neo_id = 'kim', 'a', 'd')`);
    await notePasswordsMissing();
    expect(await passwordsChangedSince()).toEqual([{ neo_id: "choi", neo_pass: "d" }, { neo_id: "kim", neo_pass: "a" }]);
  });

  it("처음 시도가 기준을 적기 전에 끊겼어도, 다시 할 때 마지막으로 가져온 값으로 채워 바뀐 비밀번호를 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    await run(`DELETE FROM \`${LIVE}\`.fone_member`);
    await clearPasswordNotes();
    await run(`INSERT INTO \`${LIVE}\`.fone_member VALUES ('kim','a')`);
    await notePasswordsBefore(true); // 멈춘 전환을 다시 함(기준이 비어 있음)
    await run(`UPDATE \`${LIVE}\`.fone_member SET neo_pass = 'b'`); // 새 덤프
    expect(await passwordsChangedSince()).toEqual([{ neo_id: "kim", neo_pass: "b" }]);
  });
});
