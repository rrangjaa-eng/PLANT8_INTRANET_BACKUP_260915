/**
 * 받을 계좌를 업체 등록 계좌와 견준다 (로컬 DB). 만든 업체는 끝에 지운다. DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";

import { exec, one } from "@/lib/db";
import { accountMismatch, partnerAccounts, payeesOf, registeredAccountCheck, savePartnerAccount } from "@/lib/repo/accounts";
import { matchAccount } from "@/lib/bankAccount";
import { partnersByCompany, unknownPartners } from "@/lib/repo/masters";
import { likeText } from "./likeStart";

const CO = "__t계좌업체";
let up = false;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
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

describe("받을 계좌 견주기 규칙 (matchAccount, 2026-12-17 결정: 은행+번호, 예금주는 따로)", () => {
  const reg = [{ bank: "KB국민은행", account: "111-22-333", holder: "홍길동" }];
  it("은행(표준 이름)+계좌번호(숫자만)가 같고 예금주도 같으면 같음", () => {
    expect(matchAccount({ bank: "국민", account: "11122333", holder: "홍 길동" }, reg)).toBe("same");
  });
  it("번호가 같아도 은행이 다르면 「등록 계좌와 다름」 (예전엔 숫자만 견줘 같다고 봤다)", () => {
    expect(matchAccount({ bank: "신한은행", account: "111-22-333", holder: "홍길동" }, reg)).toBe("differs");
  });
  it("은행·번호는 같고 예금주만 다르면 「예금주 다름」", () => {
    expect(matchAccount({ bank: "KB국민은행", account: "111-22-333", holder: "김철수" }, reg)).toBe("holder");
  });
  it("번호가 다르거나 등록 계좌가 없으면 다름, 받을 번호가 비면 견주지 않음", () => {
    expect(matchAccount({ bank: "국민", account: "999", holder: "홍길동" }, reg)).toBe("differs");
    expect(matchAccount({ bank: "국민", account: "111-22-333", holder: "홍길동" }, [])).toBe("differs");
    expect(matchAccount({ bank: "국민", account: "", holder: "홍길동" }, reg)).toBeNull();
  });
  it("은행이 빈 쪽이 있으면 같은 계좌로 보지 않는다(은행+번호가 둘 다 같아야 같음)", () => {
    expect(matchAccount({ bank: "", account: "111-22-333", holder: "홍길동" }, reg)).toBe("differs");
    expect(matchAccount({ bank: "신한", account: "111-22-333", holder: "홍길동" }, [{ ...reg[0], bank: "" }])).toBe("differs");
  });
});

describe("등록 계좌 대조 (로컬 DB)", () => {
  it("화면·목록이 같은 규칙: 같음 / 은행 다름 / 예금주 다름 / 등록 업체 없음", async (ctx) => {
    if (!up) return ctx.skip();
    const same = await registeredAccountCheck(CO, { bank: "국민", account: "11122333", holder: "홍길동" });
    expect(same.match).toBe("same");
    expect(same.registered.length).toBe(1);
    expect((await registeredAccountCheck(CO, { bank: "국민", account: "999-99", holder: "남" })).match).toBe("differs");
    expect((await registeredAccountCheck(CO, { bank: "신한", account: "111-22-333", holder: "홍길동" })).match).toBe("differs");
    expect((await registeredAccountCheck(CO, { bank: "국민", account: "111-22-333", holder: "김철수" })).match).toBe("holder");
    const none = await registeredAccountCheck("__t없는업체", { bank: "국민", account: "111-22-333", holder: "" });
    expect(none).toEqual({ registered: [], match: "differs" });

    // 목록용: 나눠 둔 값이 없는 페이먼트(옛 자료)는 한 칸을 나눠 견준다. 계좌가 비었으면 표시하지 않는다
    const diff = await accountMismatch([
      { num: 990000001, com_name: CO, pay_account: "국민은행 111-22-333 홍길동" },
      { num: 990000002, com_name: CO, pay_account: "신한은행 999-888-7777 남" },
      { num: 990000003, com_name: CO, pay_account: "" },
      { num: 990000004, com_name: "", pay_account: "신한은행 999-888-7777 남" },
      { num: 990000005, com_name: CO, pay_account: "국민은행 111-22-333 김철수" },
      { num: 990000006, com_name: CO, pay_account: "신한은행 111-22-333 홍길동" },
    ]);
    expect([...diff]).toEqual([[990000002, "differs"], [990000005, "holder"], [990000006, "differs"]]);
  });

  it("받을 곳(payeesOf): 확인된 계좌만, 없으면 까닭", async (ctx) => {
    if (!up) return ctx.skip();
    // 예전 한 칸을 기계가 나눈 값 가운데 애매한 것(번호가 둘 등, 사람이 확인 안 함)은 받을 곳이 아니다
    await exec("UPDATE fone_partners SET account_number = ? WHERE company = ?", ["국민 111-22-333 / 신한 444-55-666 홍길동", CO]);
    const r1 = await payeesOf(CO);
    expect(r1.payees).toEqual([]);
    expect(r1.problem).toMatch(/확인이 필요/);
    const n = (await one<{ num: number }>("SELECT num FROM fone_partners WHERE company = ?", [CO]))!.num;
    await savePartnerAccount(Number(n), { bank: "KB국민은행", account: "111-22-333", holder: "홍길동" });
    const r2 = await payeesOf(CO);
    expect(r2.problem).toBeNull();
    expect(r2.payees).toMatchObject([{ bank: "KB국민은행", account: "111-22-333", holder: "홍길동" }]);
    expect((await payeesOf("__t없는업체")).problem).toMatch(/업체 등록」에 없는/);
    expect((await payeesOf("")).problem).toMatch(/업체명이 없어/);
  });

  it("확인 안 된 계좌는 받을 곳·「등록 계좌와 다름」「예금주 다름」 비교 어디에도 쓰지 않는다(세 곳이 같은 목록)", async (ctx) => {
    if (!up) return ctx.skip();
    // 예금주 자리에 메모가 붙어 기계가 「확인 필요」로 나눈 옛 한 칸
    await exec("UPDATE fone_partners SET account_number = ? WHERE company = ?", ["국민 111-22-333 / 신한 444-55-666 홍길동", CO]);
    const n = Number((await one<{ num: number }>("SELECT num FROM fone_partners WHERE company = ?", [CO]))!.num);
    expect((await partnerAccounts([n])).get(n)?.sure).toBe(0);
    expect((await payeesOf(CO)).payees).toEqual([]);
    const chk = await registeredAccountCheck(CO, { bank: "국민", account: "111-22-333", holder: "홍길동" });
    expect(chk.registered).toEqual([]);
    expect(chk.match).toBe("differs");
    // 목록 표시도 같은 목록: 확인된 계좌가 없으니 「예금주 다름」이 아니라 「등록 계좌와 다름」
    expect([...(await accountMismatch([{ num: 990000011, com_name: CO, pay_account: "국민 111-22-333 다른이름" }]))]).toEqual([[990000011, "differs"]]);
    // 확인·저장하면 세 곳 모두 그 계좌를 쓴다
    await savePartnerAccount(n, { bank: "국민", account: "111-22-333", holder: "홍길동" });
    expect((await payeesOf(CO)).payees.length).toBe(1);
    expect((await registeredAccountCheck(CO, { bank: "국민", account: "111-22-333", holder: "홍길동" })).match).toBe("same");
    expect([...(await accountMismatch([{ num: 990000011, com_name: CO, pay_account: "국민 111-22-333 다른이름" }]))]).toEqual([[990000011, "holder"]]);
  });
});

describe("이름 견주기는 DB 의 답 하나", () => {
  const BASE = "__t견주기";
  const acc = { bank: "국민", account: "111-22-333", holder: "홍길동" };
  const wipe = async () => {
    await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company LIKE ?", [`%${likeText(BASE)}%`]);
    await exec("DELETE FROM fone_partners WHERE company LIKE ?", [`%${likeText(BASE)}%`]);
  };
  // [등록된 이름, 항목·페이먼트에 적힌 이름, 같은 업체인가]
  it.for<[string, string, boolean]>([
    [`${BASE}Café`, `${BASE}Cafe`, true],
    [`${BASE}cafe`, `${BASE}CAFÉ`, true],
    [`${BASE}ABC`, `${BASE}abc`, true],
    [`\u3000${BASE}빈칸\t`, `${BASE}빈칸 `, true],
    [`${BASE}가 나`, `${BASE}가나`, false],
    [`${BASE}Cafe`, `${BASE}Caff`, false],
  ])("등록 「%s」 · 적힌 이름 「%s」: 미등록 안내·같은 이름 막기·입금 계좌·계좌 비교가 모두 같은 답(%s)", async ([company, asked, same], ctx) => {
    if (!up) return ctx.skip();
    await wipe();
    try {
      const { insertId } = await exec("INSERT INTO fone_partners (company) VALUES (?)", [company]);
      await savePartnerAccount(insertId, acc);
      expect({
        known: (await unknownPartners([asked, `${BASE}없는 곳`])).join() === `${BASE}없는 곳`,
        listed: (await partnersByCompany(asked)).length === 1,
        payee: (await payeesOf(asked)).payees.length === 1,
        match: (await registeredAccountCheck(asked, acc)).match === "same",
        list: (await accountMismatch([{ num: 990000021, com_name: asked, pay_account: "국민 111-22-333 홍길동" }])).size === 0,
      }).toEqual({ known: same, listed: same, payee: same, match: same, list: same });
    } finally {
      await wipe();
    }
  });
  it("한꺼번에 물어도 이름마다 답한다: 같은 업체를 두 모양으로 적은 목록", async (ctx) => {
    if (!up) return ctx.skip();
    await wipe();
    try {
      const { insertId } = await exec("INSERT INTO fone_partners (company) VALUES (?)", [`${BASE}Café`]);
      await savePartnerAccount(insertId, acc);
      const pay = (num: number, com_name: string) => ({ num, com_name, pay_account: "국민 111-22-333 홍길동" });
      expect([...(await accountMismatch([pay(990000021, `${BASE}Cafe`), pay(990000022, `${BASE}CAFÉ`), pay(990000023, `${BASE}다른 곳`)]))]).toEqual([[990000023, "differs"]]);
      expect(await unknownPartners([`${BASE}Cafe`, `${BASE}CAFÉ`, `${BASE}Café`])).toEqual([]);
    } finally {
      await wipe();
    }
  });
});
