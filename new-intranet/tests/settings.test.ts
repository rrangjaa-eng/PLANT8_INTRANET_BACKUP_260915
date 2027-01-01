/** 시스템 설정 규칙·변경 기록 비교 (DB 없이 도는 순수 함수) */
import { readReason } from "@/lib/readReason";
import { describe, expect, it } from "vitest";
import { checkTeams, DEFAULTS, encodeSetting, isMailPort, linesOf, parseSettings, taxSaveBlock, yearList } from "@/lib/settingsRules";
import { diffRows, ownCols, valuesOf } from "@/lib/audit";
import { checkReasons, REASON_ETC, reasonMissing, resolveReason } from "@/lib/reasons";
import { checkFormula, checkTaxRules, ruleCalc, rulesOf, taxCalcBy, type TaxMode } from "@/lib/taxFormula";
import { fieldLabel, parseDetail } from "@/lib/auditLabels";

describe("설정 읽기", () => {
  it("저장된 값이 없으면 기본값", () => {
    expect(parseSettings({})).toEqual(DEFAULTS);
  });
  it("읽을 수 없는 값은 기본값으로 돌아간다", () => {
    const s = parseSettings({ teams: "{깨짐", perProjects: "9999", sessionHours: "0", siteUrl: "javascript:alert(1)", mailOn: "N", siteName: "  " });
    expect(s.teams).toEqual(DEFAULTS.teams);
    expect(s.perProjects).toBe(DEFAULTS.perProjects);
    expect(s.sessionHours).toBe(DEFAULTS.sessionHours);
    expect(s.siteUrl).toBe("");
    expect(s.mailOn).toBe(false);
    expect(s.siteName).toBe(DEFAULTS.siteName);
  });
  it("저장 → 읽기가 같은 값", () => {
    const raw = { teams: encodeSetting("teams", ["기획1팀", "신규팀"]), mailOn: encodeSetting("mailOn", false), yearFrom: encodeSetting("yearFrom", 2021), yearTo: encodeSetting("yearTo", null) };
    const s = parseSettings(raw);
    expect(s.teams).toEqual(["기획1팀", "신규팀"]);
    expect(s.mailOn).toBe(false);
    expect(s.yearFrom).toBe(2021);
    expect(s.yearTo).toBeNull();
  });
});

describe("목록 년도", () => {
  it("년도 칸: 정하지 않으면 올해·내년 + 프로젝트가 있는 해만 (빈 해는 건너뜀)", () => {
    expect(yearList({ yearFrom: null, yearTo: null }, 2026, [2019, 2025, 2026])).toEqual(["2019", "2025", "2026", "2027"]);
    expect(yearList({ yearFrom: null, yearTo: null }, 2026, [])).toEqual(["2026", "2027"]);
  });
  it("년도 칸: 첫 해·마지막 해를 정하면 그 사이는 이어서, 마지막 해 뒤라도 프로젝트가 있는 해는 늘 나온다", () => {
    expect(yearList({ yearFrom: 2025, yearTo: 2027 }, 2026, [2019, 2029])).toEqual(["2025", "2026", "2027", "2029"]);
    expect(yearList({ yearFrom: 2030, yearTo: 2020 }, 2026, [])).toEqual(["2026"]);
    // 해가 바뀌어도 올해는 항상 들어 있다
    expect(yearList({ yearFrom: 2025, yearTo: 2027 }, 2028, [])).toEqual(["2025", "2026", "2027", "2028"]);
  });
  it("년도 칸: 주소로 고른 해는 목록에 없어도 보여 준다 (엉뚱한 값은 무시)", () => {
    expect(yearList({ yearFrom: null, yearTo: null }, 2026, [], "2021")).toEqual(["2021", "2026", "2027"]);
    expect(yearList({ yearFrom: null, yearTo: null }, 2026, [], "all")).toEqual(["2026", "2027"]);
    // 받는 해의 범위는 dates.ts 한 곳(1990~2100): 1999년 행사는 날짜로 받으므로 목록에도 나오고, 1985·2101은 빠진다
    expect(yearList({ yearFrom: null, yearTo: null }, 2026, [1999, 1985, 2101, 20260], "99999")).toEqual(["1999", "2026", "2027"]);
    expect(yearList({ yearFrom: null, yearTo: null }, 2026, [], "1985")).toEqual(["2026", "2027"]);
  });
});

