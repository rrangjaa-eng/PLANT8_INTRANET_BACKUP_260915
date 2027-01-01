/**
 * 바뀐 것만 가져오기(scripts/syncMerge.ts). 로컬 MySQL에 시험용 DB 세 개를 만들어 돌리고 끝에 지운다.
 * DB에 닿지 않거나 DB를 만들 권한이 없으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";

import type { PoolConnection } from "mysql2/promise";
import { pool } from "@/lib/db";
import { SYSTEM_ACTOR } from "@/lib/audit";
import { createTableSql, schemaFiles } from "@/lib/schema";
import { accountEdited } from "@/lib/repo/paymentSigns";
import { clearFalseDuplicates, decodeOldEntities, ensureIdBands, mergeAws, NATIVE_ID_START, promoteStage, renumberImported, zeroDatesToNull } from "../scripts/syncMerge";

const names = { live: "__t_sync_live", base: "__t_sync_base", stage: "__t_sync_new" };
let c: PoolConnection | undefined;
let up = false;
const run = (sql: string, p: unknown[] = []) => c!.query(sql, p);
const all = async <T>(sql: string) => (await c!.query(sql))[0] as unknown as T[];

/** live DB의 app_ 표. 운영에서는 가져오기 작업이 시작할 때 sql/ 마이그레이션으로 만들어 둔다 */
async function appTables(d: string) {
  for (const x of ["app_sync_log", "app_project_gone", "app_cafe24_row", "app_sync_take", "app_approval_log"]) await run(createTableSql(x, d));
}

const DDL = `(num INT NOT NULL AUTO_INCREMENT PRIMARY KEY, name VARCHAR(50), money INT, memo VARCHAR(50), d DATE) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;
async function fresh() {
  for (const d of Object.values(names)) {
    await run(`DROP DATABASE IF EXISTS \`${d}\``);
    await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
    await run(`CREATE TABLE \`${d}\`.item ${DDL}`);
    await run(`INSERT INTO \`${d}\`.item (num, name, money, memo) VALUES (1,'가',100,'a'),(2,'나',200,'b'),(3,'다',300,'c'),(4,'라',400,'d')`);
  }
  await appTables(names.live);
}

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  c = await pool().getConnection();
  await run(`CREATE DATABASE IF NOT EXISTS \`${names.live}\``);
});
afterAll(async () => {
  if (up) for (const d of Object.values(names)) await run(`DROP DATABASE IF EXISTS \`${d}\``);
  c?.release();
});

describe("리저브 장부가 가리키는 클라이언트", () => {
  it("예전 인트라넷에서 지워져도 리저브 계산서가 가리키면 지우지 않고 적어 둔다(화면 삭제 막기와 같은 규칙)", async (ctx) => {
    if (!up) return ctx.skip();
    for (const d of Object.values(names)) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      await run(`CREATE TABLE \`${d}\`.fone_client (num INT NOT NULL AUTO_INCREMENT PRIMARY KEY, partner_name VARCHAR(50)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`);
      await run(`INSERT INTO \`${d}\`.fone_client VALUES (1,'가'),(2,'나'),(3,'다')`);
    }
    await appTables(names.live);
    await run(`CREATE TABLE \`${names.live}\`.app_reserve_bill (id INT NOT NULL PRIMARY KEY, client_num INT NOT NULL) ENGINE=InnoDB`);
    await run(`INSERT INTO \`${names.live}\`.app_reserve_bill VALUES (1, 2)`);
    await run(`DELETE FROM \`${names.stage}\`.fone_client WHERE num IN (2, 3)`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num FROM \`${names.live}\`.fone_client ORDER BY num`)).toEqual([{ num: 1 }, { num: 2 }]);
    expect(await all(`SELECT kind, pk FROM \`${names.live}\`.app_sync_log ORDER BY id`)).toEqual([{ kind: "삭제안함", pk: "2" }]);
  });
});

