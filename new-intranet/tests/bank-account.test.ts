import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";

import { accountComplete, joinAccount, normalizeBank, parseAccount, rawAccountNote } from "@/lib/bankAccount";
import { exec, one, pool } from "@/lib/db";
import { partnerAccounts, savePartnerAccount, splitIfUnchanged, syncPartnerAccounts } from "@/lib/repo/accounts";

describe("계좌 글자 나누기 (옛 자료 모양)", () => {
  const cases: [string, string, string, string][] = [
    ["국민/ 549801-01-243780 주식회사 라이브로티브이", "KB국민은행", "549801-01-243780", "주식회사 라이브로티브이"],
    ["IBK기업은행 541-036291-01-038 (주)메쎄이상", "IBK기업은행", "541-036291-01-038", "(주)메쎄이상"],
    ["우리/ 1005-702-285278, 서혁준 브라더코(BROTHERCO)", "우리은행", "1005-702-285278", "서혁준 브라더코(BROTHERCO)"],
    ["하나은행 010 3343 4293 807", "하나은행", "010-3343-4293-807", ""],
    ["카카오뱅크 3333-28-1295500 전동인(와일드버팔로)", "카카오뱅크", "3333-28-1295500", "전동인(와일드버팔로)"],
    ["MG새마을금고 9003-2368-5253-1 정준혁", "새마을금고", "9003-2368-5253-1", "정준혁"],
    ["NH 농협/267-02-748453", "NH농협은행", "267-02-748453", ""],
    ["중소기업은행 494-015798-01-019", "IBK기업은행", "494-015798-01-019", ""],
    ["SC 432-20-342906", "SC제일은행", "432-20-342906", ""],
    ["국민은행565001-01-512633", "KB국민은행", "565001-01-512633", ""],
  ];
  for (const [raw, bank, account, holder] of cases)
    it(raw, () => expect(parseAccount(raw)).toMatchObject({ bank, account, holder }));
  it("예금주가 없으면 확인 필요로 표시", () => expect(parseAccount("SC 432-20-342906")).toMatchObject({ sure: false, note: "예금주가 적혀 있지 않음" }));
  it("숫자가 둘이면 확인 필요", () => expect(parseAccount("하나 234-890028-12004 (630-009686-954)").sure).toBe(false));
  it("빈 값", () => expect(parseAccount("")).toMatchObject({ bank: "", account: "", holder: "", sure: false }));
  it("은행 이름 맞추기·합치기·완성 여부", () => {
    expect(normalizeBank("국민")).toBe("KB국민은행");
    expect(normalizeBank("어느은행")).toBe("어느은행");
    expect(joinAccount({ bank: "신한은행", account: "110-1", holder: "홍길동" })).toBe("신한은행 110-1 홍길동");
    expect(accountComplete({ bank: "신한은행", account: "110", holder: "" })).toBe(false);
  });
});

describe("업체 계좌 나눠 저장 (로컬 DB)", () => {
  // DB에 닿지 않으면 다른 DB 시험처럼 건너뛴다(공통 도우미 tests/dbUp.ts)
  let up = false;
  beforeAll(async () => { up = await dbUp(); });
  afterAll(async () => { await pool().end(); });
  it("나누고, 옛 칸이 바뀌면 그 업체만 다시 나눈다", async (ctx) => {
    if (!up) return ctx.skip();
    // 시험 전용 업체를 만들어 쓰고 끝에 지운다(실제 업체의 계좌를 건드리지 않는다)
    await exec("DELETE FROM fone_partners WHERE company = '__t_계좌시험'");
    const made = await exec("INSERT INTO fone_partners (company, account_number) VALUES ('__t_계좌시험', 'IBK기업은행 541-036291-01-038 (주)시험')");
    const num = made.insertId;
    try {
      await syncPartnerAccounts();
      expect((await partnerAccounts([num])).get(num)?.bank).toBe("IBK기업은행");
      // 자동 가져오기가 옛 칸을 바꾼 경우
      await exec("UPDATE fone_partners SET account_number = '신한 110-123-456789 홍길동' WHERE num = ?", [num]);
      expect(await syncPartnerAccounts()).toBe(1);
      expect((await partnerAccounts([num])).get(num)).toMatchObject({ bank: "신한은행", account: "110-123-456789", holder: "홍길동" });
      // 새 화면에서 저장하면 세 칸 그대로, 옛 칸은 한 줄로
      await savePartnerAccount(num, { bank: "우리은행", account: "1002-1", holder: "가나다" });
      expect((await one<{ a: string }>("SELECT account_number a FROM fone_partners WHERE num = ?", [num]))?.a).toBe("우리은행 1002-1 가나다");
      expect(await syncPartnerAccounts()).toBe(0);
      // 자동 나누기가 옛 칸을 읽은 뒤 직원이 계좌를 고쳐 저장했으면, 읽어 둔 옛 값으로 덮지 않는다
      await exec("UPDATE fone_partners SET account_number = '국민 111-22-333 김옛' WHERE num = ?", [num]);
      const stale = "국민 111-22-333 김옛"; // 가져오기가 읽은 값
      await savePartnerAccount(num, { bank: "하나은행", account: "222-333", holder: "이새" }); // 그 사이 직원이 저장
      expect(await splitIfUnchanged(num, stale)).toBe(false);
      expect((await partnerAccounts([num])).get(num)).toMatchObject({ bank: "하나은행", account: "222-333", holder: "이새", sure: 1 });
    } finally {
      await exec("DELETE FROM fone_partners WHERE num = ?", [num]);
      await exec("DELETE FROM app_partner_account WHERE partner_num = ?", [num]);
    }
  });
});

describe("예전 계좌 칸 원문 안내", () => {
  it("확인하지 않은 계좌는 은행·계좌·예금주가 다 채워졌든 비었든 원문과 까닭을 보여 준다", () => {
    const raw = "하나은행 010 3343 4293 807";
    const x = parseAccount(raw);
    expect(x.holder).toBe("");
    expect(rawAccountNote({ ...x, raw })).toContain(raw);
    expect(rawAccountNote({ sure: 0, raw: "국민 1 가", note: "" })).toBe("예전 계좌 칸: 국민 1 가");
    for (const a of [undefined, { sure: 1, raw, note: "" }, { sure: 0, raw: "", note: "" }]) expect(rawAccountNote(a)).toBeNull();
  });
});
