/** 두 사람이 고친 것을 견줄 때 화면 글자가 아니라 저장될 값으로 견준다 (lib/sameSaved, 3차 검토 5·6) */
import { describe, expect, it } from "vitest";
import { sameAccount, sameAmount, sameClient, sameDates, sameField, sameInvoices, sameMembers, sameMoney, samePayAsk, savedInvoices } from "@/lib/sameSaved";
import { poOf, samePo } from "@/lib/po";
import { REASON_ETC, reasonOf } from "@/lib/reasons";
import { BLANK, mergeRow, sameVals, tellRow } from "@/lib/lineMerge";
import { mergeMine } from "@/lib/mergeMine";

describe("저장되는 모습이 같은가", () => {
  it("금액은 쉼표·빈칸과 0 을 같게, 숫자가 아닌 글은 글자로", () => {
    expect(sameAmount("1000", "1,000")).toBe(true);
    expect(sameAmount("", "0")).toBe(true);
    expect(sameAmount("1000", "1001")).toBe(false);
    expect(sameAmount("-500", "500", true)).toBe(false);
  });
  it("폼의 보통 칸은 앞뒤 빈칸만 무시하고, 체크는 그대로", () => {
    expect(sameField(" 가 ", "가")).toBe(true);
    expect(sameField(true, false)).toBe(false);
  });
  it("저장할 때 글자를 다듬는 칸은 다듬은 값으로 견준다(5차 검토 22): 사전견적 빈칸과 0, 목록의 빈 줄, 행사명 앞 번호, 주소 끝 빗금", () => {
    const same: [string, string, string][] = [["quotation", "0", ""], ["quotation", "1000", "1,000"], ["teams", "가\n\n나 \n가", "가\n나"], ["payDateReasons", "가\r\n", "가"], ["rejectReasons", " 가", "가"],
      ["projectname", "[26001] 봄 행사", "봄 행사"], ["siteUrl", "https://a.kr/", "https://a.kr"], ["align", "", "0"], ["passMin", "08", "8"]];
    for (const [n, a, b] of same) expect(sameField(a, b, n), n).toBe(true);
    const diff: [string, string, string][] = [["quotation", "0", "1"], ["teams", "가\n나", "나\n가"], ["yearFrom", "", "0"], ["projectname", "[26001] 봄", "가을"], ["cost_12", "", "0"], ["memo", "0", ""]];
    for (const [n, a, b] of diff) expect(sameField(a, b, n), n).toBe(false);
    // 내가 0 만 지웠고 남이 12,000 으로 바꿨으면 남의 값을 둔다
    expect(mergeMine("0", "", "12,000", (a, b) => sameField(a, b, "quotation"))).toEqual({ value: "12,000" });
  });
  it("세금 구분 표: 세액을 저장하지 않는 구분이면 세액 칸을 견주지 않는다", () => {
    const m = { supply: "100,000", tax: "없음", amount: "" }, taxed = (t: string) => t !== "없음";
    expect(sameMoney(m, { ...m, supply: "100000", amount: "10,000" }, taxed)).toBe(true);
    expect(sameMoney({ ...m, tax: "부가세" }, { ...m, tax: "부가세", amount: "10,000" }, taxed)).toBe(false);
    expect(sameMoney(m, { ...m, tax: "부가세" }, taxed)).toBe(false);
  });
  it("지급희망일: 날짜가 없으면 사유는 저장되지 않고, 고르는 사유로 바꾸면 적던 글은 저장되지 않는다", () => {
    expect(samePayAsk({ date: "", pick: "업체 요청", typed: "" }, { date: "", pick: "", typed: "" })).toBe(true);
    expect(samePayAsk({ date: "2026-12-30", pick: "업체 요청", typed: "남은 글" }, { date: "2026-12-30", pick: "업체 요청", typed: "" })).toBe(true);
    expect(samePayAsk({ date: "2026-12-30", pick: REASON_ETC, typed: "가" }, { date: "2026-12-30", pick: REASON_ETC, typed: "나" })).toBe(false);
    expect(reasonOf("목록에 없는 말", ["업체 요청"])).toEqual({ pick: REASON_ETC, typed: "목록에 없는 말" });
  });
  it("계좌: 은행 이름·번호의 적는 꼴 차이는 같은 계좌", () => {
    const a = { bank: "KB국민은행", account: "111-22-444", holder: "가" };
    expect(sameAccount(a, { bank: "국민", account: "111 22 444", holder: " 가" })).toBe(true);
    expect(sameAccount(a, { ...a, account: "111-22-445" })).toBe(false);
  });
  it("계산서: 쉼표와 빈 줄 차이는 같고, 메모·발행일 차이는 다르다", () => {
    const a = [{ money: "1,000", date: "2026-12-01" }];
    expect(sameInvoices(a, [{ money: "1000", date: "2026-12-01" }, { money: "", date: "" }])).toBe(true);
    expect(sameInvoices([{ money: "1,000(선금)", date: "" }], [{ money: "1000(선금)", date: "" }])).toBe(true);
    expect(sameInvoices([{ money: "1,000(선금)", date: "" }], [{ money: "1,000(잔금)", date: "" }])).toBe(false);
    expect(sameInvoices(a, [{ money: "1,000", date: "2026-12-02" }])).toBe(false);
    expect(sameInvoices(a, [{ ...a[0], issuer: " ", memo: "" }])).toBe(true);
    expect(sameInvoices(a, [{ ...a[0], issuer: "가나" }])).toBe(false);
    expect(sameInvoices([{ ...a[0], memo: "선금" }], [{ ...a[0], memo: "잔금" }])).toBe(false);
    // 발행처만 적고 금액을 아직 안 적은 줄도 버리지 않는다
    expect(savedInvoices([{ money: "", date: "", issuer: "가나" }])).toHaveLength(1);
  });
  it("읽을 수 없는 옛 날짜(raw)도 저장될 값이다(점검 21): 금액만 고치면 남고, 날짜를 고르거나 금액을 비워 지우면 빠진다", () => {
    const was = [{ money: "1,000", date: "", raw: "5월 말" }];
    expect(savedInvoices([{ ...was[0], money: "2000" }])).toEqual([{ money: "2,000", date: "", raw: "5월 말" }]);
    expect(savedInvoices([{ money: "1,000", date: "2026-05-31", raw: "5월 말" }])).toEqual([{ money: "1,000", date: "2026-05-31" }]);
    expect(savedInvoices([{ ...was[0], money: "" }])).toEqual([]);
    expect(savedInvoices([{ money: "", date: "", raw: "6월 중", alone: true }])).toEqual([{ money: "", date: "", raw: "6월 중" }]);
    expect(sameInvoices(was, [{ money: "1,000", date: "" }])).toBe(false);
    expect(samePayAsk({ date: "", raw: "11월 말", pick: "", typed: "" }, { date: "", pick: "", typed: "" })).toBe(false);
  });
  it("PO 여부와 번호는 한 묶음: 남이 번호를 바꿨는데 내가 「없음」으로 바꿨으면 겹친 것이다. 번호가 있으면 「있음」이다", () => {
    expect(samePo(poOf("N", "123"), poOf("Y", " 123 "))).toBe(true);
    const was = poOf("Y", "123"), mine = poOf("N", ""), now = poOf("Y", "456");
    expect(mergeMine(was, mine, now, samePo)).toEqual({ value: mine, clash: now });
  });
  it("클라이언트와 담당자는 한 묶음", () => {
    expect(sameClient({ client: "a", name: " 김 " }, { client: "a", name: "김" })).toBe(true);
    expect(sameClient({ client: "a", name: "김" }, { client: "b", name: "김" })).toBe(false);
  });
});