describe("바뀐 것만 반영", () => {
  it("추가·수정·삭제를 옮기고, 새 인트라넷 자료와 양쪽 수정은 지킨다", async (ctx) => {
    if (!up) return ctx.skip();
    await fresh();
    await ensureIdBands(c!, names.live);
    const S = `\`${names.stage}\`.item`, L = `\`${names.live}\`.item`;
    // 예전 인트라넷: 5 추가, 1 이름·금액 수정, 2 금액 수정, 3·4 삭제
    await run(`INSERT INTO ${S} (num, name, money) VALUES (5,'마',500)`);
    await run(`UPDATE ${S} SET name='가2', money=111 WHERE num=1`);
    await run(`UPDATE ${S} SET money=222 WHERE num=2`);
    await run(`DELETE FROM ${S} WHERE num IN (3,4)`);
    // 새 인트라넷: 새 줄, 1의 다른 칸 수정, 2의 같은 칸 수정, 4 수정
    await run(`INSERT INTO ${L} (name, money) VALUES ('새',900)`);
    await run(`UPDATE ${L} SET memo='새메모' WHERE num=1`);
    await run(`UPDATE ${L} SET money=999 WHERE num=2`);
    await run(`UPDATE ${L} SET memo='새에서 고침' WHERE num=4`);

    const r = await mergeAws(c!, names, { originKnown: true });
    const got = await all<{ num: number; name: string; money: number; memo: string | null }>(`SELECT num, name, money, memo FROM ${L} ORDER BY num`);
    expect(got).toEqual([
      { num: 1, name: "가2", money: 111, memo: "새메모" }, // 양쪽이 다른 칸을 고침: 둘 다 반영
      { num: 2, name: "나", money: 999, memo: "b" }, // 같은 칸: 새 인트라넷 값
      { num: 4, name: "라", money: 400, memo: "새에서 고침" }, // 예전 쪽 삭제 + 새 쪽 수정: 남김
      { num: 5, name: "마", money: 500, memo: null },
      { num: NATIVE_ID_START, name: "새", money: 900, memo: null }, // 새 인트라넷 줄은 1,000,000번부터, 그대로
    ]);
    expect({ i: r.inserted, u: r.updated, d: r.deleted, c: r.conflicts }).toEqual({ i: 1, u: 1, d: 1, c: 2 });
    const kinds = await all<{ kind: string; pk: string }>(`SELECT kind, pk FROM \`${names.live}\`.app_sync_log ORDER BY id`);
    expect(kinds).toEqual([{ kind: "삭제안함", pk: "4" }, { kind: "양쪽수정", pk: "2" }]);

    // 기준을 올린 뒤 같은 덤프가 다시 오면 아무것도 바꾸지 않는다
    await promoteStage(c!, names);
    await run(`CREATE DATABASE \`${names.stage}\``);
    await run(`CREATE TABLE ${S} LIKE \`${names.base}\`.item`);
    await run(`INSERT INTO ${S} SELECT * FROM \`${names.base}\`.item`);
    const again = await mergeAws(c!, names, { originKnown: true });
    expect({ i: again.inserted, u: again.updated, d: again.deleted, c: again.conflicts }).toEqual({ i: 0, u: 0, d: 0, c: 0 });
  });

  it("새 인트라넷에서 손대지 않았으면 예전 인트라넷과 같은 내용이 된다", async (ctx) => {
    if (!up) return ctx.skip();
    await fresh();
    const S = `\`${names.stage}\`.item`, L = `\`${names.live}\`.item`;
    await run(`UPDATE ${S} SET name='A' WHERE num=1`);
    await run(`UPDATE \`${names.base}\`.item SET name='a' WHERE num=1`);
    await run(`UPDATE ${L} SET name='a' WHERE num=1`); // 대소문자만 바뀐 것도 옮긴다
    await run(`DELETE FROM ${S} WHERE num=2`);
    await run(`INSERT INTO ${S} (num, name, money) VALUES (6,'바',600)`);
    const r = await mergeAws(c!, names, { originKnown: true });
    expect(r.differing).toBe(0);
    expect(r.missing).toBe(0);
    expect(r.conflicts).toBe(0);
    const diff = await all<{ n: number }>(
      `SELECT COUNT(*) n FROM (SELECT num, BINARY name n1, money, memo FROM ${S} UNION ALL SELECT num, BINARY name, money, memo FROM ${L}) x
       GROUP BY num, n1, money, memo HAVING COUNT(*) <> 2`,
    );
    expect(diff).toEqual([]);
  });

  it("예전 인트라넷에 칸이 새로 생겨도 새 인트라넷에서 고친 칸은 덮지 않는다 (점검)", async (ctx) => {
    if (!up) return ctx.skip();
    await fresh();
    const S = `\`${names.stage}\`.item`, L = `\`${names.live}\`.item`;
    // 예전 인트라넷에 칸 extra가 생김(새 DB에는 먼저 만들어 둔다), 1의 이름은 새 인트라넷에서 고침
    await run(`ALTER TABLE ${S} ADD COLUMN extra VARCHAR(20) NULL`);
    await run(`ALTER TABLE ${L} ADD COLUMN extra VARCHAR(20) NULL`);
    await run(`UPDATE ${S} SET extra='x'`);
    await run(`UPDATE ${S} SET money=333 WHERE num=3`);
    await run(`UPDATE ${L} SET name='가-새' WHERE num=1`);
    const r = await mergeAws(c!, names, { originKnown: true });
    const got = await all<{ num: number; name: string; money: number; extra: string | null }>(`SELECT num, name, money, extra FROM ${L} ORDER BY num`);
    expect(got).toEqual([
      { num: 1, name: "가-새", money: 100, extra: "x" }, // 고친 이름은 그대로, 새 칸은 예전 값
      { num: 2, name: "나", money: 200, extra: "x" },
      { num: 3, name: "다", money: 333, extra: "x" }, // 예전 쪽 수정은 반영
      { num: 4, name: "라", money: 400, extra: "x" },
    ]);
    const kinds = await all<{ kind: string }>(`SELECT kind FROM \`${names.live}\`.app_sync_log WHERE kind = '번호겹침'`);
    expect(kinds).toEqual([]);
    expect(r.differing).toBe(1);
  });

  it("기준 올리기는 한꺼번에 바뀐다: 옛 기준 표는 남지 않고 새 덤프 표만 있다 (점검)", async (ctx) => {
    if (!up) return ctx.skip();
    await fresh();
    await run(`CREATE TABLE \`${names.base}\`.only_old (num INT PRIMARY KEY)`);
    await run(`CREATE TABLE \`${names.stage}\`.only_new (num INT PRIMARY KEY)`);
    await promoteStage(c!, names);
    const tbls = await all<{ n: string }>(`SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${names.base}' ORDER BY n`);
    expect(tbls.map((x) => x.n)).toEqual(["item", "only_new"]);
    const dbs = await all<{ n: string }>(`SELECT SCHEMA_NAME n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME IN ('${names.stage}', '${names.base}_old')`);
    expect(dbs).toEqual([]);
    await run(`CREATE DATABASE \`${names.stage}\``); // 다른 시험이 쓰도록 되돌림
  });

  it("금액 묶음·퇴사자 삭제·대조표 있는 프로젝트·딸린 기록 정리", async (ctx) => {
    if (!up) return ctx.skip();
    const D = (d: string, x: string) => `\`${d}\`.${x}`;
    for (const d of Object.values(names)) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      await run(`CREATE TABLE ${D(d, "QUOTATION_LINE")} (num INT PRIMARY KEY, quo_price INT, quo_soo INT, quo_day INT, quo_expect INT, quo_execute INT, quo_benefit INT, quo_remark VARCHAR(50))`);
      await run(`CREATE TABLE ${D(d, "fone_member")} (neo_no INT PRIMARY KEY, neo_id VARCHAR(45), neo_pass VARCHAR(45), neo_name VARCHAR(45), enter_date DATETIME)`);
      await run(`CREATE TABLE ${D(d, "fone_project")} (pro_num INT PRIMARY KEY, project_name VARCHAR(100), project_date VARCHAR(50), project_edate DATETIME)`);
      await run(`CREATE TABLE ${D(d, "QUOTATION_PAYMENT")} (num INT PRIMARY KEY, pro_num INT, quo_num VARCHAR(255), com_name VARCHAR(45), pay_money VARCHAR(45), pay_date VARCHAR(45), pay_account VARCHAR(45), REQ_ADMIN VARCHAR(2), PAY_STATUS VARCHAR(2), REQ_MANAGER VARCHAR(2), tax VARCHAR(45) DEFAULT '부가세', REQ_CEO VARCHAR(2) INVISIBLE)`);
      await run(`INSERT INTO ${D(d, "QUOTATION_LINE")} VALUES (1,100,1,1,100,50,50,'a'),(2,100,1,1,100,50,50,'b')`);
      await run(`INSERT INTO ${D(d, "fone_member")} VALUES (1,'kim','','김','2026-01-01 00:00:00'),(2,'lee','','이','2026-01-01 00:00:00')`);
      await run(`INSERT INTO ${D(d, "fone_project")} VALUES (10,'원장 있음','2026.12.01','2026-12-01'),(11,'원장 없음','2026.12.01','2026-12-01'),(12,'이월','2026.12.01','2026-12-01')`);
      await run(`INSERT INTO ${D(d, "QUOTATION_PAYMENT")} (num, pro_num, quo_num, com_name, pay_money, pay_date, pay_account, REQ_ADMIN, PAY_STATUS, REQ_MANAGER) VALUES (20,11,'1','가','100','','신한 1 홍','Y','Y','Y'),(21,12,'2','나','100','','신한은행 110-1 홍길동','Y','Y','Y'),(22,12,'2','다','100','','국민 1 김','Y','Y','Y'),(23,12,'3','마','100','','','N','Y','N')`);
    }
    const lv = names.live;
    await appTables(lv);
    await run(`CREATE TABLE ${D(lv, "app_ledger")} (pro_num INT, year INT, PRIMARY KEY (pro_num, year))`);
    await run(`CREATE TABLE ${D(lv, "app_project_carry")} (pro_num INT PRIMARY KEY, to_year INT NULL)`);
    await run(`CREATE TABLE ${D(lv, "app_payment_due")} (pay_num INT PRIMARY KEY, due_date DATE)`);
    await run(`CREATE TABLE ${D(lv, "app_payment_account")} (pay_num INT PRIMARY KEY, bank VARCHAR(30), account_no VARCHAR(40), holder VARCHAR(100))`);
    await run(`CREATE TABLE ${D(lv, "app_member_auth")} (neo_id VARCHAR(45) PRIMARY KEY)`);
    await run(`CREATE TABLE ${D(lv, "app_payment_amount")} (pay_num INT PRIMARY KEY, supply BIGINT, tax_amount BIGINT, pay_money VARCHAR(45) NULL, tax VARCHAR(45) NULL)`);
    await run(createTableSql("app_audit_log", lv));
    await run(createTableSql("app_calendar", lv));
    // 관련 행사가 11(지워짐)·12(남음)인 캘린더 일정
    await run(`INSERT INTO ${D(lv, "app_calendar")} (id, kind, title, start_date, end_date, pro_num, by_id, created_at, updated_at) VALUES (1,'일정','답사','2026-12-01','2026-12-01',11,'kim',NOW(),NOW()), (2,'일정','설치','2026-12-01','2026-12-01',12,'kim',NOW(),NOW())`);
    // 예전 인트라넷에서 지운 카드·업체에 남은 중지 표시와 나눠 둔 계좌(가리키는 곳 1은 없고 2는 있다)
    await run(`CREATE TABLE ${D(lv, "fone_card")} (num INT PRIMARY KEY)`);
    await run(`CREATE TABLE ${D(lv, "fone_partners")} (num INT PRIMARY KEY)`);
    await run(`CREATE TABLE ${D(lv, "app_card_off")} (card_id INT PRIMARY KEY)`);
    await run(`CREATE TABLE ${D(lv, "app_partner_account")} (partner_num INT PRIMARY KEY)`);
    for (const x of ["fone_card", "fone_partners"]) await run(`INSERT INTO ${D(lv, x)} VALUES (2)`);
    for (const x of ["app_card_off", "app_partner_account"]) await run(`INSERT INTO ${D(lv, x)} VALUES (1), (2)`);
    await run(`INSERT INTO ${D(lv, "app_ledger")} VALUES (10, 2026)`);
    await run(`INSERT INTO ${D(lv, "app_project_carry")} VALUES (11, 2027), (12, 2027)`);
    await run(`INSERT INTO ${D(lv, "app_payment_due")} VALUES (20, '2026-12-10'), (21, '2026-12-10'), (22, '2026-12-10'), (23, '2026-12-10')`);
    await run(`INSERT INTO ${D(lv, "app_payment_account")} VALUES (21, '신한은행', '110-1', '홍길동'), (22, '국민은행', '1', '김')`);
    await run(`INSERT INTO ${D(lv, "app_member_auth")} VALUES ('kim'), ('lee')`);
    // 확정한 공급가·세액: 21·22·23 모두 지금 지급 금액(100)·세금 구분(부가세)에 맞춘 것
    await run(`INSERT INTO ${D(lv, "app_payment_amount")} VALUES (21, 91, 9, '100', '부가세'), (22, 91, 9, '100', '부가세'), (23, 91, 9, '100', '부가세')`);
    // 새 인트라넷: 줄 1의 단가를 고침, 두 직원 모두 로그인, 요청서 한 장을 같은 줄(2)에 새로 만듦
    await run(`UPDATE ${D(lv, "QUOTATION_LINE")} SET quo_price=200, quo_expect=200, quo_benefit=150 WHERE num=1`);
    await run(`UPDATE ${D(lv, "fone_member")} SET enter_date='2026-11-26 09:00:00'`);
    await run(`INSERT INTO ${D(lv, "QUOTATION_PAYMENT")} VALUES (${NATIVE_ID_START},12,'2, 9','라','100','','',NULL,NULL,NULL,'부가세')`);
    // 예전 인트라넷: 줄 1·2의 수량을 고침, 직원 lee 삭제, 프로젝트 10·11 삭제(요청서 20도), 12 행사 날짜를 2027로, 21 반려, 22 계좌 정정
    const st = names.stage;
    await run(`UPDATE ${D(st, "QUOTATION_LINE")} SET quo_soo=2, quo_expect=200, quo_benefit=150, quo_remark=CONCAT(quo_remark,'!')`);
    await run(`DELETE FROM ${D(st, "fone_member")} WHERE neo_no=2`);
    await run(`DELETE FROM ${D(st, "fone_project")} WHERE pro_num IN (10,11)`);
    await run(`DELETE FROM ${D(st, "QUOTATION_PAYMENT")} WHERE num=20`);
    await run(`UPDATE ${D(st, "fone_project")} SET project_edate='2027-01-05' WHERE pro_num=12`);
    await run(`UPDATE ${D(st, "QUOTATION_PAYMENT")} SET REQ_ADMIN='N', REQ_MANAGER='N', PAY_STATUS='R' WHERE num=21`);
    await run(`UPDATE ${D(st, "QUOTATION_PAYMENT")} SET pay_account='우리 2 김' WHERE num=22`);
    // 예전 인트라넷에서 23의 지급 금액만 200으로 바꿈 → 100에 맞춘 확정 공급가·세액(91·9)은 치운다
    await run(`UPDATE ${D(st, "QUOTATION_PAYMENT")} SET pay_money='200' WHERE num=23`);

    const r = await mergeAws(c!, names, { originKnown: true });
    // 줄 1: 금액 묶음은 새 인트라넷 값 그대로(수량 2가 섞이지 않음), 묶음 밖의 비고는 반영. 줄 2: 전부 반영
    expect(await all(`SELECT num, quo_price, quo_soo, quo_expect, quo_remark FROM ${D(lv, "QUOTATION_LINE")} ORDER BY num`)).toEqual([
      { num: 1, quo_price: 200, quo_soo: 1, quo_expect: 200, quo_remark: "a!" },
      { num: 2, quo_price: 100, quo_soo: 2, quo_expect: 200, quo_remark: "b!" },
    ]);
    // 로그인만 한 퇴사자는 지워지고 비밀번호도 치움
    expect(await all(`SELECT neo_id FROM ${D(lv, "fone_member")}`)).toEqual([{ neo_id: "kim" }]);
    expect(await all(`SELECT neo_id FROM ${D(lv, "app_member_auth")}`)).toEqual([{ neo_id: "kim" }]);
    // 대조표 있는 프로젝트는 남고, 없는 것은 지워지며 이월 기록도 치움. 12는 행사 해가 이월한 해가 되어 이월이 풀림
    expect(await all(`SELECT pro_num FROM ${D(lv, "fone_project")} ORDER BY pro_num`)).toEqual([{ pro_num: 10 }, { pro_num: 12 }]);
    expect(await all(`SELECT pro_num FROM ${D(lv, "app_project_carry")}`)).toEqual([]);
    // 지워진 요청(20)·반려된 요청(21)의 지급예정일은 치우고, 계좌를 정정한 요청(22)의 나눠 둔 계좌도 치움
    // 승인요청이 올라와 관리팀 승인 전인 요청(23)에 미리 저장한 지급예정일은 남는다
    expect(await all(`SELECT pay_num FROM ${D(lv, "app_payment_due")} ORDER BY pay_num`)).toEqual([{ pay_num: 22 }, { pay_num: 23 }]);
    expect(await all(`SELECT pay_num FROM ${D(lv, "app_payment_account")}`)).toEqual([{ pay_num: 21 }]);
    // 지급 금액이 바뀐 23의 확정 공급가·세액만 치우고, 금액이 그대로인 21·22는 남는다(계좌·결재만 바뀐 것은 상관없다)
    expect(await all(`SELECT pay_num FROM ${D(lv, "app_payment_amount")} ORDER BY pay_num`)).toEqual([{ pay_num: 21 }, { pay_num: 22 }]);
    const kinds = await all<{ kind: string; tbl: string; pk: string }>(`SELECT kind, tbl, pk FROM ${D(lv, "app_sync_log")} ORDER BY tbl, kind, pk`);
    expect(kinds).toEqual([
      // 12는 행사일이 2027년으로 바뀌었는데 행사명 앞에 번호가 없어 「번호중복」(번호 없음)으로 적힌다
      { kind: "번호중복", tbl: "fone_project", pk: "12" },
      { kind: "삭제안함", tbl: "fone_project", pk: "10" },
      { kind: "양쪽수정", tbl: "QUOTATION_LINE", pk: "1" },
      { kind: "중복의심", tbl: "QUOTATION_PAYMENT", pk: String(NATIVE_ID_START) },
    ]);
    expect(r.tidied).toBe(10);
    // 일정은 남기고 없어진 프로젝트의 연결만 푼다
    expect(await all(`SELECT id, pro_num FROM ${D(lv, "app_calendar")} ORDER BY id`)).toEqual([{ id: 1, pro_num: null }, { id: 2, pro_num: 12 }]);
    expect(await all(`SELECT card_id n FROM ${D(lv, "app_card_off")} UNION ALL SELECT partner_num FROM ${D(lv, "app_partner_account")}`)).toEqual([{ n: 2 }, { n: 2 }]);
    // 남아 있는 건에서 직원이 정한 값을 치운 것(12의 이월, 21의 지급예정일, 일정 1의 관련 행사)은 변경 기록에도 남는다. 건째 없어진 것(11·20)은 적지 않는다
    // 누른 사람이 아니라 자동 작업이다: 「최근 저장한 사람」(audit.recentEditors)에 세지 않게
    expect(await all(`SELECT DISTINCT actor_id a FROM ${D(lv, "app_audit_log")}`)).toEqual([{ a: SYSTEM_ACTOR }]);
    const notes = await all<{ kind: string; target_num: number; pro_num: number; actor_name: string; title: string; detail: string }>(`SELECT kind, target_num, pro_num, actor_name, title, detail FROM ${D(lv, "app_audit_log")} ORDER BY kind`);
    expect(notes.map((x) => ({ ...x, detail: JSON.parse(x.detail) }))).toEqual([
      { kind: "calendar", target_num: 1, pro_num: 11, actor_name: "예전 인트라넷", title: "답사", detail: { changes: { pro_num: ["11", ""], project: ["원장 없음", ""] }, note: "예전 인트라넷에서 프로젝트가 삭제되어 관련 행사 연결을 해제함" } },
      { kind: "payment", target_num: 21, pro_num: 12, actor_name: "예전 인트라넷", title: "P.NO 21 · 나", detail: { changes: { pay_due: ["2026.12.10", ""] }, note: "반려되었거나 승인요청이 취소되어 지급예정일을 지움" } },
      { kind: "project", target_num: 12, pro_num: 12, actor_name: "예전 인트라넷", title: "이월", detail: { changes: { carry_year: ["2027", ""] }, note: "행사 시작일이 바뀌어 이월(2027년)을 지움" } },
    ]);
  });
  it("예전 인트라넷에서 지운 프로젝트도 화면 삭제와 같은 규칙으로 지운다: 새 인트라넷에 페이먼트·법카·승인요청 뒤 줄이 있으면 남긴다 (점검)", async (ctx) => {
    if (!up) return ctx.skip();
    const D = (d: string, x: string) => `\`${d}\`.${x}`;
    for (const d of Object.values(names)) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      await run(`CREATE TABLE ${D(d, "fone_project")} (pro_num INT PRIMARY KEY, project_name VARCHAR(100), confirm_manager VARCHAR(2), confirm_admin VARCHAR(2), confirm_ceo VARCHAR(2))`);
      await run(`CREATE TABLE ${D(d, "QUOTATION_LINE")} (num INT PRIMARY KEY, pro_num INT)`);
      await run(`CREATE TABLE ${D(d, "QUOTATION_PAYMENT")} (num INT PRIMARY KEY, pro_num INT)`);
      await run(`CREATE TABLE ${D(d, "CARD_USED")} (num INT PRIMARY KEY, event_num INT)`);
      // 30: 새 인트라넷 페이먼트, 31: 새 인트라넷 법카, 32: 승인요청 전 새 줄, 33: 예전 페이먼트도 함께 지움, 34: 승인요청(옛 값 「Y\t」) 뒤 새 줄
      await run(`INSERT INTO ${D(d, "fone_project")} VALUES (30,'a','N','N','N'),(31,'b','N','N','N'),(32,'c',NULL,'',NULL),(33,'d','N','N','N'),(34,'e',_utf8mb4'Y\t','N','N')`);
      await run(`INSERT INTO ${D(d, "QUOTATION_PAYMENT")} VALUES (40, 33)`);
    }
    const lv = names.live, st = names.stage;
    await appTables(lv);
    await run(`INSERT INTO ${D(lv, "QUOTATION_PAYMENT")} VALUES (${NATIVE_ID_START}, 30)`);
    await run(`INSERT INTO ${D(lv, "CARD_USED")} VALUES (${NATIVE_ID_START}, 31)`);
    await run(`INSERT INTO ${D(lv, "QUOTATION_LINE")} VALUES (${NATIVE_ID_START}, 32), (${NATIVE_ID_START + 1}, 34)`);
    await run(`DELETE FROM ${D(st, "fone_project")}`);
    await run(`DELETE FROM ${D(st, "QUOTATION_PAYMENT")}`);
    await mergeAws(c!, names, { originKnown: true });
    // 33은 같은 회차에 페이먼트 40이 먼저 지워져 딸린 것이 없으므로 지운다(프로젝트 표를 맨 끝에 반영). 32는 줄과 함께 지운다
    expect(await all(`SELECT pro_num FROM ${D(lv, "fone_project")} ORDER BY pro_num`)).toEqual([{ pro_num: 30 }, { pro_num: 31 }, { pro_num: 34 }]);
    expect(await all(`SELECT num FROM ${D(lv, "QUOTATION_PAYMENT")} ORDER BY num`)).toEqual([{ num: NATIVE_ID_START }]);
    expect(await all(`SELECT pro_num FROM ${D(lv, "QUOTATION_LINE")} ORDER BY num`)).toEqual([{ pro_num: 34 }]);
    expect(await all(`SELECT kind, pk FROM ${D(lv, "app_sync_log")} WHERE tbl = 'fone_project' ORDER BY pk`)).toEqual([
      { kind: "삭제안함", pk: "30" },
      { kind: "삭제안함", pk: "31" },
      { kind: "삭제안함", pk: "34" },
    ]);
  });
  it("묶음은 바꾸기 전 값으로 판단한다: 여러 칸을 함께 받고, 새 인트라넷이 묶음의 한 칸이라도 고쳤으면(그 칸이 예전 인트라넷과 같아도) 통째로 둔다 (점검)", async (ctx) => {
    if (!up) return ctx.skip();
    const D = (d: string) => `\`${d}\`.QUOTATION_LINE`;
    for (const d of Object.values(names)) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      await run(`CREATE TABLE ${D(d)} (num INT PRIMARY KEY, quo_price INT, quo_soo INT, quo_day INT, quo_expect INT, quo_execute INT, quo_benefit INT)`);
      await run(`INSERT INTO ${D(d)} VALUES (1,100,1,1,100,50,50),(2,100,1,1,100,50,50),(3,100,1,1,100,50,50)`);
    }
    await appTables(names.live);
    // 예전 인트라넷: 세 줄 모두 수량·예상·이익을 고침
    await run(`UPDATE ${D(names.stage)} SET quo_soo=2, quo_expect=200, quo_benefit=150`);
    // 새 인트라넷: 2는 수량만 예전 인트라넷과 같은 값으로 고침, 3은 단가를 다르게 고침
    await run(`UPDATE ${D(names.live)} SET quo_soo=2 WHERE num=2`);
    await run(`UPDATE ${D(names.live)} SET quo_price=300 WHERE num=3`);
    const r = await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num, quo_price, quo_soo, quo_expect, quo_benefit FROM ${D(names.live)} ORDER BY num`)).toEqual([
      { num: 1, quo_price: 100, quo_soo: 2, quo_expect: 200, quo_benefit: 150 },
      { num: 2, quo_price: 100, quo_soo: 2, quo_expect: 100, quo_benefit: 50 },
      { num: 3, quo_price: 300, quo_soo: 1, quo_expect: 100, quo_benefit: 50 },
    ]);
    expect({ u: r.updated, c: r.conflicts }).toEqual({ u: 1, c: 2 });
    expect(await all(`SELECT COUNT(*) n FROM \`${names.live}\`.app_sync_take`)).toEqual([{ n: 0 }]);
  });
  it("빈 날짜(0000-00-00)는 세 DB 모두 NULL로 맞춘 뒤 견준다 (점검)", async (ctx) => {
    if (!up) return ctx.skip();
    const P = (d: string) => `\`${d}\`.fone_project`;
    await run("SET SESSION sql_mode = ''");
    for (const d of Object.values(names)) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      await run(`CREATE TABLE ${P(d)} (pro_num INT PRIMARY KEY, project_name VARCHAR(100), project_edate DATETIME NULL)`);
      await run(`INSERT INTO ${P(d)} VALUES (1,'a','0000-00-00'),(2,'b','0000-00-00'),(3,'c','2026-01-01')`);
    }
    await appTables(names.live);
    // 새 인트라넷에서 2의 행사일을 넣음
    await run(`UPDATE ${P(names.live)} SET project_edate='2026-05-05' WHERE pro_num=2`);
    expect(await zeroDatesToNull(c!, names.stage)).toBe(2);
    expect(await all(`SELECT @@SESSION.sql_mode m`)).toEqual([{ m: "" }]); // 부른 쪽 설정을 되돌림
    expect(await zeroDatesToNull(c!, names.base)).toBe(2);
    expect(await zeroDatesToNull(c!, names.live)).toBe(1); // 새 인트라넷에서 넣은 날짜는 그대로
    const r = await mergeAws(c!, names, { originKnown: true });
    expect({ u: r.updated, c: r.conflicts }).toEqual({ u: 0, c: 0 }); // 표기만 바뀐 것을 고친 줄로 보지 않는다
    expect(await all(`SELECT pro_num, DATE_FORMAT(project_edate, '%Y-%m-%d') d FROM ${P(names.live)} ORDER BY pro_num`)).toEqual([
      { pro_num: 1, d: null }, { pro_num: 2, d: "2026-05-05" }, { pro_num: 3, d: "2026-01-01" },
    ]);
  });
  // 운영에서 실제로 생긴 일: 새 인트라넷에서 빈 계산서로 저장한 뒤 예전 인트라넷에서 계산서를 넣으면 합계만 넘어오고 줄은 비었다
  it("계산서 줄·발행일·합계는 함께 받고, 회차마다 되채우는 일은 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const T = (d: string) => `\`${d}\`.fone_project`;
    const row = (n: number, m: string | null, d: string | null, p: number) => [n, m, d, p];
    const put = async (d: string, rows: unknown[][]) => {
      for (const r of rows) await run(`INSERT INTO ${T(d)} (pro_num, project_name, invoice_money, invoice_date, invoice_price) VALUES (?, 'p', ?, ?, ?)`, r);
    };
    for (const d of Object.values(names)) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      await run(`CREATE TABLE ${T(d)} (pro_num INT PRIMARY KEY, project_name VARCHAR(100), invoice_money VARCHAR(500), invoice_date VARCHAR(1000), invoice_price INT DEFAULT 0)`);
    }
    await appTables(names.live);
    const full = ['["1,703,790"]', '["2026.11.25"]', 1703790] as const;
    // 1: 새 인트라넷이 빈 계산서를 [] 로 다시 적음(예전 값은 NULL) → 예전 인트라넷에서 넣은 계산서를 통째로 받는다
    // 2: 예전 값이 [""] 인 경우도 같다
    // 3: 새 인트라넷 쪽만 줄이 빈 프로젝트 → 예전 인트라넷이 바꾸지 않았으니 건드리지 않는다.
    //    예전엔 회차마다 「되채우기」를 했지만, 세 칸을 함께 받게 고친 뒤(위 1·2)로는 이런 줄이 새로 생기지 않는다(12-03 운영 26272 는 그 뒤 첫 회차가 채움).
    //    줄 없이 합계만 있는 예전 인트라넷 자료는 전환 때 한 번 「합계 한 줄」로 적는다(src/lib/legacyNormalize.ts)
    // 4: 새 인트라넷에서 실제로 계산서를 넣었고 예전 인트라넷도 다른 값으로 고침 → 새 인트라넷 값을 지키고 기록한다
    // 5: 줄이 비고 합계가 예전 인트라넷과 다르면 건드리지 않는다
    await put(names.base, [row(1, null, null, 0), row(2, '[""]', '[""]', 0), row(3, ...full), row(4, null, null, 0), row(5, ...full)]);
    await put(names.live, [row(1, "[]", "[]", 0), row(2, "[]", "[]", 0), row(3, "[]", "[]", 1703790), row(4, '["500"]', '["2026.12.01"]', 500), row(5, "[]", "[]", 999)]);
    await put(names.stage, [row(1, ...full), row(2, ...full), row(3, ...full), row(4, '["700"]', '["2026.12.02"]', 700), row(5, ...full)]);
    const r = await mergeAws(c!, names, { originKnown: true });
    const got = await all<{ pro_num: number; invoice_money: string; invoice_date: string; invoice_price: number }>(
      `SELECT pro_num, invoice_money, invoice_date, invoice_price FROM ${T(names.live)} ORDER BY pro_num`,
    );
    const f = { invoice_money: full[0], invoice_date: full[1], invoice_price: full[2] };
    expect(got).toEqual([
      { pro_num: 1, ...f },
      { pro_num: 2, ...f },
      { pro_num: 3, invoice_money: "[]", invoice_date: "[]", invoice_price: 1703790 },
      { pro_num: 4, invoice_money: '["500"]', invoice_date: '["2026.12.01"]', invoice_price: 500 },
      { pro_num: 5, invoice_money: "[]", invoice_date: "[]", invoice_price: 999 },
    ]);
    expect(r.conflicts).toBe(1);
    expect(await all(`SELECT kind, pk FROM \`${names.live}\`.app_sync_log ORDER BY pk`)).toEqual([{ kind: "양쪽수정", pk: "4" }]);
    // 한 번 더 돌려도 그대로
    await mergeAws(c!, names, { originKnown: true });
    expect((await all<{ n: number }>(`SELECT COUNT(*) n FROM ${T(names.live)} l JOIN ${T(names.stage)} n USING (pro_num) WHERE l.pro_num IN (1,2) AND NOT (l.invoice_money <=> n.invoice_money AND l.invoice_price <=> n.invoice_price)`))[0].n).toBe(0);
  });
});