describe("목록 검사", () => {
  it("한 줄에 하나: 빈 줄·중복 제거", () => {
    expect(linesOf(" 기획1팀 \r\n\n기획2팀\n기획1팀")).toEqual(["기획1팀", "기획2팀"]);
  });
  it("고정 팀·역할 이름은 팀으로 쓸 수 없다", () => {
    expect(checkTeams(["기획1팀"])).toBe("");
    expect(checkTeams([])).not.toBe("");
    expect(checkTeams(["관리팀"])).not.toBe("");
    expect(checkTeams(["admin"])).not.toBe("");
  });
});

describe("변경 기록", () => {
  it("바뀐 칸만 남기고 비밀번호 값은 가린다", () => {
    const d = diffRows({ a: "1", b: null, neo_pass: "x", app_date: "2026-01-01" }, { a: "2", b: "", neo_pass: "y", app_date: "2026-02-02" });
    expect(d).toEqual({ a: ["1", "2"], neo_pass: ["(가림)", "(바꿈)"] });
  });
  it("추가·삭제 내용에는 비밀번호와 빈 칸이 없다", () => {
    expect(valuesOf({ neo_id: "kim", neo_pass: "secret", neo_mail: "" })).toEqual({ neo_id: "kim" });
  });
  it("지운 자료는 원문 그대로: 앞뒤 빈칸·등록 시각을 남기고, 빈 글자와 값 없음을 구분한다", () => {
    const row = { quo_remark: " 앞뒤 빈칸 ", quo_company: "", card_num: null, app_date: "2026-01-02 03:04:05", neo_pass: "secret", company_text: "보이는 글자", pay_account: " 1111-2222" };
    expect(valuesOf(ownCols("line", row), true)).toEqual({ quo_remark: " 앞뒤 빈칸 ", quo_company: "", app_date: "2026-01-02 03:04:05", pay_account: " ****-2222" });
    expect(fieldLabel("line", "app_date")).toBe("등록 시각");
  });
  it("칸 이름을 한글로, 깨진 내용은 빈 기록으로", () => {
    expect(fieldLabel("project", "project_name")).toBe("행사명");
    expect(fieldLabel("project", "모르는칸")).toBe("모르는칸");
    expect(parseDetail("{깨짐")).toEqual({});
  });
});

