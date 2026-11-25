/** 시스템 설정 규칙·변경 기록 비교 (DB 없이 도는 순수 함수) */
import { describe, expect, it } from "vitest";
import { checkTeams, codePrefix, DEFAULTS, encodeSetting, linesOf, parseSettings, yearList } from "@/lib/settingsRules";
import { diffRows, valuesOf } from "@/lib/audit";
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

describe("년도·번호 연도", () => {
  it("년도 칸: 정하지 않으면 자료의 첫 해 ~ 내년, 올해는 항상 포함", () => {
    expect(yearList({ yearFrom: null, yearTo: null }, 2026, 2024)).toEqual(["2024", "2025", "2026", "2027"]);
    expect(yearList({ yearFrom: 2030, yearTo: 2020 }, 2026, null)).toEqual(["2026"]);
    expect(yearList({ yearFrom: 2025, yearTo: 2029 }, 2026, 2019)).toEqual(["2025", "2026", "2027", "2028", "2029"]);
  });
  it("번호 연도 지정은 정한 해 안에서만 쓰이고 해가 바뀌면 풀린다", () => {
    const s = { codeYear: "27", codeYearSetIn: "2026" };
    expect(codePrefix(s, "2026-12-30 10:00:00")).toBe("27");
    expect(codePrefix(s, "2027-01-02 10:00:00")).toBe("27");
    expect(codePrefix({ codeYear: "26", codeYearSetIn: "2026" }, "2027-01-02 10:00:00")).toBe("27");
    expect(codePrefix({ codeYear: "", codeYearSetIn: "" }, "2026-06-01 00:00:00")).toBe("26");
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
  it("칸 이름을 한글로, 깨진 내용은 빈 기록으로", () => {
    expect(fieldLabel("project", "project_name")).toBe("행사명");
    expect(fieldLabel("project", "모르는칸")).toBe("모르는칸");
    expect(parseDetail("{깨짐")).toEqual({});
  });
});