describe("새 인트라넷에서 지운 프로젝트와 번호 겹침 (사용자 결정 2026-12-10)", () => {
  const T = (d: string, x = "fone_project") => `\`${d}\`.${x}`;
  const PROJ = `(pro_num INT PRIMARY KEY, project_name VARCHAR(100), project_edate DATETIME, project_appdate DATETIME, confirm_manager CHAR(1) DEFAULT 'N',
    confirm_admin CHAR(1) INVISIBLE DEFAULT 'N', confirm_ceo CHAR(1) INVISIBLE DEFAULT 'N')`; // 승인 칸은 실제 표에 늘 있다(위치로 넣는 INSERT 는 그대로 두게 INVISIBLE)
  // 30·31: 같은 번호(행사일 빈 30이 먼저 등록됨), 32: 번호 없음, 33: 올해 번호 겹침(손대지 않음), 34: 멀쩡, 35·36: 새 인트라넷에서 지울 것
  const ROWS = `(30,'[27001] 날짜 없이 저장','0000-00-00','2026-12-01','N'),(31,'[27001] 다시 등록','2027-01-10','2026-12-01','N'),
    (32,'번호 없이 등록','2027-02-01','2026-12-02','N'),(33,'[26230] 올해 겹침','2026-11-01','2026-10-01','N'),(34,'[26230] 올해 겹침 둘','2026-11-02','2026-10-02','N'),
    (35,'[27002] 지울 것','2027-03-01','2026-12-03','N'),(36,'[27002] 지울 것(페이먼트 있음)','2027-03-01','2026-12-03','N')`;
  async function setup() {
    await run("SET SESSION sql_mode = ''");
    for (const d of Object.values(names)) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      await run(`CREATE TABLE ${T(d)} ${PROJ}`);
      await run(`INSERT INTO ${T(d)} VALUES ${ROWS}`);
      await run(`CREATE TABLE ${T(d, "QUOTATION_PAYMENT")} (num INT PRIMARY KEY, pro_num INT)`);
      await run(`CREATE TABLE ${T(d, "QUOTATION_LINE")} (num INT PRIMARY KEY, pro_num INT)`);
    }
    await appTables(names.live);
  }

  it("지운 프로젝트는 적어 두고 다시 넣지 않으며, 겹치거나 없는 번호는 지운 프로젝트까지 세어 기록만 한다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    // 화면에서 지우면 deleteProject가 지운 번호를 적는다(적는 곳은 화면 한 곳뿐). 가져오기는 그 기록을 보고 다시 넣지 않는다
    await run(`DELETE FROM ${T(names.live)} WHERE pro_num IN (35,36)`);
    await run(`INSERT INTO ${T(names.live, "app_project_gone")} (pro_num, project_name, noted_at) VALUES (35,'',NOW()),(36,'',NOW())`);
    // cafe24 이관 프로젝트(예전 인트라넷에 없는 번호)를 지운 기록은 예전 인트라넷에 없다고 치우지 않는다
    await run(`INSERT INTO ${T(names.live, "app_cafe24_row")} (tbl, k, num) VALUES ('fone_project', 1, 777)`);
    await run(`INSERT INTO ${T(names.live, "app_project_gone")} (pro_num, project_name, noted_at) VALUES (777,'',NOW())`);
    const r = await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT pro_num FROM ${T(names.live, "app_project_gone")} ORDER BY pro_num`)).toEqual([{ pro_num: 35 }, { pro_num: 36 }, { pro_num: 777 }]);
    // 번호는 바꾸지 않는다
    expect((await all<{ n: number }>(`SELECT COUNT(*) n FROM ${T(names.live)} l JOIN ${T(names.stage)} s USING (pro_num) WHERE BINARY l.project_name = BINARY s.project_name`))[0].n).toBe(5);
    // 지운 35·36도 전환 때 되살아나 번호를 함께 쓰므로 센다
    expect(r.codeDup).toBe(3);
    expect(await all(`SELECT pk, detail FROM ${T(names.live, "app_sync_log")} WHERE kind = '번호중복' ORDER BY pk`)).toEqual([
      { pk: "30", detail: "[27001] 번호를 다른 프로젝트(안에서 쓰는 번호 31)와 같이 씀. 전환 때 새 번호를 붙임: 날짜 없이 저장" },
      { pk: "32", detail: "번호가 없음. 전환 때 새 번호를 붙임: 번호 없이 등록" },
      { pk: "36", detail: "새 인트라넷에서 지웠지만 전환 때 되살아남. [27002] 번호를 다른 프로젝트(안에서 쓰는 번호 35, 새 인트라넷에서 지웠지만 전환 때 되살아남)와 같이 씀. 전환 때 새 번호를 붙임: 지울 것(페이먼트 있음)" },
    ]);
    // 한 번 더 돌려도 같은 줄을 또 적지 않는다
    expect((await mergeAws(c!, names, { originKnown: true })).codeDup).toBe(0);
    // 견줄 기준이 없어 모두 "추가"로 볼 때도 지운 프로젝트는 되살아나지 않는다
    await run(`DROP TABLE ${T(names.base)}`);
    await mergeAws(c!, names, { originKnown: true });
    expect((await all<{ n: number }>(`SELECT COUNT(*) n FROM ${T(names.live)} WHERE pro_num IN (35,36)`))[0].n).toBe(0);
    // 예전 인트라넷에서도 지워지면 적어 둔 것을 치운다
    await run(`DELETE FROM ${T(names.stage)} WHERE pro_num = 35`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT pro_num FROM ${T(names.live, "app_project_gone")} ORDER BY pro_num`)).toEqual([{ pro_num: 36 }, { pro_num: 777 }]);
  });

  it("전환 때: 지웠던 프로젝트도 딸린 자료와 함께 그대로 두고, 지웠던 일과 상관없이 번호를 등록 순서대로 붙인다 (사용자 결정 2026-12-29)", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const lv = names.live;
    // 30(행사일 없는 중복)·32(번호 없음)·35(먼저 등록)는 새 인트라넷에서 지웠던 것
    await run(`INSERT INTO ${T(lv, "app_project_gone")} VALUES (30,'',NOW()),(32,'',NOW()),(35,'',NOW())`);
    await run(`CREATE TABLE ${T(lv, "CARD_USED")} (num INT PRIMARY KEY, event_num INT, event_tit VARCHAR(200))`);
    await run(`CREATE TABLE ${T(lv, "app_project_code_seq")} (prefix VARCHAR(6) NOT NULL PRIMARY KEY, last_no INT NOT NULL, updated_at DATETIME NOT NULL)`);
    await run(`INSERT INTO ${T(lv, "QUOTATION_LINE")} VALUES (1, 35), (2, 31)`);
    await run(`INSERT INTO ${T(lv, "CARD_USED")} VALUES (1, 32, '번호 없이 등록')`);
    expect(await renumberImported(c!, lv)).toBe(3);
    expect(await all(`SELECT pro_num, project_name FROM ${T(lv)} ORDER BY pro_num`)).toEqual([
      { pro_num: 30, project_name: "[27003] 날짜 없이 저장" },
      { pro_num: 31, project_name: "[27001] 다시 등록" },
      { pro_num: 32, project_name: "[27004] 번호 없이 등록" },
      { pro_num: 33, project_name: "[26230] 올해 겹침" },
      { pro_num: 34, project_name: "[26230] 올해 겹침 둘" },
      { pro_num: 35, project_name: "[27002] 지울 것" },
      { pro_num: 36, project_name: "[27005] 지울 것(페이먼트 있음)" },
    ]);
    expect(await all(`SELECT num FROM ${T(lv, "QUOTATION_LINE")} ORDER BY num`)).toEqual([{ num: 1 }, { num: 2 }]);
    expect(await all(`SELECT event_tit FROM ${T(lv, "CARD_USED")}`)).toEqual([{ event_tit: "[27004] 번호 없이 등록" }]);
    expect(await all(`SELECT prefix, last_no FROM ${T(lv, "app_project_code_seq")}`)).toEqual([{ prefix: "27", last_no: 27005 }]);
    expect(await all(`SELECT kind, pk FROM ${T(lv, "app_sync_log")} ORDER BY id`)).toEqual([
      { kind: "번호부여", pk: "30" }, { kind: "번호부여", pk: "32" }, { kind: "번호부여", pk: "36" },
    ]);
    // 다시 돌려도 더 바뀌지 않는다
    expect(await renumberImported(c!, lv)).toBe(0);
  });

  it("전환 때: 번호를 붙여 행사명 칸 폭을 넘으면 끝을 잘라 넣고 뺀 글자를 기록한다(전환이 멈추지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const long = "가".repeat(95) + "나다라마바"; // 칸 폭(100자)을 꽉 채운 이름
    await run(`UPDATE ${T(names.live)} SET project_name = ? WHERE pro_num = 32`, [long]);
    await run("SET SESSION sql_mode = 'STRICT_TRANS_TABLES'");
    try {
      await renumberImported(c!, names.live);
    } finally {
      await run("SET SESSION sql_mode = ''");
    }
    const [{ project_name }] = await all<{ project_name: string }>(`SELECT project_name FROM ${T(names.live)} WHERE pro_num = 32`);
    expect([...project_name]).toHaveLength(100);
    expect(project_name).toMatch(/^\[27\d{3}\] 가/);
    const [{ detail }] = await all<{ detail: string }>(`SELECT detail FROM ${T(names.live, "app_sync_log")} WHERE kind = '번호부여' AND pk = '32'`);
    const cut = detail.match(/끝의 「(.+)」/)![1];
    expect(project_name.replace(/^\[\d+\] /, "") + cut).toBe(long);
  });

  it("전환 전 안내도 여섯 자리 번호를 「번호가 없음」으로 적지 않고, 전에 적은 기록은 지우지 않는다(정말 번호가 없던 때의 기록일 수 있다)", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    for (const d of Object.values(names)) await run(`UPDATE ${T(d)} SET project_name = '[270002] 여섯 자리' WHERE pro_num = 32`);
    await run(`INSERT INTO ${T(names.live, "app_sync_log")} (run_at, kind, tbl, pk, detail) VALUES (NOW(), '번호중복', 'fone_project', '32', '번호가 없음. 전환 때 새 번호를 붙임: 여섯 자리')`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT detail FROM ${T(names.live, "app_sync_log")} WHERE kind = '번호중복' AND pk = '32' ORDER BY id`)).toEqual([
      { detail: "번호가 없음. 전환 때 새 번호를 붙임: 여섯 자리" },
      { detail: "[270002] 번호가 다섯 자리가 아님. 전환 때 새 번호를 붙임: 여섯 자리" },
    ]);
  });
});

describe("PO 두 칸과 항목 순서", () => {
  const T = (d: string, x: string) => `\`${d}\`.${x}`;
  const setup = async (table: string, ddl: string) => {
    for (const d of Object.values(names)) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      await run(`CREATE TABLE ${T(d, table)} ${ddl}`);
    }
    await appTables(names.live);
  };

  it("PO 여부와 번호는 한 묶음: 양쪽에서 다르게 고치면 섞이지 않고, 뜻이 같은 값은 고친 것으로 보지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup("fone_project", "(pro_num INT PRIMARY KEY, po_gbn VARCHAR(45), po_number VARCHAR(45), description VARCHAR(45), confirm_manager CHAR(1), confirm_kuckjang CHAR(1), confirm_admin CHAR(1), confirm_ceo CHAR(1))");
    // [번호, 지난 기준, 예전 인트라넷의 지금, 새 인트라넷의 지금, 가져온 뒤]
    type Po = [string | null, string | null];
    const cases: [number, Po, Po, Po, Po][] = [
      [1, ["Y", "A"], ["Y", "B"], ["N", ""], ["N", ""]], // 새 쪽은 없앰, 옛 쪽은 번호를 바꿈 → 새 쪽 그대로
      [2, ["N", "A"], ["N", "B"], ["Y", "A"], ["N", "B"]], // 새 쪽은 저장하며 모양만 고침 → 옛 쪽 수정을 받음
      [3, ["N", "A"], ["N", ""], ["Y", "A"], ["N", ""]], // 옛 쪽이 번호를 지움 → 「있음·번호 없음」으로 남지 않는다
      [4, [null, null], ["Y", "C"], ["N", ""], ["Y", "C"]], // 빈 값끼리는 같다
      [5, ["N", ""], ["N", "D"], ["Y", "D"], ["Y", "D"]], // 양쪽에서 같은 번호를 적음
      [6, ["Y", "E"], ["Y", "E"], ["Y", "F"], ["Y", "F"]], // 새 쪽만 고침
      [7, ["Y", "G-1 ,,  G-2,"], ["Y", "G-3"], ["Y", "G-1, G-2"], ["Y", "G-3"]], // 새 쪽은 저장하며 쉼표 모양만 고침 → 옛 쪽 수정을 받음
      [8, ["N", " , "], ["Y", "H"], ["N", ""], ["Y", "H"]], // 쉼표뿐인 칸은 번호가 없는 것이다
    ];
    for (const [i, base, stage, live] of cases)
      for (const [d, v] of [[names.base, base], [names.stage, stage], [names.live, live]] as const)
        await run(`INSERT INTO ${T(d, "fone_project")} (pro_num, po_gbn, po_number) VALUES (?, ?, ?)`, [i, ...v]);
    await mergeAws(c!, names, { originKnown: true });
    const got = await all<{ pro_num: number; po_gbn: string; po_number: string }>(`SELECT pro_num, po_gbn, po_number FROM ${T(names.live, "fone_project")} ORDER BY pro_num`);
    expect(got.map((r) => [r.pro_num, [r.po_gbn, r.po_number]])).toEqual(cases.map((x) => [x[0], x[4]]));
    expect(await all(`SELECT pk FROM ${T(names.live, "app_sync_log")} WHERE kind = '양쪽수정'`)).toEqual([{ pk: "1" }]);
  });

  it("견줄 지난 기준이 없어도, 번호가 겹쳐 예전 인트라넷 항목으로 바뀐 줄에는 자동 조정 표시가 남지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup("QUOTATION_LINE", "(num INT PRIMARY KEY, pro_num INT, quo_remark VARCHAR(50))");
    await run(createTableSql("app_line_auto", names.live));
    await run(`DROP TABLE ${T(names.base, "QUOTATION_LINE")}`);
    await run(`INSERT INTO ${T(names.stage, "QUOTATION_LINE")} VALUES (3, 5, '옛 항목'), (4, 5, '같은 조정')`);
    await run(`INSERT INTO ${T(names.live, "QUOTATION_LINE")} VALUES (3, 5, '조정'), (4, 5, '같은 조정')`);
    await run(`INSERT INTO ${T(names.live, "app_line_auto")} (num, pay_num, amount) VALUES (3, 9, 1), (4, 9, 1)`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num FROM ${T(names.live, "app_line_auto")}`)).toEqual([{ num: 4 }]);
  });
  it("같은 번호의 다른 항목으로 바뀐 줄은 앞 항목의 순서를 물려받지 않고, 고쳐지기만 한 줄의 순서는 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup("QUOTATION_LINE", "(num INT PRIMARY KEY, pro_num INT, quo_remark VARCHAR(50))");
    await run(createTableSql("app_line_order", names.live));
    for (const d of Object.values(names)) await run(`INSERT INTO ${T(d, "QUOTATION_LINE")} VALUES (1, 5, '가'), (2, 5, '나')`);
    await run(`UPDATE ${T(names.stage, "QUOTATION_LINE")} SET quo_remark = '나!' WHERE num = 2`);
    await run(`INSERT INTO ${T(names.stage, "QUOTATION_LINE")} VALUES (3, 5, '옛 항목')`);
    await run(`INSERT INTO ${T(names.live, "QUOTATION_LINE")} VALUES (3, 5, '새 항목')`);
    await run(`INSERT INTO ${T(names.live, "app_line_order")} (num, pro_num, pos) VALUES (3, 5, 1), (2, 5, 2), (1, 5, 3)`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num, quo_remark FROM ${T(names.live, "QUOTATION_LINE")} ORDER BY num`)).toEqual([
      { num: 1, quo_remark: "가" }, { num: 2, quo_remark: "나!" }, { num: 3, quo_remark: "옛 항목" }]);
    expect(await all(`SELECT num FROM ${T(names.live, "app_line_order")} ORDER BY num`)).toEqual([{ num: 1 }, { num: 2 }]);
  });
});

