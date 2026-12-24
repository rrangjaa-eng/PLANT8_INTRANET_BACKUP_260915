/**
 * 전환 뒤 DB 장치(src/lib/constraints.ts).
 * 로컬 DB의 진짜 표 모양을 그대로 본뜬 시험용 DB를 따로 만들어 걸고 빼 본다(시험 DB 본체에는 걸지 않는다). 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import mysql from "mysql2/promise";
import { connectionOptions, pool } from "@/lib/db";
import { RETIRED_PAYMENT_TABLES } from "@/lib/paymentTables";
import { CUTOVER_CONSTRAINTS, dropCutoverConstraints, ensureCutoverConstraints, missingCutoverConstraints } from "@/lib/constraints";
import { rebuildPaymentLines } from "@/lib/repo/paymentLines";

const SCRATCH = "__t_constraints";
let up = false;
let c: mysql.Connection | undefined;
const run = (sql: string, p: unknown[] = []) => c!.query(sql, p);
const all = async <T>(sql: string, p: unknown[] = []) => (await c!.query(sql, p))[0] as unknown as T[];

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  const live = String(((await pool().query("SELECT DATABASE() d")) as unknown as [{ d: string }[]])[0][0].d);
  const admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  await admin.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
  await admin.query(`CREATE DATABASE \`${SCRATCH}\``);
  // 운영과 같은 칸 모양(글자셋·숫자 형)으로: 연결 제약은 양쪽 칸 모양이 다르면 걸리지 않는다
  const need = new Set(CUTOVER_CONSTRAINTS.flatMap((r) => (r.kind === "fk" ? [r.table, r.ref] : [r.table])));
  for (const t of [...need, ...RETIRED_PAYMENT_TABLES]) await admin.query(`CREATE TABLE \`${SCRATCH}\`.\`${t}\` LIKE \`${live}\`.\`${t}\``);
  await admin.end();
  c = await mysql.createConnection(connectionOptions({ database: SCRATCH }));
});
afterAll(async () => {
  if (up) {
    await c?.end();
    const admin = await mysql.createConnection(connectionOptions({ database: undefined }));
    await admin.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
    await admin.end();
  }
  await pool().end();
});

describe("전환 뒤 중복·연결 장치 (로컬 DB 본뜬 시험용 DB)", () => {
  it("겹친 아이디가 있으면 그 장치만 걸지 않고 알리고, 고치면 다음에 건다. 없어진 곳을 가리키는 기록은 치운다", async (ctx) => {
    if (!up) return ctx.skip();
    await run("INSERT INTO fone_member (neo_no, neo_id, neo_name) VALUES (1, 'kim', '김'), (2, 'kim', '김2'), (3, 'lee', '이')");
    await run("INSERT INTO fone_client (partner_name, partner_id) VALUES ('가', 'A'), ('나', 'B')");
    // 소분류 이름은 대분류 안에서만 겹치면 안 된다(다른 대분류의 같은 이름은 괜찮다). 카드번호는 겹치지 않음
    await run("INSERT INTO REPORT_CATEGORY2 (NUM, CATE_NUM, SUBCATE_TIT) VALUES (1, '5', '무대'), (2, '5', '무대'), (3, '6', '무대')");
    await run("INSERT INTO fone_card (num, card_num) VALUES (1, '1111'), (2, '2222')");
    await run("INSERT INTO fone_partners (num, company) VALUES (10, '업체')");
    await run("INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at) VALUES (10, '은행', '1', '예', '', 1, '', NOW()), (99, '은행', '2', '예', '', 1, '', NOW())");
    await run("INSERT INTO QUOTATION_PAYMENT (num, pro_num, quo_num) VALUES (1, 5, '100,101')");
    await run("INSERT INTO QUOTATION_LINE (num, pro_num) VALUES (100, 5)");
    // 리저브 장부: 행사 칸이 비어 있는(NULL) 기록은 「가리키는 곳이 없어진 기록」이 아니다
    await run("INSERT INTO app_reserve_bill (id, client_num, issue_date, total, moved_from, created_at, updated_at) SELECT 1, MIN(num), '2026-12-24', 100, NULL, NOW(), NOW() FROM fone_client");
    await run("INSERT INTO app_reserve (bill_id, amount, from_pro_num, created_at, updated_at) VALUES (1, 100, NULL, NOW(), NOW())");
    // 101번 줄은 지워졌다: 연결 표엔 옛 칸 그대로 잇는다(빼면 합계가 남은 줄만으로 보인다)
    expect(await rebuildPaymentLines(c)).toBe(1);
    expect(await all("SELECT line_num FROM app_payment_line WHERE pay_num = 1 ORDER BY pos")).toEqual([{ line_num: 100 }, { line_num: 101 }]);

    const r = await ensureCutoverConstraints(c!);
    expect(r.problems.join()).toContain("「kim」 2줄");
    expect(r.problems.join()).toContain("대분류 안 소분류 이름이 겹쳐");
    expect(r.problems.join()).toContain("「5 / 무대」 2줄");
    expect(r.added).toContain("fone_card.uq_card_num");
    expect(r.problems.join()).toContain("지워진 견적 줄(101번)");
    expect(r.added).not.toContain("fone_member.uq_member_id");
    expect(r.added).not.toContain("app_payment_line.fk_payment_line_line_num");
    expect(r.added).toContain("fone_client.uq_client_code");
    expect(r.added).toContain("app_reserve.fk_reserve_from_pro_num");
    expect(r.added).toContain("app_reserve_bill.fk_reserve_bill_moved_from");
    expect(r.added).toContain("app_reserve_bill.fk_reserve_bill_client_num");
    expect(r.cleaned.join()).toContain("업체에 나눠 둔 계좌 1건");
    expect(await all("SELECT line_num FROM app_payment_line WHERE pay_num = 1 ORDER BY pos")).toEqual([{ line_num: 100 }, { line_num: 101 }]); // 치우지 않는다
    expect(await missingCutoverConstraints(c!)).toEqual(["fone_member.uq_member_id", "REPORT_CATEGORY2.uq_cate2_title", "app_payment_line.fk_payment_line_line_num"]);

    await run("UPDATE fone_member SET neo_id = 'kim2' WHERE neo_no = 2");
    await run("UPDATE REPORT_CATEGORY2 SET SUBCATE_TIT = '무대 설치' WHERE NUM = 2");
    await run("UPDATE QUOTATION_PAYMENT SET quo_num = '100' WHERE num = 1"); // 줄을 다시 고름
    expect(await rebuildPaymentLines(c)).toBe(1);
    const again = await ensureCutoverConstraints(c!);
    expect(again.added.sort()).toEqual(["REPORT_CATEGORY2.uq_cate2_title", "app_payment_line.fk_payment_line_line_num", "fone_member.uq_member_id"]);
    expect(again.problems).toEqual([]);
    expect(await missingCutoverConstraints(c!)).toEqual([]);
    // 이미 다 걸렸으면 아무것도 하지 않는다
    expect(await ensureCutoverConstraints(c!)).toEqual({ added: [], cleaned: [], problems: [] });
  });

  it("걸린 뒤: 같은 아이디는 못 넣고, 업체를 지우면 계좌도 지워지며, 페이먼트에 묶인 줄은 못 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    await expect(run("INSERT INTO fone_member (neo_no, neo_id) VALUES (4, 'lee')")).rejects.toMatchObject({ errno: 1062 });
    await expect(run("INSERT INTO fone_card (card_num) VALUES ('1111')")).rejects.toMatchObject({ errno: 1062 });
    await expect(run("INSERT INTO REPORT_CATEGORY2 (CATE_NUM, SUBCATE_TIT) VALUES ('5', '무대')")).rejects.toMatchObject({ errno: 1062 });
    await run("DELETE FROM fone_partners WHERE num = 10");
    expect(await all("SELECT partner_num FROM app_partner_account")).toEqual([]);
    await expect(run("DELETE FROM QUOTATION_LINE WHERE num = 100")).rejects.toMatchObject({ errno: 1451 });
    await expect(run("INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (777, '2026-12-31', 'x', NOW())")).rejects.toMatchObject({ errno: 1452 });
    // 페이먼트를 지우면 묶은 줄 기록도 지워지고, 그 뒤엔 줄을 지울 수 있다
    await run("DELETE FROM QUOTATION_PAYMENT WHERE num = 1");
    expect(await all("SELECT * FROM app_payment_line")).toEqual([]);
    await run("DELETE FROM QUOTATION_LINE WHERE num = 100");
  });

  it("다시 전환하기 전에는 모두 뺀다", async (ctx) => {
    if (!up) return ctx.skip();
    // 예전 판이 지울 차례인 표에 걸어 둔 장치도 뺀다(남으면 옛 표를 갈아 끼울 때 페이먼트 표를 지우지 못한다)
    for (const t of RETIRED_PAYMENT_TABLES)
      await run(`ALTER TABLE \`${t}\` ADD CONSTRAINT \`fk_${t.replace(/^app_/, "")}_pay_num\` FOREIGN KEY (pay_num) REFERENCES QUOTATION_PAYMENT (num) ON DELETE CASCADE`);
    const dropped = await dropCutoverConstraints(c!);
    expect(dropped.length).toBe(CUTOVER_CONSTRAINTS.length + RETIRED_PAYMENT_TABLES.length);
    const left = await all<{ n: string }>("SELECT CONSTRAINT_NAME n FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND CONSTRAINT_TYPE = 'FOREIGN KEY'");
    expect(left).toEqual([]);
    expect((await missingCutoverConstraints(c!)).length).toBe(CUTOVER_CONSTRAINTS.length);
    await run("INSERT INTO fone_member (neo_no, neo_id) VALUES (5, 'lee')"); // 빼면 예전처럼 들어간다
  });
});