describe("세금 계산식", () => {
  const rule = (mode: TaxMode, formula: string) => ({ name: "x", mode, formula });
  it("기본 구분: 부가세 +10%, 사업소득 ×0.967, 기타소득 ×0.78", () => {
    const rules = DEFAULTS.taxRules;
    expect(taxCalcBy(rules, "부가세", 1_000_000)).toEqual({ kind: "vat", amount: 100_000, pay: 1_100_000 });
    expect(taxCalcBy(rules, "부가세", 12_345).pay).toBe(13_580);
    expect(taxCalcBy(rules, "원천징수세액(당사자)", 1_000_000)).toEqual({ kind: "withhold", amount: 33_000, pay: 967_000 });
    expect(taxCalcBy(rules, "원천징수세액(당사자)", 123_456).pay).toBe(119_382); // 119,381.952 → 반올림
    expect(taxCalcBy(rules, "기타소득", 1_000_000)).toEqual({ kind: "withhold", amount: 220_000, pay: 780_000 });
    expect(taxCalcBy(rules, "기타소득", 123_456).pay).toBe(96_296); // 96,295.68
    for (const t of ["없음", "원천징수세액(Client)", "도우미 세액징수", "", null]) expect(taxCalcBy(rules, t, 50_000)).toEqual({ kind: "none", amount: 0, pay: 50_000 });
  });
  it("목록에 없는 옛 구분은 처음 설치 때 같은 이름의 식만 쓰고, 이름 글자로 짐작하지 않는다", () => {
    expect(taxCalcBy([], "부가세", 1000).pay).toBe(1100);
    expect(taxCalcBy([], "원천징수세액(당사자)", 1000).pay).toBe(967);
    // 예전엔 「사업소득」 글자를 보고 3.3%를 뺐다
    expect(taxCalcBy([], "원천징수세액(사업소득)", 1000).pay).toBe(1000);
    expect(taxCalcBy([], "아무거나", 1000).pay).toBe(1000);
  });
  it("버림·절사·올림과 소수 오차", () => {
    expect(ruleCalc(rule("pay", "버림(공급가 * 0.967)"), 123_456).pay).toBe(119_381);
    expect(ruleCalc(rule("pay", "절사10(공급가 * 0.967)"), 123_456).pay).toBe(119_380);
    expect(ruleCalc(rule("pay", "올림(공급가 * 0.967)"), 123_456).pay).toBe(119_382);
    expect(ruleCalc(rule("sub", "절사10(공급가 * 3%) + 절사10(절사10(공급가 * 3%) * 10%)"), 123_456)).toEqual({ kind: "withhold", amount: 4_070, pay: 119_386 });
    expect(ruleCalc(rule("sub", "버림(공급가 * 0.1 * 3)"), 100_000).amount).toBe(30_000); // 0.1*3 = 0.30000000000000004
    expect(ruleCalc(rule("add", "(공급가 - 1000) / 2 × 10%"), 21_000).pay).toBe(22_000);
    expect(ruleCalc(rule("add", "-(-공급가) * 10%"), 1000).pay).toBe(1100);
  });
  it("읽을 수 없는 식은 안내 문구를 낸다", () => {
    for (const f of ["", "공급가 *", "공급가 * (0.9", "공급가 0.9", "alert(1)", "공급가 / 0", "반올림 공급가", "1,000", "공급가 * %", "공급가)", "0 - 공급가", "constructor", "공급가.toString()"])
      expect(checkFormula(f), f).not.toBe("");
    for (const f of ["공급가", "공급가*0.967", "절사100(공급가 × 22%)", "1000"]) expect(checkFormula(f), f).toBe("");
    expect(checkFormula("(".repeat(60) + "공급가" + ")".repeat(60))).not.toBe("");
    expect(checkFormula("1+".repeat(150) + "1")).toContain("깁니다");
  });
  it("구분 목록 검사", () => {
    expect(checkTaxRules(DEFAULTS.taxRules)).toBe("");
    expect(checkTaxRules([])).not.toBe("");
    expect(checkTaxRules([rule("pay", "")])).toContain("계산식");
    expect(checkTaxRules([rule("none", ""), rule("none", "")])).toContain("중복");
    expect(checkTaxRules([{ name: "", mode: "none", formula: "" }])).toContain("이름");
    expect(rulesOf([{ name: " a ", mode: "none", formula: "쓰레기" }])).toEqual([{ id: "n:a", name: "a", mode: "none", formula: "" }]);
    expect(rulesOf([{ name: "a", mode: "eval" }])).toBeNull();
    expect(rulesOf("x")).toBeNull();
  });
  it("저장 → 읽기, 예전 이름 목록 넘겨받기, 깨진 값", () => {
    const mine = [{ name: "없음", mode: "none" as const, formula: "" }, { name: "강사료", mode: "pay" as const, formula: "절사10(공급가 * 0.912)" }];
    const s = parseSettings({ taxRules: encodeSetting("taxRules", mine) });
    expect(s.taxRules).toEqual(mine.map((r) => ({ id: `n:${r.name}`, ...r })));
    expect(s.taxOptions).toEqual(["없음", "강사료"]);
    const old = parseSettings({ taxOptions: JSON.stringify(["없음", "부가세", "특별"]) });
    expect(old.taxOptions).toEqual(["없음", "부가세", "특별", "기타소득"]);
    expect(old.taxRules[1]).toEqual({ id: "vat", name: "부가세", mode: "add", formula: "반올림(공급가 * 10%)" });
    expect(old.taxRules[2]).toEqual({ id: "n:특별", name: "특별", mode: "none", formula: "" });
    expect(parseSettings({ taxRules: "{깨짐" }).taxRules).toEqual(DEFAULTS.taxRules);
    expect(parseSettings({ taxRules: JSON.stringify([{ name: "a", mode: "pay", formula: "공급가 *" }]) }).taxRules).toEqual(DEFAULTS.taxRules);
    // 읽지 못한 동안은 페이먼트 저장을 막는다(서버·화면 같은 문구). 정상 설정·설정 없음은 막지 않는다
    const broken = parseSettings({ taxRules: "{깨짐" });
    expect(broken.taxRulesBroken).not.toBe("");
    expect(taxSaveBlock(broken)).toContain("저장할 수 없습니다");
    expect(taxSaveBlock(parseSettings({}))).toBe("");
    expect(taxSaveBlock(s)).toBe("");
  });
});