describe("표 줄 비교도 저장과 같은 기준", () => {
  const v = { c1: 3, t1: "", t2: "음향", price: "1,000", qty: "1", days: "1", exe: "", company: "가", remark: "", adj: false };
  it("수량 빈칸은 1, 금액 빈칸은 0 과 같다", () => {
    expect(sameVals(v, { ...v, qty: "", days: "", exe: "0", price: "1000" })).toBe(true);
    expect(mergeRow(v, { ...v, qty: "" }, { ...v, qty: "3" })).toMatchObject({ vals: { qty: "3" }, clash: [] });
  });
});

describe("화면에서 빠진 줄에 적던 것을 글로 남긴다(tellRow)", () => {
  const v = { ...BLANK, c1: 3, t2: "음향", price: "1,000", company: "가" };
  it("고친 칸만 이름과 함께 적고, 고친 것이 없으면 빈 글", () => {
    expect(tellRow("음향", v, { ...v, price: "2,000", company: "" }, () => "대")).toBe("「음향」 항목: 단가 2,000, 업체명 (미입력)");
    expect(tellRow("음향", v, { ...v, price: "1000" }, () => "대")).toBe("");
    expect(tellRow("새로 입력하던", BLANK, { ...BLANK, company: "가", price: "0" }, () => "대")).toBe("「새로 입력하던」 항목: 단가 0, 업체명 가");
  });
  it("그사이 사용 중지된 대분류도 고를 때의 이름으로 적고, 조정으로 바꾼 것도 적는다", () => {
    expect(tellRow("음향", v, { ...v, c1: 9, n1: "무대", t2: "조명" }, () => undefined)).toBe("「음향」 항목: 대분류·소분류 무대 · 조명");
    expect(tellRow("음향", v, { ...v, exe: "200", adj: true }, () => "대")).toBe("「음향」 항목: 실행가 200 · 조정 항목");
  });
});

