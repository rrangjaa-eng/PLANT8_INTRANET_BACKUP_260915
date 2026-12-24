/** 땜빵 근원 수정 D 묶음(12-17): 한 곳으로 모은 규칙들 (DB 없이 도는 순수 함수) */
import { teamNameSql } from "@/lib/roleSql";
import { describe, expect, it } from "vitest";
import { hasInvoiceSql, invoiceEmptySql, invoiceItems, invoiceRecord, readInvoices } from "@/lib/invoices";
import { carryAllowed, carryReleased, carryUndoTo, CARRY_FROM } from "@/lib/carryRules";
import { DATE_RANGE, eventDateOf, parseYmd, projectDateLines, splitProjectDate, yearInRange, YEAR_MAX, YEAR_MIN } from "@/lib/dates";
import { sqlMoney, toInt, won } from "@/lib/money";
import { sqlMoney as sqlMoneyFromSort } from "@/lib/sort";
import { CATE1_ETC, CATE2_ETC, CATE2_NONE, isFixedCate1, isFixedCate2, isFreeCate2 } from "@/lib/cateRules";
import { ANY_CODE_SQL, fiveCode, withoutAnyCode } from "@/lib/projectCode";
import {
  cardLineSql, isCardLine, isOpenLine, LINE_STATUS, lineOpenSql, lineStatusOf, projectDeleteBlock, projectRequested,
} from "@/lib/rules";
import { DEFAULTS, parseSettings } from "@/lib/settingsRules";
import type { Member } from "@/lib/roles";