describe("출처·중복 의심·묶음 (사용자 결정 12-17)", () => {
  const T = (d: string, x: string) => `\`${d}\`.${x}`;
  const N = NATIVE_ID_START;
  async function setup() {
    await run("SET SESSION sql_mode = ''");
    for (const d of Object.values(names)) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      await run(`CREATE TABLE ${T(d, "fone_project")} (pro_num INT PRIMARY KEY, project_name VARCHAR(100), project_date VARCHAR(50), project_edate DATE, client VARCHAR(45),
        confirm_manager CHAR(1), confirm_kuckjang CHAR(1), confirm_admin CHAR(1), confirm_ceo CHAR(1))`);
      await run(`CREATE TABLE ${T(d, "QUOTATION_LINE")} (num INT PRIMARY KEY, pro_num INT, quo_price INT, quo_soo INT, pay_status VARCHAR(2))`);
      await run(`CREATE TABLE ${T(d, "QUOTATION_PAYMENT")} (num INT PRIMARY KEY, pro_num INT, quo_num VARCHAR(255), com_name VARCHAR(45), pay_money VARCHAR(45), pay_date VARCHAR(45),
        REQ_MANAGER VARCHAR(2), REQ_ADMIN VARCHAR(2), PAY_STATUS VARCHAR(2), REQ_CEO VARCHAR(2) INVISIBLE)`);
      await run(`INSERT INTO ${T(d, "fone_project")} VALUES (10,'[26001] 행사',NULL,NULL,'가사','Y','Y','N','N'),(11,'[26002] 다른 행사','',NULL,'나사','Y','Y','Y','N'),
        (12,'[26003] 봄 행사','2026.04.06-2026.04.07','2026-04-06','다사','N','N','N','N')`);
      await run(`INSERT INTO ${T(d, "QUOTATION_LINE")} VALUES (1,10,100,1,'N'),(2,10,100,1,'N')`);
      await run(`INSERT INTO ${T(d, "QUOTATION_PAYMENT")} VALUES (20,10,'1','갑',  '100','', 'N','N','N'),(21,10,'2','을','200','','N','N','N'),(22,11,'','병','300','','N','N','N')`);
    }
    await appTables(names.live);
  }
  const logs = (kind = "중복의심") => all<{ tbl: string; pk: string }>(`SELECT tbl, pk FROM ${T(names.live, "app_sync_log")} WHERE kind = '${kind}' ORDER BY tbl, pk`);

  it("구버전 자료 기록이 비면 중복 의심·지운 프로젝트 기억 정리를 건너뛰고, 구버전 자료에 붙은 거짓 경보는 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const lv = names.live;
    // 구버전(cafe24) 페이먼트: 예전 인트라넷 20번과 업체·금액·지급일(빈칸)·프로젝트가 같다. 구버전 프로젝트 777은 지운 기억이 있다
    await run(`INSERT INTO ${T(lv, "QUOTATION_PAYMENT")} VALUES (${N + 9},10,'','갑','100','','Y','Y','Y')`);
    await run(`INSERT INTO ${T(lv, "app_project_gone")} (pro_num, project_name, noted_at) VALUES (777,'',NOW())`);
    // 기록이 비어 있는 채로(가져오기가 구버전 자료를 아직 넣지 못함) 돌면: 경보를 만들지 않고 기억도 지우지 않는다
    const r = await mergeAws(c!, names, { originKnown: false });
    expect(r.duplicates).toBe(0);
    expect(await logs()).toEqual([]);
    expect(await all(`SELECT pro_num FROM ${T(lv, "app_project_gone")}`)).toEqual([{ pro_num: 777 }]);
    // 예전에 이렇게 생긴 거짓 경보(12-17 13:35 회차)는, 기록을 갖춘 뒤 첫 회차가 지운다
    await run(`INSERT INTO ${T(lv, "app_sync_log")} (run_at, kind, tbl, pk, detail) VALUES (NOW(),'중복의심','QUOTATION_PAYMENT','${N + 9}','거짓'),(NOW(),'중복의심','fone_project','777','거짓')`);
    await run(`INSERT INTO ${T(lv, "app_cafe24_row")} (tbl, k, num) VALUES ('QUOTATION_PAYMENT', 9, ${N + 9}), ('fone_project', 777, 777)`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await logs()).toEqual([]);
    expect(await all(`SELECT pro_num FROM ${T(lv, "app_project_gone")}`)).toEqual([{ pro_num: 777 }]);
  });

  it("예전 인트라넷이 새 인트라넷에 이미 있는 이름의 업체·클라이언트·카드·분류를 새로 보내면 중복 의심으로 한 번 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const { live: lv, stage: st } = names;
    for (const d of Object.values(names)) {
      await run(`CREATE TABLE ${T(d, "fone_partners")} (num INT PRIMARY KEY, company VARCHAR(100))`);
      await run(`CREATE TABLE ${T(d, "fone_client")} (num INT PRIMARY KEY, partner_name VARCHAR(100), partner_id VARCHAR(45))`);
      await run(`CREATE TABLE ${T(d, "fone_card")} (num INT PRIMARY KEY, card_num VARCHAR(45), card_name VARCHAR(45))`);
      await run(`CREATE TABLE ${T(d, "REPORT_CATEGORY2")} (NUM INT PRIMARY KEY, CATE_NUM VARCHAR(45), SUBCATE_TIT VARCHAR(100))`);
      await run(`INSERT INTO ${T(d, "fone_partners")} VALUES (1, '전부터'), (2, '바뀔 이름')`);
      await run(`INSERT INTO ${T(d, "REPORT_CATEGORY2")} VALUES (1, '7', '무대')`);
    }
    // 새 인트라넷에서 등록. N+2 는 전부터 있던 업체의 다른 계좌 등록(화면이 허용한다)이라 알리지 않는다
    await run(`INSERT INTO ${T(lv, "fone_partners")} VALUES (${N + 1}, '(주)가나 기획'), (${N + 2}, '전부터'), (${N + 3}, '새이름'), (${N + 4}, '겹치지 않음')`);
    await run(`INSERT INTO ${T(lv, "fone_client")} VALUES (${N + 1}, 'ABC 상사', 'C01'), (${N + 2}, '다른 클라이언트', 'C02')`);
    await run(`INSERT INTO ${T(lv, "fone_card")} VALUES (${N + 1}, '7564', 'x')`);
    await run(`INSERT INTO ${T(lv, "REPORT_CATEGORY2")} VALUES (${N + 1}, '7', '조명'), (${N + 2}, '8', '음향')`);
    // 예전 인트라넷이 새로 등록하거나 이름을 바꿈
    await run(`INSERT INTO ${T(st, "fone_partners")} VALUES (3, '가나기획')`);
    await run(`UPDATE ${T(st, "fone_partners")} SET company = '새이름' WHERE num = 2`);
    await run(`INSERT INTO ${T(st, "fone_client")} VALUES (3, 'abc상사', 'C09')`);
    await run(`INSERT INTO ${T(st, "fone_card")} VALUES (3, '7564 ', 'y')`);
    await run(`INSERT INTO ${T(st, "REPORT_CATEGORY2")} VALUES (3, '7', '조명'), (4, '7', '음향')`);
    const r = await mergeAws(c!, names, { originKnown: true });
    const want = [
      { tbl: "fone_card", pk: String(N + 1) }, { tbl: "fone_client", pk: String(N + 1) },
      { tbl: "fone_partners", pk: String(N + 1) }, { tbl: "fone_partners", pk: String(N + 3) }, { tbl: "REPORT_CATEGORY2", pk: String(N + 1) },
    ];
    expect(await logs()).toEqual(want);
    expect(r.duplicates).toBe(5);
    expect((await all<{ d: string }>(`SELECT detail d FROM ${T(lv, "app_sync_log")} WHERE kind = '중복의심' AND tbl = 'fone_partners' AND pk = '${N + 1}'`))[0].d).toBe("예전 인트라넷 3번(「가나기획」)과 업체명이 같음: (주)가나 기획");
    await mergeAws(c!, names, { originKnown: true });
    expect(await logs()).toEqual(want);
  });

  it("날짜가 둘 다 비면 같은 프로젝트(페이먼트)·같은 클라이언트(프로젝트)일 때만 중복 의심", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const lv = names.live;
    // 새 인트라넷에서 만든 것: N+1 = 20번과 같은 프로젝트·업체·금액(지급일 둘 다 빈칸) → 의심, N+2 = 업체·금액은 같지만 다른 프로젝트 → 아님
    // N+3 = 지급일이 둘 다 적혀 같음 → 의심
    await run(`UPDATE ${T(names.stage, "QUOTATION_PAYMENT")} SET pay_date = '2026.12.05' WHERE num = 22`);
    await run(`UPDATE ${T(names.base, "QUOTATION_PAYMENT")} SET pay_date = '2026.12.05' WHERE num = 22`);
    await run(`UPDATE ${T(lv, "QUOTATION_PAYMENT")} SET pay_date = '2026.12.05' WHERE num = 22`);
    await run(`INSERT INTO ${T(lv, "QUOTATION_PAYMENT")} VALUES (${N + 1},10,'','갑','100',NULL,'N','N','N'),(${N + 2},11,'','갑','100','','N','N','N'),(${N + 3},10,'','병','300','2026.12.05','N','N','N')`);
    // 프로젝트: N+4 = 10번과 행사명·클라이언트 같음(날짜 둘 다 비움) → 의심, N+5 = 11번과 행사명 같지만 클라이언트 다름 → 아님
    // N+6 = 12번과 행사명·시작일 같음(종료일만 다름) → 의심 (행사일 칸은 「시작-종료」라 시작일 칸으로 견준다)
    await run(`INSERT INTO ${T(lv, "fone_project")} VALUES (${N + 4},'[26901] 행사','',NULL,'가사','N','N','N','N'),(${N + 5},'다른 행사',NULL,NULL,'다른사','N','N','N','N'),
      (${N + 6},'봄 행사','2026.04.06-2026.04.08','2026-04-06','라사','N','N','N','N')`);
    const r = await mergeAws(c!, names, { originKnown: true });
    expect(await logs()).toEqual([
      { tbl: "fone_project", pk: String(N + 4) },
      { tbl: "fone_project", pk: String(N + 6) },
      { tbl: "QUOTATION_PAYMENT", pk: String(N + 1) },
      { tbl: "QUOTATION_PAYMENT", pk: String(N + 3) },
    ]);
    expect(r.duplicates).toBe(4);
  });

  it("프로젝트 승인 네 칸은 묶음으로 받는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    // 예전 인트라넷: 10번 관리팀 승인. 새 인트라넷: 10번 팀장 승인을 풀음(반려) → 섞으면 「팀장 미승인·관리팀 승인」
    await run(`UPDATE ${T(names.stage, "fone_project")} SET confirm_admin = 'Y' WHERE pro_num = 10`);
    await run(`UPDATE ${T(names.live, "fone_project")} SET confirm_kuckjang = 'N' WHERE pro_num = 10`);
    // 11번은 예전 인트라넷에서만 대표 승인 → 그대로 받는다
    await run(`UPDATE ${T(names.stage, "fone_project")} SET confirm_ceo = 'Y' WHERE pro_num = 11`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT pro_num, confirm_manager m, confirm_kuckjang k, confirm_admin a, confirm_ceo c FROM ${T(names.live, "fone_project")} WHERE pro_num IN (10, 11) ORDER BY pro_num`)).toEqual([
      { pro_num: 10, m: "Y", k: "N", a: "N", c: "N" },
      { pro_num: 11, m: "Y", k: "Y", a: "Y", c: "Y" },
    ]);
    expect(await logs("양쪽수정")).toEqual([{ tbl: "fone_project", pk: "10" }]);
  });

  it("행사일 글자·시작일은 묶음으로 받는다: 한쪽은 시작일, 다른 쪽은 글자를 고쳐도 섞이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    // 예전 인트라넷: 12번 행사일을 2027년으로(글자·시작일 둘 다). 새 인트라넷: 같은 12번의 시작일만 다른 날로 고침
    await run(`UPDATE ${T(names.stage, "fone_project")} SET project_date = '2027.04.06-2027.04.07', project_edate = '2027-04-06' WHERE pro_num = 12`);
    await run(`UPDATE ${T(names.live, "fone_project")} SET project_edate = '2026-04-08' WHERE pro_num = 12`);
    await mergeAws(c!, names, { originKnown: true });
    // 새 인트라넷 값(두 칸 모두)을 지킨다: 글자만 2027년이 되지 않는다
    expect(await all(`SELECT project_date d, DATE_FORMAT(project_edate, '%Y-%m-%d') e FROM ${T(names.live, "fone_project")} WHERE pro_num = 12`)).toEqual([
      { d: "2026.04.06-2026.04.07", e: "2026-04-08" },
    ]);
    expect(await logs("양쪽수정")).toEqual([{ tbl: "fone_project", pk: "12" }]);
  });

  it("페이먼트 결재를 새 인트라넷 값으로 두면 그 견적 줄 상태도 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const lv = names.live, st = names.stage;
    // 20번(줄 1): 예전 인트라넷에서 승인(결재·줄 상태), 새 인트라넷에서는 금액을 고침 → 결재 묶음은 새 인트라넷 값, 줄 상태도 그대로여야 한다
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_MANAGER='Y', PAY_STATUS='Y' WHERE num = 20`);
    await run(`UPDATE ${T(st, "QUOTATION_LINE")} SET pay_status='Y' WHERE num = 1`);
    await run(`UPDATE ${T(lv, "QUOTATION_PAYMENT")} SET pay_money='150' WHERE num = 20`);
    // 21번(줄 2): 예전 인트라넷에서만 승인 → 둘 다 받는다
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_MANAGER='Y', PAY_STATUS='Y' WHERE num = 21`);
    await run(`UPDATE ${T(st, "QUOTATION_LINE")} SET pay_status='Y' WHERE num = 2`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num, pay_money, REQ_MANAGER, PAY_STATUS FROM ${T(lv, "QUOTATION_PAYMENT")} WHERE num IN (20,21) ORDER BY num`)).toEqual([
      { num: 20, pay_money: "150", REQ_MANAGER: "N", PAY_STATUS: "N" },
      { num: 21, pay_money: "200", REQ_MANAGER: "Y", PAY_STATUS: "Y" },
    ]);
    expect(await all(`SELECT num, pay_status FROM ${T(lv, "QUOTATION_LINE")} ORDER BY num`)).toEqual([{ num: 1, pay_status: "N" }, { num: 2, pay_status: "Y" }]);
    expect(await logs("양쪽수정")).toEqual([{ tbl: "QUOTATION_LINE", pk: "1" }, { tbl: "QUOTATION_PAYMENT", pk: "20" }]);
    // 결재 칸을 예전 인트라넷 값으로 바꾼 21번만 결재 기록에 「예전 인트라넷에서 바뀜」이 남는다 (결재란이 옛 결재자 이름을 보이지 않게)
    expect(await all(`SELECT target, target_num, action, actor_name, reason FROM ${T(lv, "app_approval_log")} ORDER BY id`)).toEqual([
      // 요청 칸이 켜졌으므로 며칠째 기다리는지는 이때부터 센다
      { target: "payment", target_num: 21, action: "oldIntranet", actor_name: "예전 인트라넷", reason: "승인요청" },
    ]);
    // 다시 돌려도(바뀐 것 없음) 더 남기지 않는다
    await mergeAws(c!, names, { originKnown: true });
    expect((await all(`SELECT id FROM ${T(lv, "app_approval_log")}`)).length).toBe(1);
  });
  it("가져오기가 결재자·승인 상태를 바꾼 페이먼트만 「팀장 결재를 한 팀」 기록을 지운다(승인 상태가 같아도 승인한 사람이 바뀌면 지움)", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const { live: lv, stage: st } = names;
    for (const d of Object.values(names)) {
      await run(`ALTER TABLE ${T(d, "QUOTATION_PAYMENT")} ADD REQ_MANAGER_ID VARCHAR(45)`);
      await run(`UPDATE ${T(d, "QUOTATION_PAYMENT")} SET PAY_STATUS='Y', REQ_MANAGER='Y', REQ_MANAGER_ID='kim'`);
    }
    await run(createTableSql("app_payment_team", lv));
    await run(`INSERT INTO ${T(lv, "app_payment_team")} VALUES (20,'옛팀',NOW()),(21,'옛팀',NOW()),(22,'옛팀',NOW())`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_MANAGER_ID='lee' WHERE num = 20`); // 반려 뒤 다른 팀장이 다시 승인
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_MANAGER='N', PAY_STATUS='R' WHERE num = 21`); // 반려
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET com_name='병2' WHERE num = 22`); // 결재와 상관없는 수정
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT pay_num FROM ${T(lv, "app_payment_team")} ORDER BY pay_num`)).toEqual([{ pay_num: 22 }]);
    expect(await all(`SELECT com_name n FROM ${T(lv, "QUOTATION_PAYMENT")} WHERE num = 22`)).toEqual([{ n: "병2" }]);
  });
  it("이미 「-」로 적힌 가져오기 기록은 자동 작업 아이디로 바뀌고, 다른 기록과 두 번째 실행은 그대로다(sql/105)", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const lv = names.live, A = T(lv, "app_audit_log");
    await run(`DROP TABLE IF EXISTS ${A}`);
    await run(createTableSql("app_audit_log", lv));
    await run(`INSERT INTO ${A} (created_at, actor_id, actor_name, kind, action, title) VALUES (NOW(), '-', '예전 인트라넷', 'partner', '수정', 'a'), (NOW(), 'kim', '김', 'partner', '수정', 'b')`);
    const up105 = schemaFiles().find((x) => x.file === "105_audit_sync_actor.sql")!.statements;
    for (let i = 0; i < 2; i++) for (const x of up105) await run(x.replace("UPDATE app_audit_log", `UPDATE ${A}`));
    expect(await all(`SELECT actor_id a, title FROM ${A} ORDER BY id`)).toEqual([{ a: SYSTEM_ACTOR, title: "a" }, { a: "kim", title: "b" }]);
  });
  it("관리팀·대표 승인만 넘어오면 「팀장 결재를 한 팀」 기록을 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const { live: lv, stage: st } = names;
    for (const d of Object.values(names)) {
      await run(`ALTER TABLE ${T(d, "QUOTATION_PAYMENT")} ADD REQ_MANAGER_ID VARCHAR(45)`);
      await run(`UPDATE ${T(d, "QUOTATION_PAYMENT")} SET PAY_STATUS='Y', REQ_MANAGER='Y', REQ_ADMIN='N', REQ_CEO='N', REQ_MANAGER_ID='kim'`);
    }
    await run(createTableSql("app_payment_team", lv));
    await run(`INSERT INTO ${T(lv, "app_payment_team")} VALUES (20,'기획팀',NOW()),(21,'기획팀',NOW()),(22,'기획팀',NOW())`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_ADMIN='Y' WHERE num = 20`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_ADMIN='Y', REQ_CEO='Y' WHERE num = 21`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num, REQ_ADMIN a, REQ_CEO c FROM ${T(lv, "QUOTATION_PAYMENT")} WHERE num < 23 ORDER BY num`)).toEqual([{ num: 20, a: "Y", c: "N" }, { num: 21, a: "Y", c: "Y" }, { num: 22, a: "N", c: "N" }]);
    expect(await all(`SELECT pay_num FROM ${T(lv, "app_payment_team")} ORDER BY pay_num`)).toEqual([{ pay_num: 20 }, { pay_num: 21 }, { pay_num: 22 }]);
  });
  it("치울 기록을 고른 뒤 직원이 건을 바꿔 치우지 않게 됐으면, 지웠다는 변경 기록도 남기지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const lv = names.live;
    // 덤프에서 바뀌지 않아 가져오기가 잠그지 않는 건: 반려된 20번의 지급예정일, 행사 해가 이월한 해가 된 10번의 이월
    for (const d of Object.values(names)) {
      await run(`UPDATE ${T(d, "QUOTATION_PAYMENT")} SET PAY_STATUS='R' WHERE num = 20`);
      await run(`UPDATE ${T(d, "fone_project")} SET project_edate='2027-01-05' WHERE pro_num = 10`);
    }
    for (const x of ["app_payment_due", "app_project_carry", "app_audit_log"]) {
      await run(`DROP TABLE IF EXISTS ${T(lv, x)}`);
      await run(createTableSql(x, lv));
    }
    await run(`INSERT INTO ${T(lv, "app_payment_due")} (pay_num, due_date) VALUES (20, '2026-12-10')`);
    await run(`INSERT INTO ${T(lv, "app_project_carry")} (pro_num, to_year) VALUES (10, 2027)`);
    const staff = await pool().getConnection();
    const did: string[] = [];
    // 지우는 문장 바로 앞에 직원의 저장이 끼어든다
    const between = new Proxy(c!, { get: (o, k) => {
      const v = Reflect.get(o, k);
      if (typeof v !== "function") return v;
      if (k !== "query") return v.bind(o);
      return async (sql: string, p?: unknown[]) => {
        if (/^DELETE x FROM .*app_payment_due/.test(sql)) did.push(String((await staff.query(`UPDATE ${T(lv, "QUOTATION_PAYMENT")} SET PAY_STATUS='Y' WHERE num = 20`)) && "due"));
        if (/^DELETE x FROM .*app_project_carry/.test(sql) && sql.includes("to_year")) did.push(String((await staff.query(`UPDATE ${T(lv, "fone_project")} SET project_edate='2026-12-30' WHERE pro_num = 10`)) && "carry"));
        return o.query(sql, p);
      };
    } });
    try {
      await mergeAws(between, names, { originKnown: true });
    } finally {
      staff.release();
    }
    expect(did.sort()).toEqual(["carry", "due"]);
    expect(await all(`SELECT pay_num n FROM ${T(lv, "app_payment_due")} UNION ALL SELECT pro_num FROM ${T(lv, "app_project_carry")}`)).toEqual([{ n: 20 }, { n: 10 }]);
    expect(await all(`SELECT title FROM ${T(lv, "app_audit_log")}`)).toEqual([]);
  });
  it("바뀔 프로젝트를 견적 항목보다 먼저 잠근다: 프로젝트를 잡은 저장이 있으면 견적 항목을 잡지 않고 기다려 교착이 없다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const { live: lv, stage: st } = names;
    await run(`UPDATE ${T(st, "fone_project")} SET client='새사' WHERE pro_num = 10`);
    await run(`UPDATE ${T(st, "QUOTATION_LINE")} SET quo_price=999 WHERE num = 1`);
    const save = await pool().getConnection();
    try {
      await save.query("SET SESSION innodb_lock_wait_timeout = 3");
      await save.beginTransaction();
      await save.query(`SELECT * FROM ${T(lv, "fone_project")} WHERE pro_num = 10 FOR UPDATE`);
      // 기다리는 동안 난 오류도 받아 두었다가 아래에서 단언한다
      const merging = mergeAws(c!, names, { originKnown: true }).then(() => null, (e: unknown) => e);
      await new Promise((ok) => setTimeout(ok, 700));
      // 화면 저장의 다음 차례: 견적 항목. 가져오기가 이미 잡고 있으면 서로 기다린다
      await save.query(`UPDATE ${T(lv, "QUOTATION_LINE")} SET quo_soo=2 WHERE num = 2`);
      await save.query(`SELECT * FROM ${T(lv, "QUOTATION_LINE")} WHERE num = 1 FOR UPDATE`);
      await save.commit();
      expect(await merging).toBeNull();
    } finally {
      await save.rollback();
      await save.query("SET SESSION innodb_lock_wait_timeout = DEFAULT");
      save.release();
    }
    expect(await all(`SELECT client FROM ${T(lv, "fone_project")} WHERE pro_num = 10`)).toEqual([{ client: "새사" }]);
    expect(await all(`SELECT quo_price p FROM ${T(lv, "QUOTATION_LINE")} WHERE num = 1`)).toEqual([{ p: 999 }]);
  });
  it("프로젝트를 먼저 잠근 화면 저장이 줄까지 고치는 동안, 반영은 줄을 잠근 채 프로젝트를 기다리지 않는다(교착 없음)", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const lv = names.live, st = names.stage;
    await run(`UPDATE ${T(st, "QUOTATION_LINE")} SET quo_price = 150 WHERE num = 1`);
    await run(`UPDATE ${T(st, "fone_project")} SET client = '라사' WHERE pro_num = 10`);
    const me = await pool().getConnection();
    try {
      await me.beginTransaction();
      await me.query(`SELECT 1 FROM ${T(lv, "fone_project")} WHERE pro_num = 10 FOR UPDATE`);
      let ended = false;
      const merging = mergeAws(c!, names, { originKnown: true }).finally(() => { ended = true; });
      await new Promise((r) => setTimeout(r, 1500));
      expect(ended).toBe(false); // 프로젝트를 기다리는 중
      await me.query("SET SESSION innodb_lock_wait_timeout = 3");
      await me.query(`UPDATE ${T(lv, "QUOTATION_LINE")} SET quo_soo = 2 WHERE num = 1`); // 줄은 비어 있어 바로 고친다
      await me.commit();
      await merging;
    } finally {
      await me.rollback();
      me.destroy();
    }
    expect((await all<{ client: string }>(`SELECT client FROM ${T(lv, "fone_project")} WHERE pro_num = 10`))[0].client).toBe("라사");
  });
  it("진행 상태가 빈 값 → N 으로만 바뀐 것은 결재가 바뀐 것이 아니다: 받되 「예전 인트라넷에서 바뀜」을 남기지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const { live: lv, stage: st, base: bs } = names;
    for (const d of [lv, bs, st]) await run(`UPDATE ${T(d, "QUOTATION_PAYMENT")} SET PAY_STATUS='', REQ_MANAGER='N', REQ_ADMIN='N', REQ_CEO='N' WHERE num IN (20, 21)`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET PAY_STATUS='N' WHERE num = 21`);
    // 20번은 진짜 결재 변경(예전 인트라넷에서 반려) → 남긴다
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET PAY_STATUS='R' WHERE num = 20`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num, PAY_STATUS FROM ${T(lv, "QUOTATION_PAYMENT")} WHERE num IN (20, 21) ORDER BY num`)).toEqual([
      { num: 20, PAY_STATUS: "R" }, { num: 21, PAY_STATUS: "N" },
    ]);
    expect(await all(`SELECT target_num FROM ${T(lv, "app_approval_log")} ORDER BY id`)).toEqual([{ target_num: 20 }]);
  });
  it("줄 여럿을 묶은 페이먼트는 한 줄이라도 새 인트라넷 값을 두면 그 페이먼트의 줄을 하나도 받지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const { live: lv, stage: st, base: bs } = names;
    // 페이먼트 23 = 줄 3·4. 예전 인트라넷: 결재·두 줄 모두 승인. 새 인트라넷: 줄 3만 반려
    for (const d of [lv, st, bs]) {
      await run(`INSERT INTO ${T(d, "QUOTATION_LINE")} VALUES (3,10,100,1,'N'),(4,10,100,1,'N')`);
      await run(`INSERT INTO ${T(d, "QUOTATION_PAYMENT")} VALUES (23,10,'3,4','정','400','','N','N','N')`);
    }
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_MANAGER='Y', PAY_STATUS='Y' WHERE num = 23`);
    await run(`UPDATE ${T(st, "QUOTATION_LINE")} SET pay_status='Y' WHERE num IN (3, 4)`);
    await run(`UPDATE ${T(lv, "QUOTATION_LINE")} SET pay_status='R' WHERE num = 3`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num, pay_status FROM ${T(lv, "QUOTATION_LINE")} WHERE num IN (3, 4) ORDER BY num`)).toEqual([{ num: 3, pay_status: "R" }, { num: 4, pay_status: "N" }]);
    expect(await all(`SELECT PAY_STATUS FROM ${T(lv, "QUOTATION_PAYMENT")} WHERE num = 23`)).toEqual([{ PAY_STATUS: "N" }]);
  });

  it("예전 인트라넷에서 지운 페이먼트: 새 인트라넷에서 고쳐 남기면 줄 상태도 받지 않고, 줄 상태를 남기면 페이먼트도 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const { live: lv, stage: st, base: bs } = names;
    // 두 줄 모두 결재 중('Y')이던 것을 예전 인트라넷에서 페이먼트를 지우고 줄을 「페이먼트 등록 전」('N')으로 되돌림
    for (const d of [lv, bs]) await run(`UPDATE ${T(d, "QUOTATION_LINE")} SET pay_status='Y'`);
    await run(`DELETE FROM ${T(st, "QUOTATION_PAYMENT")} WHERE num IN (20, 21)`);
    // 20번: 새 인트라넷에서 금액을 고침 → 페이먼트를 남기므로 줄 1도 'Y' 그대로
    await run(`UPDATE ${T(lv, "QUOTATION_PAYMENT")} SET pay_money='150' WHERE num = 20`);
    // 21번: 새 인트라넷에서 줄 2를 반려('R') → 줄 상태를 남기므로 페이먼트 21도 지우지 않는다
    await run(`UPDATE ${T(lv, "QUOTATION_LINE")} SET pay_status='R' WHERE num = 2`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num, pay_status FROM ${T(lv, "QUOTATION_LINE")} ORDER BY num`)).toEqual([{ num: 1, pay_status: "Y" }, { num: 2, pay_status: "R" }]);
    expect(await all(`SELECT num FROM ${T(lv, "QUOTATION_PAYMENT")} WHERE num IN (20, 21) ORDER BY num`)).toEqual([{ num: 20 }, { num: 21 }]);
    expect(await logs("삭제안함")).toEqual([{ tbl: "QUOTATION_PAYMENT", pk: "20" }, { tbl: "QUOTATION_PAYMENT", pk: "21" }]);
  });

  it("지울 때도 덩어리의 남는 쪽을 따른다: 새 인트라넷에서만 반려한 줄의 페이먼트, 남는 페이먼트가 가리키는 줄은 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const { live: lv, stage: st } = names;
    // 20번: 예전 인트라넷은 페이먼트만 지움(줄 1 상태는 그대로 'N'), 새 인트라넷은 줄 1을 반려('R') → 페이먼트 20 남김
    await run(`DELETE FROM ${T(st, "QUOTATION_PAYMENT")} WHERE num = 20`);
    await run(`UPDATE ${T(lv, "QUOTATION_LINE")} SET pay_status='R' WHERE num = 1`);
    // 21번: 예전 인트라넷은 페이먼트와 줄 2를 함께 지움, 새 인트라넷은 페이먼트 금액만 고침 → 페이먼트를 남기므로 줄 2도 남김
    await run(`DELETE FROM ${T(st, "QUOTATION_PAYMENT")} WHERE num = 21`);
    await run(`DELETE FROM ${T(st, "QUOTATION_LINE")} WHERE num = 2`);
    await run(`UPDATE ${T(lv, "QUOTATION_PAYMENT")} SET pay_money='250' WHERE num = 21`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num FROM ${T(lv, "QUOTATION_PAYMENT")} WHERE num IN (20, 21) ORDER BY num`)).toEqual([{ num: 20 }, { num: 21 }]);
    expect(await all(`SELECT num, pay_status FROM ${T(lv, "QUOTATION_LINE")} ORDER BY num`)).toEqual([{ num: 1, pay_status: "R" }, { num: 2, pay_status: "N" }]);
  });

  it("남는 페이먼트가 가리키는 다른 줄도 지우지 않는다(줄 상태 때문에 남는 페이먼트 포함)", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const { live: lv, stage: st, base: bs } = names;
    // 페이먼트 20 = 줄 1·2. 예전 인트라넷: 페이먼트 20과 줄 2를 지움. 새 인트라넷: 줄 1만 반려 → 페이먼트 20이 남으므로 줄 2도 남긴다
    for (const d of [lv, st, bs]) await run(`UPDATE ${T(d, "QUOTATION_PAYMENT")} SET quo_num = IF(num = 20, '1,2', '') WHERE num IN (20, 21)`);
    await run(`DELETE FROM ${T(st, "QUOTATION_PAYMENT")} WHERE num = 20`);
    await run(`DELETE FROM ${T(st, "QUOTATION_LINE")} WHERE num = 2`);
    await run(`UPDATE ${T(lv, "QUOTATION_LINE")} SET pay_status='R' WHERE num = 1`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num FROM ${T(lv, "QUOTATION_PAYMENT")} WHERE num = 20`)).toEqual([{ num: 20 }]);
    expect(await all(`SELECT num FROM ${T(lv, "QUOTATION_LINE")} ORDER BY num`)).toEqual([{ num: 1 }, { num: 2 }]);
  });

  it("새 인트라넷에서 손대지 않은 덩어리는 예전 인트라넷에서 지운 대로 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const { live: lv, stage: st } = names;
    await run(`DELETE FROM ${T(st, "QUOTATION_PAYMENT")} WHERE num = 21`);
    await run(`DELETE FROM ${T(st, "QUOTATION_LINE")} WHERE num = 2`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT num FROM ${T(lv, "QUOTATION_PAYMENT")} WHERE num = 21`)).toEqual([]);
    expect(await all(`SELECT num FROM ${T(lv, "QUOTATION_LINE")} WHERE num = 2`)).toEqual([]);
  });

  it("가져올 것이 없는 회차도 거짓 중복 의심을 지운다 (clearFalseDuplicates)", async (ctx) => {
    if (!up) return ctx.skip();
    await setup();
    const lv = names.live;
    await run(`INSERT INTO ${T(lv, "app_sync_log")} (run_at, kind, tbl, pk, detail) VALUES (NOW(),'중복의심','QUOTATION_PAYMENT','${N + 9}','거짓'),(NOW(),'중복의심','QUOTATION_PAYMENT','${N + 8}','진짜')`);
    await run(`INSERT INTO ${T(lv, "app_cafe24_row")} (tbl, k, num) VALUES ('QUOTATION_PAYMENT', 9, ${N + 9})`);
    expect(await clearFalseDuplicates(c!, lv)).toBe(1);
    expect(await logs()).toEqual([{ tbl: "QUOTATION_PAYMENT", pk: String(N + 8) }]);
  });
});

