import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TEAM_TONES, teamsShown, teamTone } from "@/lib/calendarRules";

/** 관리팀·대표 캘린더의 팀별 색(12-31 사용자 요청) */
const css = readFileSync("src/app/globals.css", "utf8");
const page = readFileSync("src/app/(app)/inbox/calendar.tsx", "utf8");
const hex = (name: string) => new RegExp(`${name}: (#[0-9a-f]{6});`).exec(css)?.[1] ?? "";
const TONES = [...Array.from({ length: TEAM_TONES }, (_, i) => String(i + 1)), "m", "x"];

describe("팀 색 고르기", () => {
  const teams = ["기획1팀", "기획2팀", "Brand"];
  it("설정 「팀 목록」의 차례로 정하고, 띄어쓰기·대소문자가 달라도 같은 팀이다", () => {
    expect(["기획1팀", " 기획2팀 ", "brand"].map((t) => teamTone(teams, t))).toEqual(["1", "2", "3"]);
  });
  it("이름을 바꿔도 자리가 같아 색이 그대로다", () => expect(teamTone(["기획1팀", "새이름", "Brand"], "새이름")).toBe(teamTone(teams, "기획2팀")));
  it("대표·관리팀은 한 색, 팀이 없거나 목록에 없는 팀은 옅은 회색", () => {
    expect(["대표", "관리팀", "팀 없음", "", "없어진 팀", "현재없음"].map((t) => teamTone(teams, t))).toEqual(["m", "m", "x", "x", "x", "x"]);
    expect(teamTone(["현재없음", "새팀"], "현재없음")).toBe("x"); // 목록에 있어도 팀이 없다는 뜻
  });
  it("팀이 색보다 많으면 처음 색부터 다시 쓴다", () => {
    const many = Array.from({ length: 30 }, (_, i) => `팀${i + 1}`);
    expect(new Set(many.slice(0, TEAM_TONES).map((t) => teamTone(many, t))).size).toBe(TEAM_TONES);
    expect(teamTone(many, `팀${TEAM_TONES + 1}`)).toBe("1");
    expect(many.every((t) => TONES.includes(teamTone(many, t)))).toBe(true);
  });
  it("색 안내는 보이는 팀만, 설정 차례대로 한 번씩", () => {
    expect(teamsShown(teams, ["팀 없음", "brand", undefined, "관리팀", "기획1팀", "Brand", "옛팀"])).toEqual(["기획1팀", "brand", "관리팀", "옛팀", "팀 없음"]);
  });
});

describe("화면", () => {
  it("번호마다 색이 있고, 번호 클래스가 다른 규칙의 이름과 겹치지 않는다", () => {
    for (const t of TONES) {
      expect(css).toContain(`.cal-t${t} { --team: var(--team-${t}); --team-on: var(--team-${t}-on); }`);
      expect(page).not.toMatch(new RegExp(`cal-t${t}\\b`)); // 화면은 teamTone 으로만 고른다. 공통 클래스와 이름이 같으면 모든 팀이 한 색이 된다
    }
    expect(css).not.toContain(`--team-${TEAM_TONES + 1}:`);
  });
  it("막대·색 안내·휴대폰 목록이 모두 팀 색을 쓰고, 추가한 일정은 휴대폰 목록에도 색과 이름이 있다", () => {
    expect(page).toContain("export const tintOf = (teams: Parameters<typeof teamTone>[0], e: CalItem) => (e.hue ? `${look(e)} cal-team cal-t${teamTone(teams, e.hue)}` : look(e));");
    expect(page).toContain("className: `cal-ev ${tint(e)} ${at.className}`");
    expect(page).toContain("<i className={`cal-pro cal-team cal-t${teamTone(teams, t)}`} />{t}");
    expect(page).toContain('{(e.hue || look(e) === "cal-add" || isLeave(e)) && <i className={`${tint(e)} cal-dot`} />}');
    expect(page).toContain('export const stateOf = (e: CalItem) => (e.wait ? "승인 전" : e.kind === "일정" ? "추가 일정" : "");');
    expect(page.match(/stateOf\(e\)/g)?.length).toBeGreaterThanOrEqual(3); // 막대·도움말·목록: 색을 못 보는 사람에게도 종류를 알린다
    for (const rule of [".cal-pro.cal-team { background: var(--team); color: var(--team-on); }", ".cal-ev.cal-pro.cal-team { background: var(--team-edge); }", ".cal-dot.cal-pro.cal-team { background: var(--team-edge); }"]) expect(css).toContain(rule);
  });
  it("추가한 일정은 어디서나 흰 바탕에 선과 글자만 색이다: 관리팀·대표에게는 팀 색, 기획팀에게는 행사 색", () => {
    expect(css).toContain(".cal-ev.cal-add, .cal-ev.at.cal-add, .cal-key .cal-add, .cal-dot.cal-add { background: var(--surface); border: 1px solid currentColor; }");
    for (const rule of [".cal-add { color: var(--act); }", ".cal-add.cal-team { color: var(--team-line); }", ".cal-ev.cal-add .t { color: inherit; }"]) expect(css).toContain(rule);
    expect(css.match(/^[^\n/]*\.cal-add[^\n]*\{[^}]*(background|border)[a-z-]*: /gm)).toHaveLength(1); // 바탕과 선을 정하는 곳은 한 줄뿐: 휴대폰만 다르게 채우거나 선을 없애지 않는다
    expect(css).toContain(".cal-ev.cal-note { background: var(--note-bar); }"); // 휴대폰의 가는 막대: 공지는 채우고 추가 일정은 선만
  });
  it("위 줄은 색 안내만 줄어들고(「일정 추가」와 겹치지 않게), 좁은 창에서는 색 안내를 다음 줄로 내린다", () => {
    expect(css).toMatch(/@media screen \{ \.cal-bar > \* \{ flex: none; \} \.cal-bar h2 \{ white-space: nowrap; \} \.cal-bar > \.cal-key \{ flex: 0 1 auto; min-width: 0; \} \.cal-key \.teams \{ flex: 1 1 0; min-width: 0; [^}]*overflow: hidden; \} \}/);
    expect(css).toMatch(/max-width: 900px\) \{ \.cal-bar \{ flex-wrap: wrap; \} \.cal-bar > \.cal-key \{ order: 1; flex: 1 1 100%;/);
  });
  it("글자가 바탕 위에서 4.5:1 이상으로 읽힌다(흰 바탕의 추가 일정도)", () => {
    const y = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a: string, b: string) => { const [hi, lo] = [y(a), y(b)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
    for (const n of TONES.map((t) => `--team-${t}`)) expect(ratio(hex(`${n}-on`), hex(n)), n).toBeGreaterThan(4.5);
    const part = Number(/--team-line: color-mix\(in srgb, var\(--team-on\) (\d+)%, var\(--team\)\)/.exec(css)![1]) / 100;
    const mix = (a: string, b: string) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * part + parseInt(b.slice(i, i + 2), 16) * (1 - part)).toString(16).padStart(2, "0")).join("")}`;
    for (const n of TONES.map((t) => `--team-${t}`)) expect(ratio(mix(hex(`${n}-on`), hex(n)), hex("--surface")), n).toBeGreaterThan(4.5);
    expect(ratio(hex("--act"), hex("--surface"))).toBeGreaterThan(4.5);
  });
});