const m = (o: Partial<Member>): Member => ({
  neo_no: 1, neo_id: "u", neo_name: "사람", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o,
});
const staff = m({ neo_id: "staff" });
const other = m({ neo_id: "other" });
const admin = m({ neo_id: "adm", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" });
const ceo = m({ neo_id: "boss", neo_team: "경영관리", neo_subteam: "대표", neo_manager: "ceo" });
const flags = (s: string, writeid = "staff") => ({ writeid, confirm_manager: s[0], confirm_kuckjang: s[1], confirm_admin: s[2], confirm_ceo: s[3] });
const none = { lines: 0, payments: 0, cards: 0, ledger: 0, reserve: 0 };

describe("계산서", () => {
  it("빈 계산서의 여러 옛 모양은 모두 없음", () => {
    for (const [money, date] of [[null, null], ["", ""], ["[]", "[]"], ['[""]', '[""]'], ['["",""]', '["",""]']]) {
      expect(invoiceItems({ invoice_money: money, invoice_date: date, invoice_price: 0 })).toEqual([]);
    }
  });
  it("줄 없이 합계만 남은 옛 자료는 발행일 없는 한 줄", () => {
    const r = readInvoices({ invoice_money: '[""]', invoice_date: '[""]', invoice_price: 1_100_000 });
    expect(r.fromTotal).toBe(true);
    expect(r.items).toEqual([{ money: "1,100,000", date: "" }]);
  });
  it("읽을 수 없는 값은 없음과 구분한다 (금액은 줄 금액이 없는 옛 자료처럼 저장된 합계 한 줄로 본다: invoiceTotalSql 과 같은 규칙)", () => {
    const r = readInvoices({ invoice_money: "{깨짐", invoice_date: null, invoice_price: 5 });
    expect(r.broken).toBe(true);
    expect(r.items).toEqual([{ money: "5", date: "" }]);
    expect(r.raw).toBe("{깨짐");
    expect(readInvoices({ invoice_money: "{깨짐", invoice_date: null, invoice_price: 0 }).items).toEqual([]);
  });
  it("저장: 합계는 줄에서 계산, 빈 계산서는 NULL·NULL·0 한 모양", () => {
    expect(invoiceRecord([{ money: " ", date: "" }])).toEqual({ invoice_money: null, invoice_date: null, invoice_price: 0 });
    expect(invoiceRecord([{ money: "22,629,017(카결 28,999,000)", date: "2026.03.02" }, { money: "1,000", date: "" }])).toEqual({
      invoice_money: '["22,629,017(카결 28,999,000)","1,000"]',
      invoice_date: '["2026.03.02",""]',
      invoice_price: 22_630_017,
    });
  });
  it("저장한 것을 다시 읽으면 같은 줄", () => {
    const items = [{ money: "500,000", date: "2026.01.05" }];
    expect(invoiceItems(invoiceRecord(items))).toEqual(items);
  });
  it("SQL 짝이 같은 칸을 본다", () => {
    expect(invoiceEmptySql("p.invoice_money")).toContain("p.invoice_money");
    expect(hasInvoiceSql("p.")).toContain("p.invoice_money");
    expect(hasInvoiceSql("p.")).toContain("p.invoice_price");
  });
});

describe("이월 규칙", () => {
  it("이월은 CARRY_FROM 해부터", () => {
    expect(carryAllowed(CARRY_FROM)).toBe(true);
    expect(carryAllowed(CARRY_FROM - 1)).toBe(false);
    expect(carryAllowed(null)).toBe(false);
  });
  it("행사한 해를 이월된 해나 그 뒤로 옮기면 이월이 풀린다", () => {
    expect(carryReleased(2027, 2026)).toBe(false);
    expect(carryReleased(2027, 2027)).toBe(true);
    expect(carryReleased(2027, 2028)).toBe(true);
    expect(carryReleased(null, 2028)).toBe(false);
    expect(carryReleased(2027, null)).toBe(false);
  });
  it("되돌리기: 두 해 넘긴 것은 한 해씩, 아니면 이월을 지운다", () => {
    expect(carryUndoTo(2028, 2026)).toBe(2027);
    expect(carryUndoTo(2027, 2026)).toBeNull();
    expect(carryUndoTo(2027, null)).toBeNull();
  });
});

describe("견적 줄 상태", () => {
  it("빈 값·옛 '페이먼트'는 페이먼트등록", () => {
    for (const s of [null, "", " ", "페이먼트", "페이먼트등록"]) expect(lineStatusOf({ quo_execute: 0, pay_status: s })).toBe(LINE_STATUS.registered);
    expect(lineStatusOf({ quo_execute: 0, pay_status: " 대표승인 " })).toBe("대표승인");
  });
  it("법카 줄: 상태가 법카사용이거나 카드 내역과 이어진 줄 (SQL 짝과 같은 기준: card_num 이 있으면)", () => {
    expect(isCardLine({ quo_execute: 0, pay_status: "법카사용" })).toBe(true);
    expect(isCardLine({ quo_execute: 0, pay_status: "", card_num: 12 })).toBe(true);
    expect(isCardLine({ quo_execute: 0, pay_status: "", card_num: 0 })).toBe(true);
    expect(isCardLine({ quo_execute: 0, pay_status: "", card_num: null })).toBe(false);
    expect(isCardLine({ quo_execute: 0, pay_status: "" })).toBe(false);
  });
  it("조정 줄: 「조정」으로 저장했거나 아직 안 올린 줄의 실행가가 마이너스. 묶인 줄·법카 줄은 실행가와 상관없이 그 상태", () => {
    expect(lineStatusOf({ quo_execute: -1000, pay_status: "" })).toBe(LINE_STATUS.adjust);
    expect(lineStatusOf({ quo_execute: 1000, pay_status: "조정" })).toBe(LINE_STATUS.adjust);
    expect(lineStatusOf({ quo_execute: -1000, pay_status: "임시저장" })).toBe("임시저장");
    expect(lineStatusOf({ quo_execute: -1000, pay_status: "", card_num: 3 })).toBe(LINE_STATUS.registered);
    expect(isOpenLine({ quo_execute: -1000, pay_status: "페이먼트등록" })).toBe(false);
  });
  it("열린 줄 = 법카가 아니고 페이먼트등록", () => {
    expect(isOpenLine({ quo_execute: 0, pay_status: null })).toBe(true);
    expect(isOpenLine({ quo_execute: 0, pay_status: "페이먼트", card_num: 3 })).toBe(false);
    expect(isOpenLine({ quo_execute: 0, pay_status: "임시저장" })).toBe(false);
  });
  it("SQL 짝은 같은 값을 본다", () => {
    // lineOpenSql 은 lineStatusSql 위에 선다. 값 비교는 root-cause-a 의 DB 짝 시험
    expect(lineOpenSql("l.")).toContain("l.card_num IS NULL");
    expect(cardLineSql()).toBe(`(card_num IS NOT NULL OR ${teamNameSql("pay_status")} = '법카사용')`);
  });
});

describe("프로젝트 삭제: 화면 단추와 서버가 같은 함수", () => {
  it("등록한 사람이 승인요청 전에 지운다. 다른 사람·승인요청 뒤는 못 지운다", () => {
    expect(projectDeleteBlock(staff, flags("NNNN"), none)).toBeNull();
    expect(projectDeleteBlock(other, flags("NNNN"), none)).toMatch(/권한/);
    expect(projectDeleteBlock(staff, flags("YNNN"), none)).toMatch(/권한/);
  });
  it("원장 값이 적힌 프로젝트는 관리팀만", () => {
    expect(projectDeleteBlock(staff, flags("NNNN"), { ...none, ledger: 2 })).toMatch(/관리팀만/);
    expect(projectDeleteBlock(admin, flags("NNNN"), { ...none, ledger: 2 })).toBeNull();
    expect(projectDeleteBlock(ceo, flags("NNNN"), { ...none, ledger: 2 })).toMatch(/관리팀만/);
  });
  it("페이먼트·법카가 남으면 못 지우고, 승인요청 뒤에는 줄부터", () => {
    expect(projectDeleteBlock(admin, flags("NNNN"), { ...none, payments: 1 })).toMatch(/페이먼트 1건/);
    expect(projectDeleteBlock(admin, flags("NNNN"), { ...none, cards: 2 })).toMatch(/법인카드 사용 2건/);
    expect(projectDeleteBlock(admin, flags("NNNN"), { ...none, reserve: 1 })).toMatch(/리저브 장부/);
    expect(projectDeleteBlock(admin, flags("YNYY"), { ...none, lines: 3 })).toMatch(/견적 항목 3건/);
    expect(projectDeleteBlock(staff, flags("NNNN"), { ...none, lines: 3 })).toBeNull();
  });
  it("승인요청 여부", () => {
    expect(projectRequested(flags("NNNN"))).toBe(false);
    expect(projectRequested(flags("NNNY"))).toBe(true);
  });
});

describe("저장된 금액 읽기: toInt·won·sqlMoney 같은 규칙", () => {
  it("처음 나오는 숫자 덩어리만", () => {
    expect(toInt("22,629,017(카결 28,999,000)")).toBe(22_629_017);
    expect(won("22,629,017(카결 28,999,000)")).toBe("22,629,017");
    expect(toInt("1,000원")).toBe(1000);
    expect(toInt("-5,000")).toBe(-5000);
    expect(toInt(1000.9)).toBe(1000);
  });
  it("읽을 수 없으면 toInt 0, won 빈 글자", () => {
    expect(toInt("없음")).toBe(0);
    expect(won("없음")).toBe("");
    expect(won(null)).toBe("");
    expect(won(0)).toBe("0");
  });
  it("sqlMoney 는 money.ts 한 곳 (sort.ts 는 다시 내보내기만)", () => {
    expect(sqlMoneyFromSort).toBe(sqlMoney);
  });
});

describe("날짜 범위·행사일", () => {
  it("화면 날짜 칸 범위와 년도 범위가 같다", () => {
    expect(DATE_RANGE).toEqual({ min: `${YEAR_MIN}-01-01`, max: `${YEAR_MAX}-12-31` });
    expect(yearInRange(YEAR_MIN)).toBe(true);
    expect(yearInRange(YEAR_MAX)).toBe(true);
    expect(yearInRange(YEAR_MIN - 1)).toBe(false);
    expect(parseYmd(`${YEAR_MAX + 1}.01.01`)).toBeNull();
  });
  it("행사일 줄: 기간은 두 줄, 하루는 한 줄", () => {
    expect(projectDateLines("2025.07.31-2025.10.10")).toEqual(["2025.07.31-", "2025.10.10"]);
    expect(projectDateLines("2025.7.3 ~ 2025.7.5")).toEqual(["2025.07.03-", "2025.07.05"]);
    expect(projectDateLines("2026.09.09")).toEqual(["2026.09.09"]);
    expect(splitProjectDate("2026.09.09")).toEqual({ start: "2026.09.09", end: "" });
    expect(eventDateOf("2025.7.3-2025.7.5")).toBe("2025.07.03");
  });
});

describe("비용 분류 고정 번호", () => {
  it("기타·미선택 소분류는 자유 입력, 고정 분류는 지우지 못한다", () => {
    expect(isFreeCate2(0)).toBe(true);
    expect(isFreeCate2(CATE2_ETC)).toBe(true);
    expect(isFreeCate2(CATE2_NONE)).toBe(true);
    expect(isFreeCate2(5)).toBe(false);
    expect(isFixedCate1(CATE1_ETC)).toBe(true);
    expect(isFixedCate2(0)).toBe(false);
    expect(isFixedCate2(CATE2_NONE)).toBe(true);
  });
});

describe("프로젝트 번호 떼기: 가져오기 SQL과 같은 규칙", () => {
  it("다섯 자리 번호와 아무 번호 떼기", () => {
    expect(fiveCode("[26001] 행사")).toBe("26001");
    expect(fiveCode("[123] 행사")).toBe("");
    expect(withoutAnyCode("  [123]  행사")).toBe("행사");
    expect(withoutAnyCode("행사 [123]")).toBe("행사 [123]");
    expect(ANY_CODE_SQL).toBe(String.raw`'^[[:space:]]*\\[[0-9]+\\][[:space:]]*'`);
  });
});

describe("짧은 이름 설정", () => {
  it("없거나 빈칸이면 P8, 적은 값은 그대로", () => {
    expect(DEFAULTS.siteShort).toBe("P8");
    expect(parseSettings({}).siteShort).toBe("P8");
    expect(parseSettings({ siteShort: "  " }).siteShort).toBe("P8");
    expect(parseSettings({ siteShort: " PL " }).siteShort).toBe("PL");
  });
});
