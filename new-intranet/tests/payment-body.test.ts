/**
 * 결재 지문(PAYMENT_BODY)이 결재자가 보는 페이먼트 내용을 빠짐없이 담는가 (2026-12-17 X-02).
 * 예전엔 따로 둔 표(받을 계좌·공급가·세액·지급희망일 사유)가 지문에 없어, 승인 단추를 누르는 사이 작성자가 고쳐도 승인이 됐다.
 * 페이먼트 번호에 붙는 새 표를 만들면 paymentTables.ts 에 적고, 결재 내용(body)인지 아닌지 정해야 이 시험이 통과한다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

import { one, pool, rows } from "@/lib/db";
import { PAYMENT_TABLES } from "@/lib/paymentTables";
import { PAYMENT_BODY, PAYMENT_VER } from "@/lib/repo/payments";

let up = false;
beforeAll(async () => {
  try {
    await one("SELECT 1");
    up = true;
  } catch {
    up = false;
  }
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
    for (const k of PAYMENT_BODY) expect(PAYMENT_VER).toContain(k);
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