describe("예전 인트라넷에서 온 것도 결재 화면 표시에 맞게 남긴다", () => {
  const T = (d: string, x: string) => `\`${d}\`.${x}`;
  const { live: lv, base: bs, stage: st } = names;
  /** 세 DB에 같은 표와 줄을 만들고, live 에 app_ 표를 더한다 */
  async function setup(sql: (d: string) => string[], extra: string[] = []) {
    for (const d of [lv, bs, st]) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      for (const x of sql(d)) await run(x);
    }
    await appTables(lv);
    for (const x of extra) await run(createTableSql(x, lv));
  }
  const PAY = `(num INT PRIMARY KEY, pro_num INT, com_name VARCHAR(45), app_date DATETIME, PAY_STATUS VARCHAR(2), REQ_MANAGER VARCHAR(2), REQ_ADMIN VARCHAR(2), REQ_CEO VARCHAR(2))`;
  const PROJ = `(pro_num INT PRIMARY KEY, project_name VARCHAR(100), confirm_manager VARCHAR(2), confirm_kuckjang VARCHAR(2), confirm_admin VARCHAR(2), confirm_ceo VARCHAR(2))`;

  it("업체 계좌·새 업체·업체명 바뀜을 변경 기록에 남겨 결재 화면이 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup((d) => [
      `CREATE TABLE ${T(d, "fone_partners")} (num INT PRIMARY KEY, company VARCHAR(45), contact_name VARCHAR(45), contact_phone VARCHAR(45), contact_hphone VARCHAR(45), account_number VARCHAR(100))`,
      `INSERT INTO ${T(d, "fone_partners")} VALUES (1,'가기획','','','','신한 110-111-1111 가'),(2,'옛이름','','','','신한 110-222-2222 나'),(3,'다기획','','','','신한 110-333-3333 다'),(5,'마기획','','','','신한 110-555-5555 마')`,
      `CREATE TABLE ${T(d, "QUOTATION_PAYMENT")} ${PAY}`,
      `INSERT INTO ${T(d, "QUOTATION_PAYMENT")} VALUES (1,1,'나기획','2020-01-01','N','N','N','N'),(2,1,'라기획','2020-01-01','N','N','N','N')`,
    ], ["app_audit_log", "app_payment_partner"]);
    const P = T(st, "fone_partners");
    await run(`UPDATE ${P} SET account_number='국민 220-999-9876 가' WHERE num = 1`);
    await run(`UPDATE ${P} SET company='나기획' WHERE num = 2`);
    await run(`UPDATE ${P} SET contact_phone='02-1' WHERE num = 3`); // 연락처만: 남기지 않는다
    await run(`INSERT INTO ${P} VALUES (4,'라기획','','','','우리 1002-444-4444 라')`);
    // 5: 양쪽에서 계좌를 다르게 고침 → 새 인트라넷 값을 두므로 바뀐 것이 없다
    await run(`UPDATE ${P} SET account_number='우리 1 마' WHERE num = 5`);
    await run(`UPDATE ${T(lv, "fone_partners")} SET account_number='하나 2 마' WHERE num = 5`);
    await mergeAws(c!, names, { originKnown: true });
    const log = await all<{ target_num: number; action: string; actor_name: string; detail: string }>(`SELECT target_num, action, actor_name, detail FROM ${T(lv, "app_audit_log")} WHERE kind = 'partner' ORDER BY target_num`);
    expect(log.map((x) => [x.target_num, x.action, x.actor_name, JSON.parse(x.detail)])).toEqual([
      [1, "수정", "예전 인트라넷", { changes: { account_number: ["신한 ***-***-1111 가", "국민 ***-***-9876 가"] } }],
      [2, "수정", "예전 인트라넷", { changes: { company: ["옛이름", "나기획"] } }],
      [4, "추가", "예전 인트라넷", { values: { company: "라기획", account_number: "우리 ****-***-4444 라" } }],
    ]);
    const [[{ db }]] = (await run("SELECT DATABASE() db")) as unknown as [{ db: string }[]];
    await run(`USE \`${lv}\``);
    try {
      const find = (x: string) => accountEdited(x, undefined, c!);
      expect(await find("가기획")).toMatchObject({ kind: "account", who: "예전 인트라넷", after: "국민 ***-***-9876 가" });
      expect(await find("나기획")).toMatchObject({ kind: "renamed", who: "예전 인트라넷", before: "옛이름" });
      expect(await find("라기획")).toMatchObject({ kind: "added", who: "예전 인트라넷" });
      expect(await find("다기획")).toBeNull();
      expect(await find("마기획")).toBeNull();
    } finally {
      await run(`USE \`${db}\``);
    }
  });

  it("두 회차 사이에 반려하고 다시 올린 것(요청 칸은 켜진 채 뒤 승인이 풀림)도 승인요청으로 적는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup((d) => [
      `CREATE TABLE ${T(d, "fone_project")} ${PROJ}`, `CREATE TABLE ${T(d, "QUOTATION_PAYMENT")} ${PAY}`,
      `INSERT INTO ${T(d, "fone_project")} VALUES (10,'[26001] 가','Y','Y','N','N'),(11,'[26002] 나','Y','N','N','N')`,
      `INSERT INTO ${T(d, "QUOTATION_PAYMENT")} VALUES (20,10,'가',NULL,'Y','Y','N','N'),(21,10,'나',NULL,'Y','N','Y','N'),(22,10,'다',NULL,'Y','N','N','N'),(23,10,'라',NULL,'Y','Y','N','N')`,
    ]);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_MANAGER='N' WHERE num = 20`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_ADMIN='N' WHERE num = 21`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_MANAGER='Y' WHERE num = 22`); // 승인만 더해짐
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET PAY_STATUS='R', REQ_MANAGER='N' WHERE num = 23`); // 반려된 채
    await run(`UPDATE ${T(st, "fone_project")} SET confirm_kuckjang='N' WHERE pro_num = 10`);
    await run(`UPDATE ${T(st, "fone_project")} SET confirm_kuckjang='Y' WHERE pro_num = 11`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT target_num n, reason FROM ${T(lv, "app_approval_log")} ORDER BY target_num`)).toEqual([
      { n: 10, reason: "승인요청" }, { n: 11, reason: null },
      { n: 20, reason: "승인요청" }, { n: 21, reason: "승인요청" }, { n: 22, reason: null }, { n: 23, reason: null },
    ]);
  });

  it("반려한 뒤 예전 인트라넷에서 결재가 바뀐 페이먼트는 반려할 때의 내용을 같은 회차에 치운다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup((d) => [
      `CREATE TABLE ${T(d, "fone_project")} ${PROJ}`, `CREATE TABLE ${T(d, "QUOTATION_PAYMENT")} ${PAY}`,
      `INSERT INTO ${T(d, "fone_project")} VALUES (10,'[26001] 가','Y','Y','N','N')`,
      `INSERT INTO ${T(d, "QUOTATION_PAYMENT")} VALUES (20,10,'가',NULL,'R','N','N','N'),(21,10,'나',NULL,'R','N','N','N'),(22,10,'다',NULL,'R','N','N','N')`,
    ], ["app_payment_reject"]);
    await run(`INSERT INTO ${T(lv, "app_payment_reject")} VALUES (20,'{}','2026-01-02 00:00:00'),(21,'{}','2026-01-02 00:00:00'),(22,'{}','2026-01-02 00:00:00')`);
    // 22: 예전 인트라넷에서 바뀐 것이 반려보다 앞섬 → 남긴다
    await run(`INSERT INTO ${T(lv, "app_approval_log")} (target, target_num, pro_num, action, actor_id, created_at) VALUES ('payment',22,10,'oldIntranet','','2026-01-01 00:00:00')`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET PAY_STATUS='Y' WHERE num = 20`);
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT pay_num FROM ${T(lv, "app_payment_reject")} ORDER BY pay_num`)).toEqual([{ pay_num: 21 }, { pay_num: 22 }]);
  });

  it("직원 저장과 교착이 나 되돌려지면 한 번 다시 하고, 건수는 겹쳐 세지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const TBL = `(num INT PRIMARY KEY, name VARCHAR(50))`;
    await setup((d) => ["a_item", "b_item"].flatMap((x) => [`CREATE TABLE ${T(d, x)} ${TBL}`, `INSERT INTO ${T(d, x)} VALUES (1,'가')`]));
    await run(`CREATE TABLE ${T(lv, "app_heavy")} (n INT PRIMARY KEY)`);
    for (const x of ["a_item", "b_item"]) await run(`UPDATE ${T(st, x)} SET name='나' WHERE num = 1`);
    const me = await pool().getConnection();
    const logs: string[] = [];
    try {
      await me.beginTransaction();
      // 고친 줄이 많은 쪽은 DB가 되돌리지 않는다: 반영 쪽이 되돌려지게 한다
      await me.query(`INSERT INTO ${T(lv, "app_heavy")} WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 900) SELECT n FROM s`);
      await me.query(`SELECT 1 FROM ${T(lv, "b_item")} WHERE num = 1 FOR UPDATE`);
      const merging = mergeAws(c!, names, { originKnown: true }, (m) => logs.push(m));
      merging.catch((e) => e); // 아래에서 결과를 단언한다. 기다리는 사이 「처리 안 된 거절」로 멈추지 않게만 한다
      await new Promise((r) => setTimeout(r, 1500)); // 반영은 a_item 을 고치고 b_item 을 기다리는 중
      await me.query(`SELECT 1 FROM ${T(lv, "a_item")} WHERE num = 1 FOR UPDATE`);
      await me.commit();
      const r = await merging;
      expect(logs.filter((m) => m.includes("교착"))).toHaveLength(1);
      expect({ u: r.updated, c: r.conflicts, t: r.tables.map((x) => x.table) }).toEqual({ u: 2, c: 0, t: ["a_item", "b_item"] });
    } finally {
      await me.rollback();
      me.destroy();
    }
    for (const x of ["a_item", "b_item"]) expect(await all(`SELECT name FROM ${T(lv, x)}`)).toEqual([{ name: "나" }]);
  });

  // 값만 바뀐 줄은 프로젝트를 잠그지 않는다(결정 2026-12-29 작업 모으기): 예전엔 지금 붙어 있는 프로젝트까지 잠가 그 프로젝트의 승인을 기다렸다
  it("새 인트라넷에서 다른 프로젝트로 옮긴 줄이 값만 바뀌면 그 프로젝트의 저장을 기다리지 않고, 옮긴 것은 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup((d) => [
      `CREATE TABLE ${T(d, "fone_project")} ${PROJ}`, `CREATE TABLE ${T(d, "CARD_USED")} (num INT PRIMARY KEY, event_num INT, memo VARCHAR(50))`,
      `INSERT INTO ${T(d, "fone_project")} VALUES (10,'[26001] 가','N','N','N','N'),(11,'[26002] 나','N','N','N','N')`, `INSERT INTO ${T(d, "CARD_USED")} VALUES (1,10,'a')`,
    ]);
    await run(`UPDATE ${T(lv, "CARD_USED")} SET event_num = 11 WHERE num = 1`);
    await run(`UPDATE ${T(st, "CARD_USED")} SET memo = 'b' WHERE num = 1`);
    const me = await pool().getConnection();
    try {
      await me.beginTransaction();
      await me.query(`SELECT 1 FROM ${T(lv, "fone_project")} WHERE pro_num = 11 FOR UPDATE`);
      await mergeAws(c!, names, { originKnown: true }); // 기다리면 잠금 대기 한도에서 실패한다
      await me.commit();
    } finally {
      await me.rollback();
      me.destroy();
    }
    expect(await all(`SELECT event_num, memo FROM ${T(lv, "CARD_USED")}`)).toEqual([{ event_num: 11, memo: "b" }]);
  });
});

describe("예전 인트라넷 반영 중의 결재·지급희망일 사유·대표 본인 건", () => {
  const T = (d: string, x: string) => `\`${d}\`.${x}`;
  const { live: lv, base: bs, stage: st } = names;
  async function setup(sql: (d: string) => string[], extra: string[] = []) {
    for (const d of [lv, bs, st]) {
      await run(`DROP DATABASE IF EXISTS \`${d}\``);
      await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
      for (const x of sql(d)) await run(x);
    }
    await appTables(lv);
    for (const x of extra) await run(createTableSql(x, lv));
  }
  const PROJ = `(pro_num INT PRIMARY KEY, project_name VARCHAR(100), confirm_manager VARCHAR(2), confirm_kuckjang VARCHAR(2), confirm_admin VARCHAR(2), confirm_ceo VARCHAR(2))`;
  const PAY = `(num INT PRIMARY KEY, pro_num INT, com_name VARCHAR(45), quo_num VARCHAR(45), pay_money VARCHAR(45), pay_date VARCHAR(45), pay_low_title VARCHAR(45), app_date DATETIME, PAY_STATUS VARCHAR(2), REQ_MANAGER VARCHAR(2), REQ_ADMIN VARCHAR(2), REQ_CEO VARCHAR(2))`;
  const pay = (n: number, quo = "", date = "2026-05-01", flags = "'Y','N','N','N'") => `(${n},10,'업체${n}','${quo}','100','${date}','',NULL,${flags})`;

  it("반영하는 사이 직원이 새 인트라넷에서 한 결재는 예전 인트라넷 것으로 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup((d) => [
      `CREATE TABLE ${T(d, "fone_project")} ${PROJ}`, `CREATE TABLE ${T(d, "QUOTATION_PAYMENT")} ${PAY}`, `CREATE TABLE ${T(d, "QUOTATION_LINE")} (num INT PRIMARY KEY, quo_company VARCHAR(50))`,
      `INSERT INTO ${T(d, "fone_project")} VALUES (10,'[26001] 가','Y','N','N','N'),(11,'[26002] 나','Y','N','N','N')`,
      `INSERT INTO ${T(d, "QUOTATION_PAYMENT")} VALUES ${pay(20)},${pay(21)},${pay(22)}`, `INSERT INTO ${T(d, "QUOTATION_LINE")} VALUES (1,'가')`,
    ]);
    await run(`UPDATE ${T(st, "QUOTATION_LINE")} SET quo_company='나' WHERE num = 1`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET REQ_MANAGER='Y' WHERE num = 20`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET com_name='다른업체' WHERE num = 22`); // 그 사이 새 인트라넷에서 승인하면 승인한 내용을 둔다
    const me = await pool().getConnection();
    try {
      await me.beginTransaction();
      await me.query(`SELECT 1 FROM ${T(lv, "QUOTATION_LINE")} WHERE num = 1 FOR UPDATE`);
      let ended = false;
      const merging = mergeAws(c!, names, { originKnown: true }).finally(() => { ended = true; });
      merging.catch((e) => e); // 아래에서 결과를 단언한다. 기다리는 사이 「처리 안 된 거절」로 멈추지 않게만 한다
      await new Promise((r) => setTimeout(r, 1500)); // 반영은 페이먼트보다 먼저 고치는 견적 항목을 기다리는 중
      expect(ended).toBe(false);
      await me.query(`UPDATE ${T(lv, "QUOTATION_PAYMENT")} SET REQ_MANAGER='Y' WHERE num IN (21, 22)`);
      await me.query(`UPDATE ${T(lv, "fone_project")} SET confirm_kuckjang='Y' WHERE pro_num = 11`);
      await me.commit();
      await merging;
    } finally {
      await me.rollback();
      me.destroy();
    }
    expect(await all(`SELECT target, target_num n FROM ${T(lv, "app_approval_log")} WHERE action = 'oldIntranet'`)).toEqual([{ target: "payment", n: 20 }]);
    expect(await all(`SELECT num, com_name, REQ_MANAGER m FROM ${T(lv, "QUOTATION_PAYMENT")} WHERE num > 20 ORDER BY num`)).toEqual([{ num: 21, com_name: "업체21", m: "Y" }, { num: 22, com_name: "업체22", m: "Y" }]);
  });

  it("예전 인트라넷에서 지급희망일이 바뀌면 옛 날짜의 사유를 치우고, 날짜가 그대로면 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup((d) => [`CREATE TABLE ${T(d, "fone_project")} ${PROJ}`, `CREATE TABLE ${T(d, "QUOTATION_PAYMENT")} ${PAY}`, `INSERT INTO ${T(d, "QUOTATION_PAYMENT")} VALUES ${[20, 21, 22, 23].map((n) => pay(n)).join()}`], ["app_payment_note", "app_audit_log"]);
    await run(`INSERT INTO ${T(lv, "app_payment_note")} (pay_num, date_reason, updated_at) VALUES (20,'급함',NOW()),(21,'급함',NOW()),(22,'급함',NOW()),(23,'급함',NOW())`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET pay_date='2026-06-01' WHERE num IN (20, 23)`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET pay_money='200' WHERE num = 21`);
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET pay_date='2026.05.01' WHERE num = 22`); // 적는 모양만 다름
    await run(`UPDATE ${T(lv, "QUOTATION_PAYMENT")} SET pay_date='2026-05-20' WHERE num = 23`); // 양쪽에서 고침 → 새 인트라넷 날짜와 사유를 둔다
    await mergeAws(c!, names, { originKnown: true });
    expect(await all(`SELECT pay_num FROM ${T(lv, "app_payment_note")} ORDER BY pay_num`)).toEqual([{ pay_num: 21 }, { pay_num: 22 }, { pay_num: 23 }]);
    const notes = await all<{ n: number; detail: string }>(`SELECT target_num n, detail FROM ${T(lv, "app_audit_log")} WHERE kind = 'payment'`);
    expect(notes.map((x) => [x.n, JSON.parse(x.detail)])).toEqual([[20, { changes: { pay_date_reason: ["급함", ""] }, note: "지급희망일이 바뀌어 옛 날짜의 사유를 지움" }]]);
  });

  it("대표가 직접 올린 건의 내용이나 묶인 견적 줄이 바뀌면 대표 승인이 자동으로 끝나지 않게 기록을 남긴다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup((d) => [
      `CREATE TABLE ${T(d, "fone_project")} ${PROJ}`, `CREATE TABLE ${T(d, "QUOTATION_PAYMENT")} ${PAY}`,
      `CREATE TABLE ${T(d, "QUOTATION_LINE")} (num INT PRIMARY KEY, pro_num INT, quo_execute INT, quo_company VARCHAR(50), pay_status VARCHAR(10))`,
      `INSERT INTO ${T(d, "fone_project")} VALUES (10,'[26001] 가','Y','N','N','N')`,
      `INSERT INTO ${T(d, "QUOTATION_LINE")} VALUES (1,10,100,'가','승인요청'),(2,10,100,'나','승인요청'),(3,10,100,'다','승인요청')`,
      `INSERT INTO ${T(d, "QUOTATION_PAYMENT")} VALUES ${pay(20, "3")},${pay(21, "1")},${pay(22, "2")},${pay(23)},${pay(24)}`,
    ]);
    const add = (n: number, action: string) => run(`INSERT INTO ${T(lv, "app_approval_log")} (target, target_num, pro_num, action, actor_id, created_at) VALUES ('payment',${n},10,'${action}','ceo','2026-01-01 00:00:00')`);
    for (const n of [20, 21, 22, 24]) await add(n, "ceoOwn");
    await add(23, "request"); // 대표 본인 건이 아님
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET pay_money='900' WHERE num IN (20, 23)`);
    await run(`UPDATE ${T(st, "QUOTATION_LINE")} SET quo_execute=900 WHERE num = 1`);
    await run(`UPDATE ${T(st, "QUOTATION_LINE")} SET pay_status='승인완료' WHERE num = 2`); // 줄 상태는 내용이 아니다
    await run(`UPDATE ${T(st, "QUOTATION_PAYMENT")} SET pay_low_title='x' WHERE num = 24`); // 결재자가 보는 내용이 아니다
    await mergeAws(c!, names, { originKnown: true });
    // 사유가 비어 있어 며칠째는 처음 요청일부터 그대로 센다
    expect(await all(`SELECT target_num n, reason FROM ${T(lv, "app_approval_log")} WHERE action = 'oldIntranet' ORDER BY target_num`)).toEqual([{ n: 20, reason: null }, { n: 21, reason: null }]);
  });

  it("전환 뒤 새 번호는 남아 있는 변경 기록에 나온 번호를 다시 쓰지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await setup((d) => [`CREATE TABLE ${T(d, "fone_partners")} (num INT NOT NULL AUTO_INCREMENT PRIMARY KEY, company VARCHAR(45))`, `INSERT INTO ${T(d, "fone_partners")} VALUES (7,'가')`]);
    await ensureIdBands(c!, lv, undefined, NATIVE_ID_START + 4); // 시험 때 만든 업체의 기록이 1,000,004까지 있음
    await run(`INSERT INTO ${T(lv, "fone_partners")} (company) VALUES ('새 업체')`);
    expect(await all(`SELECT MAX(num) n FROM ${T(lv, "fone_partners")}`)).toEqual([{ n: NATIVE_ID_START + 5 }]);
    await ensureIdBands(c!, lv); // 다시 불러도 내려가지 않는다
    await run(`INSERT INTO ${T(lv, "fone_partners")} (company) VALUES ('또')`);
    expect(await all(`SELECT MAX(num) n FROM ${T(lv, "fone_partners")}`)).toEqual([{ n: NATIVE_ID_START + 6 }]);
  });
});