describe("사유 고르기", () => {
  const list = ["거래처 요청", "선금"];
  it("목록에서 고른 값만 받는다", () => {
    expect(resolveReason("선금", "무시", list)).toBe("선금");
    expect(resolveReason("없는 사유", "아무 글", list)).toBe("");
    expect(resolveReason("", "아무 글", list)).toBe("");
  });
  it("기타는 적은 글을 쓰고, 비면 빈 값", () => {
    expect(resolveReason(REASON_ETC, "  직접 적음 ", list)).toBe("직접 적음");
    expect(resolveReason(REASON_ETC, "  ", list)).toBe("");
    expect(resolveReason(REASON_ETC, "x", [])).toBe("x");
  });
  it("사유가 빈 까닭: 안 고름·기타인데 안 적음·설정에서 빠짐을 나눠 알린다", () => {
    expect(reasonMissing("", "반려 사유")).toBe("반려 사유를 선택해 주세요.");
    expect(reasonMissing(REASON_ETC, "반려 사유")).toBe("반려 사유를 입력해 주세요.");
    expect(reasonMissing("중복 요청", "반려 사유")).toMatch(/「중복 요청」은 그사이 설정에서 제외되었습니다. 다시 선택/);
  });
  it("덧붙일 말: 어떤 사유든 뒤에 이어 붙고, 비면 사유만. 합쳐 1000자까지", () => {
    const fd = (v: Record<string, string>) => { const f = new FormData(); for (const [k, x] of Object.entries(v)) f.set(k, x); return f; };
    expect(readReason(fd({ reason_pick: "선금", reason_more: " 견적은 110만원 " }), "반려 사유", list)).toBe("선금 · 견적은 110만원");
    expect(readReason(fd({ reason_pick: REASON_ETC, reason: "직접", reason_more: "더" }), "반려 사유", list)).toBe("직접 · 더");
    expect(readReason(fd({ reason_pick: "선금" }), "반려 사유", list)).toBe("선금");
    expect(() => readReason(fd({ reason_pick: "", reason_more: "더" }), "반려 사유", list)).toThrow("반려 사유를 선택해 주세요.");
    expect(() => readReason(fd({ reason_pick: "선금", reason_more: "가".repeat(999) }), "반려 사유", list)).toThrow();
  });
  it("목록 검사와 저장 → 읽기", () => {
    expect(checkReasons(list, "사유")).toBe("");
    expect(checkReasons([], "사유")).toBe("");
    expect(checkReasons([REASON_ETC], "사유")).not.toBe("");
    expect(checkReasons(["가".repeat(61)], "사유")).not.toBe("");
    expect(checkReasons(Array.from({ length: 21 }, (_, i) => `사유${i}`), "사유")).not.toBe("");
    expect(parseSettings({ rejectReasons: encodeSetting("rejectReasons", []) }).rejectReasons).toEqual([]);
    expect(parseSettings({ payDateReasons: encodeSetting("payDateReasons", list) }).payDateReasons).toEqual(list);
    expect(parseSettings({ rejectReasons: "{깨짐" }).rejectReasons).toEqual(DEFAULTS.rejectReasons);
  });
});

describe("세금 식 (점검)", () => {
  const vat = { name: "부가세", mode: "add" as TaxMode, formula: "반올림(공급가 * 10%)" };
  const pay = { name: "사업소득", mode: "pay" as TaxMode, formula: "공급가 * 0.967" };
  it("공급가가 음수면 절댓값으로 계산한 뒤 부호를 붙인다", () => {
    expect(ruleCalc(vat, -100_000)).toEqual({ kind: "vat", amount: -10_000, pay: -110_000 });
    expect(ruleCalc(pay, -100_000)).toEqual({ kind: "withhold", amount: -3_300, pay: -96_700 });
    expect(ruleCalc(vat, 100_000)).toEqual({ kind: "vat", amount: 10_000, pay: 110_000 });
  });
  it("빼기 식이 공급가보다 크면 저장 검사에서 거른다 (읽을 때는 그대로 둔다)", () => {
    expect(checkFormula("공급가*2", "sub")).toMatch(/지급 금액이 0보다 작아/);
    expect(checkFormula("공급가*2")).toBe("");
    expect(checkFormula("반올림(공급가 * 3.3%)", "sub")).toBe("");
    const list = [{ name: "이상한 빼기", mode: "sub" as TaxMode, formula: "공급가*2" }];
    expect(checkTaxRules(list)).toMatch(/지급 금액/);
    expect(checkTaxRules(list, false)).toBe("");
  });
  it("저장된 세금 구분을 읽지 못하면 기본값으로 계산하되 까닭을 남긴다", () => {
    const st = parseSettings({ taxRules: "{깨진 값" });
    expect(st.taxRulesBroken).not.toBe("");
    expect(parseSettings({}).taxRulesBroken).toBe("");
  });
});

describe("메일 포트 (⑨)", () => {
  it("25·465·587만 쓸 수 있다", () => {
    expect([25, 465, 587].every(isMailPort)).toBe(true);
    expect([0, 22, 80, 443, 2525, 3306, 65535].some(isMailPort)).toBe(false);
  });
});
