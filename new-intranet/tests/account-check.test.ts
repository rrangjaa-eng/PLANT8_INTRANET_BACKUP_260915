/**
 * 점검 A-03: 받을 계좌를 업체 등록 계좌와 견준다 (로컬 DB). 만든 업체는 끝에 지운다. DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

import { exec, one } from "@/lib/db";
import { accountMismatch, registeredAccountCheck } from "@/lib/repo/accounts";

const CO = "__t계좌업체";
let up = false;
beforeAll(async () => {
  try {
    await one("SELECT 1");
    up = true;
  } catch {
    up = false;
  }
  if (up) {
    await exec("DELETE FROM fone_partners WHERE company = ?", [CO]);
    await exec("INSERT INTO fone_partners (company, account_number) VALUES (?, ?)", [CO, "국민은행 111-22-333 홍길동"]);
  }
});
afterAll(async () => {
  if (up) {
    await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company = ?", [CO]);
    await exec("DELETE FROM fone_partners WHERE company = ?", [CO]);
  }
});

describe("등록 계좌 대조 (로컬 DB)", () => {
  it("같은 계좌번호(숫자만 견줌)면 같음, 다르면 다름, 등록 업체가 없으면 다름", async (ctx) => {
    if (!up) return ctx.skip();
    const same = await registeredAccountCheck(CO, { bank: "국민", account: "11122333", holder: "홍길동" });
    expect(same.same).toBe(true);
    expect(same.registered.length).toBe(1);
    expect((await registeredAccountCheck(CO, { bank: "국민", account: "999-99", holder: "남" })).same).toBe(false);
    const none = await registeredAccountCheck("__t없는업체", { bank: "국민", account: "111-22-333", holder: "" });
    expect(none).toEqual({ registered: [], same: false });

    // 목록용: 나눠 둔 값이 없는 페이먼트(옛 자료)는 한 칸을 나눠 견준다. 계좌가 비었으면 표시하지 않는다
    const diff = await accountMismatch([
      { num: 990000001, com_name: CO, pay_account: "국민은행 111-22-333 홍길동" },
      { num: 990000002, com_name: CO, pay_account: "신한은행 999-888-7777 남" },
      { num: 990000003, com_name: CO, pay_account: "" },
      { num: 990000004, com_name: "", pay_account: "신한은행 999-888-7777 남" },
    ]);
    expect([...diff]).toEqual([990000002]);
  });
});
