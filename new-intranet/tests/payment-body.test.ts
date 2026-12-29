/**
 * 결재 지문(PAYMENT_BODY)이 결재자가 보는 페이먼트 내용을 빠짐없이 담는가.
 * 예전엔 따로 둔 표(받을 계좌·공급가·세액·지급희망일 사유)가 지문에 없어, 승인 단추를 누르는 사이 작성자가 고쳐도 승인이 됐다.
 * 페이먼트 번호에 붙는 새 표를 만들면 paymentTables.ts 에 적고, 결재 내용(body)인지 아닌지 정해야 이 시험이 통과한다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";

import { one, pool, rows } from "@/lib/db";
import { PAYMENT_TABLES } from "@/lib/paymentTables";
import { PAYMENT_BODY, PAYMENT_VER } from "@/lib/repo/payments";
import { setPaymentLines } from "@/lib/repo/paymentLines";

let up = false;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
});
afterAll(async () => {
  await pool().end();
});

describe("결재 지문에 들어가는 페이먼트 내용", () => {
  it("결재 내용인 따로 둔 표(받을 계좌·공급가·세액·사유)가 모두 지문에 있다", () => {
    for (const as of ["body_account", "body_amount", "body_reason"]) expect(PAYMENT_BODY).toContain(as);
    for (const t of PAYMENT_TABLES.filter((x) => x.body)) expect(PAYMENT_BODY).toContain(t.body!.as);
    // 업체(받는 곳)도 결재 내용이다. 저장 지문은 결재 내용 + 결재 상태
    expect(PAYMENT_BODY).toContain("com_name");
    // 저장 단추와 따로 저장되는 것(증빙 파일)은 저장 지문에서만 뺀다: 넣으면 파일을 올린 뒤 같은 화면의 저장이 「그사이 바뀜」으로 거절된다
    const apart = PAYMENT_TABLES.filter((x) => x.body?.savedApart).map((x) => x.body!.as);
    expect(apart).toEqual(["body_files"]);
    for (const k of PAYMENT_BODY) if (apart.includes(k)) expect(PAYMENT_VER).not.toContain(k); else expect(PAYMENT_VER).toContain(k);
  });

  it("DB의 app_payment_* 표는 모두 PAYMENT_TABLES 에 적혀 있다 (새 표를 더하고 목록에 안 적으면 실패)", async (ctx) => {
    if (!up) return ctx.skip();
    const inDb = (await rows<{ t: string }>(
      "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'app\\_payment\\_%'",
    )).map((r) => r.t);
    const listed = new Set(PAYMENT_TABLES.map((x) => x.table));
    expect(inDb.filter((t) => !listed.has(t))).toEqual([]);
    // body 로 적은 칸이 실제 표에 있다 (이름이 틀리면 페이먼트를 읽을 때 SQL 오류가 난다)
    for (const t of PAYMENT_TABLES.filter((x) => x.body)) {
      const cols = (await rows<{ c: string }>(
        "SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?", [t.table],
      )).map((r) => r.c);
      for (const c of t.body!.cols) expect(cols).toContain(c);
    }
  });
});

describe("결재 지문이 저장 칸·묶인 줄을 따라간다 (04)", () => {
  it("프로젝트 표의 칸은 모두 「저장 칸」이거나 정해 둔 시스템 칸이다 (새 칸을 더하면 지문에 넣을지 정해야 통과)", async (ctx) => {
    if (!up) return ctx.skip();
    const { PROJECT_SAVE_COLS, PROJECT_VER } = await import("@/lib/repo/projects");
    // 번호·등록자·등록 시각·승인 칸: 프로젝트 저장 화면이 바꾸지 않는 칸
    const SYSTEM = ["pro_num", "writeid", "project_appdate", "confirm_manager", "confirm_kuckjang", "confirm_admin", "confirm_ceo"];
    const cols = (await rows<{ c: string }>(
      "SELECT column_name AS c FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'fone_project'",
    )).map((r) => r.c);
    expect(cols.filter((c) => !SYSTEM.includes(c) && !PROJECT_SAVE_COLS.includes(c))).toEqual([]);
    // 행사 종료일·계산서 합계도 지문에 있다
    for (const c of ["project_edate", "invoice_price", "invoice_money", "invoice_date"]) expect(PROJECT_VER).toContain(c);
  });
  it("묶인 줄의 실행가·업체가 바뀌면 페이먼트 지문이 바뀌고, 줄 진행 상태·안 묶인 줄은 지문을 바꾸지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { exec } = await import("@/lib/db");
    const { getPayment } = await import("@/lib/repo/payments");
    const { verOf } = await import("@/lib/ver");
    const pro = (await exec("INSERT INTO fone_project (writeid, project_name) VALUES ('__t', '[시험] 지문')")).insertId;
    try {
      const line = async (x: number) => (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_execute, quo_company) VALUES (?, ?, '가')", [pro, x])).insertId;
      const [a, b, other] = [await line(100), await line(200), await line(300)];
      const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money) VALUES (?, '300')", [pro])).insertId;
      await setPaymentLines(pay, [a, b], pool());
      const fp = async () => verOf(await getPayment(pay), PAYMENT_BODY);
      const v0 = await fp();
      await exec("UPDATE QUOTATION_LINE SET quo_execute = 999 WHERE num = ?", [other]);
      await exec("UPDATE QUOTATION_LINE SET pay_status = '팀장승인요청중' WHERE num = ?", [a]);
      expect(await fp()).toBe(v0);
      await exec("UPDATE QUOTATION_LINE SET quo_execute = 150 WHERE num = ?", [b]);
      const v1 = await fp();
      expect(v1).not.toBe(v0);
      await exec("UPDATE QUOTATION_LINE SET quo_company = '나' WHERE num = ?", [a]);
      expect(await fp()).not.toBe(v1);
      await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [pay]);
    } finally {
      await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [pro]);
      await exec("DELETE FROM fone_project WHERE pro_num = ?", [pro]);
    }
  });
});