describe("예전 인트라넷이 바꿔 적은 기호 되돌리기 ", () => {
  it("고칠 것이 없거나 다른 줄이면, 직원이 저장 중인 줄을 기다리지 않는다(빈 날짜 맞추기도 같다)", async (ctx) => {
    if (!up) return ctx.skip();
    const d = names.stage, P = `\`${d}\`.fone_project`;
    await run(`DROP DATABASE IF EXISTS \`${d}\``);
    await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
    await run("SET SESSION sql_mode = ''");
    await run(`CREATE TABLE ${P} (pro_num INT PRIMARY KEY, project_name VARCHAR(100), project_edate DATETIME NULL)`);
    await run(`INSERT INTO ${P} VALUES (1, '저장 중', '2026-12-01'), (2, 'a &gt; b', '0000-00-00'), (3, '그대로', '2026-12-03')`);
    const staff = await pool().getConnection();
    try {
      await staff.beginTransaction();
      await staff.query(`SELECT 1 FROM ${P} WHERE pro_num = 1 FOR UPDATE`);
      await run("SET SESSION innodb_lock_wait_timeout = 1");
      expect([await zeroDatesToNull(c!, d), await decodeOldEntities(c!, d)]).toEqual([1, 1]);
      expect([await zeroDatesToNull(c!, d), await decodeOldEntities(c!, d)]).toEqual([0, 0]);
    } finally {
      await run("SET SESSION innodb_lock_wait_timeout = DEFAULT");
      await staff.rollback();
      staff.release();
    }
    expect(await all(`SELECT project_name n, project_edate IS NULL e FROM ${P} WHERE pro_num = 2`)).toEqual([{ n: "a > b", e: 1 }]);
  });
  it("옛 표 글자 칸의 &gt;·&lt; 만 되돌리고, 비밀번호 칸·다른 표·&nbsp; 는 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    const d = names.stage;
    await run(`DROP DATABASE IF EXISTS \`${d}\``);
    await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
    await run(`CREATE TABLE \`${d}\`.fone_project (pro_num INT PRIMARY KEY, description TEXT, project_name VARCHAR(100))`);
    await run(`CREATE TABLE \`${d}\`.fone_member (num INT PRIMARY KEY, neo_pass VARCHAR(100), name VARCHAR(50))`);
    await run(`CREATE TABLE \`${d}\`.board_free (num INT PRIMARY KEY, content TEXT)`);
    await run(`INSERT INTO \`${d}\`.fone_project VALUES (1, '------&gt; 차액', '&lt;!-- 행사'), (2, 'a&amp;b&nbsp;', '그대로')`);
    await run(`INSERT INTO \`${d}\`.fone_member VALUES (1, 'x&gt;y', '&gt;이름')`);
    await run(`INSERT INTO \`${d}\`.board_free VALUES (1, '<p>&gt;</p>')`);
    expect(await decodeOldEntities(c!, d)).toBe(3);
    expect(await all(`SELECT description, project_name FROM \`${d}\`.fone_project ORDER BY pro_num`)).toEqual([
      { description: "------> 차액", project_name: "<!-- 행사" },
      { description: "a&amp;b&nbsp;", project_name: "그대로" },
    ]);
    expect(await all(`SELECT neo_pass, name FROM \`${d}\`.fone_member`)).toEqual([{ neo_pass: "x&gt;y", name: ">이름" }]);
    expect(await all(`SELECT content FROM \`${d}\`.board_free`)).toEqual([{ content: "<p>&gt;</p>" }]);
    // 두 번 돌려도 더 바뀌지 않는다
    expect(await decodeOldEntities(c!, d)).toBe(0);
  });
});
