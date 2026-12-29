/**
 * 휴대폰 화면의 키보드·화면 읽기.
 *   「검색 조건」 접기는 진짜 단추(button)이고 펼침 상태(aria-expanded)와 접히는 곳(aria-controls)을 알린다.
 *   아래 메뉴 「전체」 창은 브라우저 기본 대화창(dialog + showModal)이다: 초점이 창 안으로 가고 뒤 화면이 막힌다.
 * 숨긴 체크 상자로 여닫거나 div 로 창을 흉내 내는 꼴이 다시 생기지 않게 화면 코드 전체도 본다.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FilterFold } from "@/components/FilterFold";

const SRC = path.resolve(__dirname, "../src");
const walk = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx$/.test(e.name) ? [path.join(d, e.name)] : []));
const files = walk(SRC).map((f) => ({ f: path.relative(SRC, f), s: fs.readFileSync(f, "utf8") }));

describe("검색 조건 접기", () => {
  it("진짜 단추이고 펼침 상태와 접히는 곳을 알린다", () => {
    const html = renderToStaticMarkup(createElement(FilterFold, { on: true, children: createElement("form", { className: "filters" }) }));
    const btn = /<button[^>]*class="ff-btn btn"[^>]*>/.exec(html)?.[0] ?? "";
    expect(btn).toContain('type="button"');
    expect(btn).toContain('aria-expanded="false"');
    const id = /aria-controls="([^"]+)"/.exec(btn)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`id="${id}" class="ff-body"`);
  });
  it("숨긴 체크 상자로 여닫는 화면 코드가 없다", () => {
    expect(files.filter((x) => /type="checkbox"[^>]*aria-hidden="true"|aria-hidden="true"[^>]*type="checkbox"/.test(x.s)).map((x) => x.f)).toEqual([]);
  });
});

describe("아래 메뉴 「전체」 창", () => {
  it("dialog 를 showModal 로 연다", () => {
    const tab = files.find((x) => x.f.endsWith("TabBar.tsx"))!.s;
    expect(tab).toMatch(/<dialog[^>]*className="tab-sheet"/);
    expect(tab).toContain("openDialog(d)");
    expect(fs.readFileSync(path.join(__dirname, "../src/lib/browser.ts"), "utf8")).toContain("d.showModal()");
  });
  it("role=\"dialog\" 로 창을 흉내 내는 화면 코드가 없다(브라우저 대화창을 쓴다)", () => {
    expect(files.filter((x) => /role="dialog"/.test(x.s)).map((x) => x.f)).toEqual([]);
  });
});

describe("아래쪽 고정 메뉴", () => {
  it("키보드로 간 칸이 메뉴 뒤에 숨지 않게 메뉴 높이만큼 굴림 여백을 둔다", () => {
    const css = fs.readFileSync(path.join(SRC, "app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const phone = [...css.matchAll(/@media screen and \(max-width: 760px\) \{([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");
    expect((phone.match(/html \{ scroll-[^}]*\}/g) ?? []).join("\n")).toMatch(/html \{ scroll-padding-bottom: calc\([^;]*var\(--tab-h\) \+ env\(safe-area-inset-bottom\)\); \}/);
  });
});
