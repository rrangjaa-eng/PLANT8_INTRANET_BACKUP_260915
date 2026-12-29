/** 관리팀 화면: 등록 양식 접기, 휴대폰 카드 이름표, 시스템 설정 「저장 안 됨」 표시 */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { baseAfter } from "@/lib/keepForm";
import { listCond, withoutFlash } from "@/lib/flashParams";

const read = (p: string) => fs.readFileSync(p, "utf8");
const APP = "src/app/(app)/";

describe("등록 양식은 「등록」을 눌러야 펼친다", () => {
  it.each(["members/page.tsx", "cards/master/page.tsx"])("%s", (p) => {
    const s = read(APP + p);
    expect(s).toContain('const showForm = !!edit || q.new === "1";');
    expect(s).toMatch(/\{!showForm && <a className="btn primary" href=\{"[^"]+" \+ qs\(\{ \.\.\.keep, new: 1 \}\)\}>/);
    expect(s).toMatch(/\{showForm && \(?\s*<div className="panel">/);
  });
});

describe("휴대폰 카드", () => {
  it.each(["members/page.tsx", "cards/master/page.tsx"])("%s: 칸마다 이름표나 자리가 있다", (p) => {
    const s = read(APP + p);
    expect(s).toContain('className="m-page"');
    expect(s).toContain('className="tbl-wrap m-cards"');
    const body = s.slice(s.indexOf("<tbody>"), s.indexOf("</tbody>"));
    const cells = body.match(/<td[^>]*>/g) ?? [];
    expect(cells.length).toBeGreaterThan(4);
    for (const c of cells) expect(c).toMatch(/data-l=|m-title|m-date|m-acts|m-full/);
  });
});

describe("시스템 설정 「저장 안 됨」", () => {
  it("한 묶음을 저장해도 같은 화면이다: 다른 묶음의 적던 표시를 잃지 않는다", () => {
    expect(withoutFlash("sec=mail&msg=저장했습니다")).toBe("");
    expect(baseAfter({ path: "/settings", query: "" }, { path: "/settings", query: "sec=mail&error=x" })).toBe("keep");
    expect(withoutFlash("sort=name&sec=mail")).toBe("sort=name");
  });
  it("표시는 dirtyForms 가 폼에 달고, 묶음 제목·저장 단추 옆 글자는 그 표시로만 보인다", () => {
    expect(read("src/components/dirtyForms.ts")).toContain('form.dataset.dirty = "1"');
    expect(read("src/components/InputGuard.tsx")).toContain("markDirty(");
    const css = read("src/app/globals.css");
    expect(css).toContain(".unsaved-mark { display: none; }");
    expect(css).toContain(".set-sec:has(form[data-dirty]) > h2 .unsaved-mark");
    const s = read(APP + "settings/page.tsx");
    expect(s.match(/\{unsaved\}/g)).toHaveLength(2);
    // 시험 발송 주소는 저장하는 값이 아니다
    expect(s).toMatch(/action=\{testMailAction\} data-nodirty=""/);
  });
});

describe("목록 조건을 바꾸는 링크", () => {
  it("페이지·정렬·안내만 다르면 같은 조건, 돌아온 내역·한 행사만 보기는 다른 조건", () => {
    expect(listCond("?year=2026&page=3&sort=price&dir=asc&msg=x")).toBe(listCond("?year=2026"));
    expect(listCond("?cate1=&cate2=&company=%EA%B0%80&q=b")).toBe(listCond("?q=b&company=가")); // 검색 폼은 빈 칸도 보낸다
    expect(listCond("?returned=1")).not.toBe(listCond(""));
    expect(listCond("?event_num=230")).not.toBe(listCond("?year=2026"));
  });
  it("첫 화면의 기준값은 서버가 보낸 값으로 적는다(켜지기 전에 적은 글자를 기준값으로 적지 않는다)", () => {
    const src = read("src/components/FormKeeper.tsx");
    expect(src).toMatch(/seenObs\.observe\([^\n]*\n\s*markServed\(\);/);
  });
});
