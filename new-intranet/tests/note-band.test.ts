/** 안내 띠(시험 기간·관리팀 공지): 흐르는 글은 못 읽는 사람이 생기므로 멈춤·펼침·움직임 줄이기를 함께 지킨다 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NoteBand } from "@/components/NoteBand";
import { noteLoopSec } from "@/lib/siteNotesText";

const css = fs.readFileSync(path.join(process.cwd(), "src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

describe("안내 띠(시험 기간·관리팀 공지)", () => {
  it("이어 돌리려고 둔 둘째 글은 화면 읽기에 숨긴다. 펼치는 단추에는 이름과 상태가 있다", () => {
    const html = renderToStaticMarkup(createElement(NoteBand, { label: "공지", text: "마감은 25일입니다" }));
    expect(html.match(/마감은 25일입니다/g)).toHaveLength(2);
    expect(html.match(/<span aria-hidden="true">마감은 25일입니다/g)).toHaveLength(1);
    expect(html).toMatch(/<button type="button"[^>]*aria-expanded="false"[^>]*aria-label="공지 전체 보기"/);
  });
  it("글이 길어도 짧아도 1초에 60px 로 흐른다", () => {
    for (const px of [600, 1200, 6000]) expect(px / noteLoopSec(px)).toBe(60);
  });
  it("멈춤은 마우스와 키보드 초점에만 건다. 누른 뒤 남는 초점까지 걸면 접은 뒤 다시 흐르지 않는다", () => {
    expect(css).toMatch(/\.site-note:has\(:focus-visible\) \.note-run \{ animation-play-state: paused/);
    expect(css).toMatch(/@media \(hover: hover\) \{ \.site-note:hover \.note-run \{ animation-play-state: paused/);
    expect(css).not.toMatch(/\.site-note[^{]*:focus-within/);
  });
  it("공지 띠 위의 초점 테두리는 글자색이고, 글이 바뀌면 첫머리부터 다시 흐른다", () => {
    expect(css).toMatch(/\.note-more:focus-visible \{ outline-color: currentColor/);
    const notes = fs.readFileSync(path.join(process.cwd(), "src/components/SiteNotes.tsx"), "utf8");
    expect(notes.match(/<NoteBand key=\{(notes\.\w+)\} [^>]*text=\{\1\}/g)).toHaveLength(2);
  });
  it("움직임 줄이기를 켠 기기에서는 흐르던 글이 줄을 바꿔 전부 보이고, 같은 글이 두 번 보이지 않는다", () => {
    const reduce = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce) {\n  .note-run") + 1);
    expect(reduce).toMatch(/^[^@]*\.note-run > span \{ white-space: pre-line/);
    expect(reduce).toMatch(/^[^@]*\.note-run > span \+ span, \.note-more \{ display: none/);
  });
});
