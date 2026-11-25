import { afterAll, describe, expect, it } from "vitest";
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

import { accountComplete, joinAccount, normalizeBank, parseAccount } from "@/lib/bankAccount";
import { exec, one, pool } from "@/lib/db";
import { partnerAccounts, savePartnerAccount, syncPartnerAccounts } from "@/lib/repo/accounts";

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
  afterAll(async () => { await pool().end(); });
  it("나누고, 옛 칸이 바뀌면 그 업체만 다시 나눈다", async () => {
    await syncPartnerAccounts();
    const p = await one<{ num: number; account_number: string }>("SELECT num, account_number FROM fone_partners WHERE account_number LIKE '%기업은행%' LIMIT 1");
    expect(p).toBeTruthy();
    const before = (await partnerAccounts([p!.num])).get(p!.num);
    expect(before?.bank).toBe("IBK기업은행");
    // 자동 가져오기가 옛 칸을 바꾼 경우
    await exec("UPDATE fone_partners SET account_number = '신한 110-123-456789 홍길동' WHERE num = ?", [p!.num]);
    expect(await syncPartnerAccounts()).toBe(1);
    expect((await partnerAccounts([p!.num])).get(p!.num)).toMatchObject({ bank: "신한은행", account: "110-123-456789", holder: "홍길동" });
    // 새 화면에서 저장하면 세 칸 그대로, 옛 칸은 한 줄로
    await savePartnerAccount(p!.num, { bank: "우리은행", account: "1002-1", holder: "가나다" });
    expect((await one<{ a: string }>("SELECT account_number a FROM fone_partners WHERE num = ?", [p!.num]))?.a).toBe("우리은행 1002-1 가나다");
    expect(await syncPartnerAccounts()).toBe(0);
    await exec("UPDATE fone_partners SET account_number = ? WHERE num = ?", [p!.account_number, p!.num]);
    await syncPartnerAccounts();
  });
});
