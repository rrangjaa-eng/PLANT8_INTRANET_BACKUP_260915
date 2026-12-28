/** 관리팀 화면: 등록 양식 접기, 휴대폰 카드 이름표, 시스템 설정 「저장 안 됨」 표시(불편-89·113·117) */
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { baseAfter } from "@/lib/keepForm";
import { withoutFlash } from "@/lib/flashParams";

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
  it("표시는 InputGuard 가 폼에 달고, 묶음 제목·저장 단추 옆 글자는 그 표시로만 보인다", () => {
    const g = read("src/components/InputGuard.tsx");
    expect(g).toContain('f.dataset.dirty = "1"');
    expect(g).toContain("[window, EDITED, onRefilled]");
    const css = read("src/app/globals.css");
    expect(css).toContain(".unsaved-mark { display: none; }");
    expect(css).toContain(".set-sec:has(form[data-dirty]) > h2 .unsaved-mark");
    const s = read(APP + "settings/page.tsx");
    expect(s.match(/\{unsaved\}/g)).toHaveLength(2);
    // 시험 발송 주소는 저장하는 값이 아니다
    expect(s).toMatch(/action=\{testMailAction\} data-nodirty=""/);
  });
});