describe("미리 넣어 준 값이 있는 칸(지급예정일에 지급희망일)", () => {
  const HOPE = "2026-12-30";
  it("다른 사람이 날짜를 지웠는데 내가 고쳤으면 겹쳤다고 알린다(예전엔 그 위에 덮었다)", () => {
    expect(mergeMine("2026-12-29", "2026-12-31", "", Object.is, false, "2026-12-29", HOPE)).toEqual({ value: "2026-12-31", clash: "" });
  });
  it("다른 사람이 희망일과 같은 날짜로 저장했어도 겹친 것이다", () => {
    expect(mergeMine("", "2026-12-31", HOPE, Object.is, false, HOPE, HOPE)).toEqual({ value: "2026-12-31", clash: HOPE });
  });
  it("내가 손대지 않았으면 새로 넣어 줄 값", () => {
    expect(mergeMine("", HOPE, "2027-01-05", Object.is, false, HOPE, "2027-01-05")).toEqual({ value: "2027-01-05" });
    expect(mergeMine("2026-12-29", "2026-12-29", "", Object.is, false, "2026-12-29", HOPE)).toEqual({ value: HOPE });
  });
});

describe("행사 시작·종료일은 한 묶음", () => {
  it("한 사람은 시작일을, 다른 사람은 종료일을 바꾸면 섞지 않고 겹쳤다고 알린다", () => {
    const was = { start: "2026-12-10", end: "2026-12-12" };
    const mine = { ...was, start: "2026-12-11" }, now = { ...was, end: "2026-12-10" };
    expect(mergeMine(was, mine, now, sameDates)).toEqual({ value: mine, clash: now });
    expect(mergeMine(was, was, now, sameDates)).toEqual({ value: now });
  });
  it("행사 시간도 날짜와 한 덩어리이고, 비운 시간과 없는 시간은 같다. 참여 직원은 고른 차례·대소문자를 가리지 않는다", () => {
    const d = { start: "2026-12-10", end: "" };
    expect(sameDates(d, { ...d, startTime: "", endTime: "" })).toBe(true);
    expect(sameDates(d, { ...d, startTime: "09:00" })).toBe(false);
    expect([sameDates(d, { ...d, end: d.start }), sameDates(d, { ...d, end: "2026-12-11" })]).toEqual([true, false]);
    expect(sameMembers(["kim", "Lee "], ["lee", "kim"])).toBe(true);
    expect(sameMembers(["kim"], [])).toBe(false);
  });
});
