/** 3차 검토의 화면 지적(2026-12-28)이 다시 생기지 않게: 비밀번호 보관, 팝업 로그인, 불러오는 중, 인쇄, 겹친 표시 자리, 붙은 머리글 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InvoiceRows } from "@/components/InvoiceRows";
import { PayDateReason } from "@/components/PayDateReason";
import { describe, expect, it } from "vitest";
import { AnyNote } from "@/components/AnyNote";
import { LinkWait } from "@/components/LinkWait";
import { PasswordInput } from "@/components/PasswordInput";
import { POP_PAGE } from "@/components/Pop";

const SRC = path.resolve(__dirname, "../src");
const read = (f: string) => fs.readFileSync(path.join(SRC, f), "utf8");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx$/.test(e.name) ? [path.join(d, e.name)] : []));
const css = read("app/globals.css").replace(/\/\*[\s\S]*?\*\//g, "");

describe("입력 보관", () => {
  it("비밀번호 칸은 「보기」와 상관없이 입력 보관에서 빠지는 묶음 안에 있다", () => {
    expect(renderToStaticMarkup(createElement(PasswordInput, { id: "pass", name: "pass" }))).toMatch(/^<span[^>]* data-keep-own=""[^>]*><input[^>]*name="pass"/);
    expect(read("components/FormKeeper.tsx")).toContain('el.closest("[data-keep-own]")');
  });
  it("팝업에서 로그인이 풀리면 그 창에서 로그인한다(적던 내용은 그 창에만 있다). 다른 화면은 원래 창으로 넘긴다", () => {
    for (const p of ["/login", "/payments/request", "/projects/12/preview"]) expect(POP_PAGE.test(p), p).toBe(true);
    for (const p of ["/projects", "/login/x", "/projects/12/lines"]) expect(POP_PAGE.test(p), p).toBe(false);
  });
  it("맨 바깥 오류 화면도 「다시 시도」 뒤 채우기 표시를 남긴다", () => {
    for (const f of ["app/error.tsx", "app/global-error.tsx"]) expect(read(f), f).toContain("<OopsBody error={error} />");
    expect(read("components/OopsBody.tsx")).toMatch(/useEffect\(\(\) => \{[^}]*markRetry\(\);/);
  });
});

describe("탭과 안내", () => {
  it("보기 탭(.seg-tabs)의 링크에는 모두 불러오는 중 표시가 있다", () => {
    const files = walk(SRC).filter((f) => fs.readFileSync(f, "utf8").includes("<SegTabs>"));
    expect(files.length).toBeGreaterThanOrEqual(3);
    // 틀을 손으로 적으면 이 검사에서 빠지고 미끄러지는 조각도 없다
    expect(walk(SRC).filter((f) => /className="seg-tabs/.test(fs.readFileSync(f, "utf8"))).map((f) => path.basename(f))).toEqual(["SegTabs.tsx"]);
    for (const f of files) {
      const links = fs.readFileSync(f, "utf8").match(/<Link [^\n]*aria-current=[^\n]*<\/Link>/g) ?? [];
      expect(links.length, f).toBeGreaterThan(0);
      for (const l of links) expect(l, f).toContain("<LinkWait /></Link>");
    }
  });
  it("불러오는 중을 읽어 주는 자리는 기다리지 않을 때도 있다", () => {
    expect(renderToStaticMarkup(createElement(LinkWait))).toBe('<span class="sr" role="status"></span>');
  });
  it("인쇄에는 보기 탭·찾는 말 지우기·겹친 표시가 나오지 않는다", () => {
    const hidden = /([^{}]*\.scroll-cue[^{}]*)\{ display: none !important; \}/.exec(css)?.[1] ?? "";
    for (const c of [".seg-tabs", ".clash-note"]) expect(hidden).toContain(c);
    expect(renderToStaticMarkup(createElement(AnyNote, { base: "/cards", params: { any: "가" } }))).toMatch(/<a[^>]*class="noprint"/);
  });
  it("법인카드 「내 등록」은 지금 보는 연도를 그대로 넘긴다(프로젝트에서 열면 전체 연도)", () => {
    expect(read("app/(app)/cards/page.tsx")).toContain("year={{ year: f.year !== String(thisYear) ? f.year : undefined }}");
  });
});

describe("겹친 표시·붙은 머리글 자리", () => {
  it("날짜 글자를 숨기는 규칙은 바로 옆 칸(+)에 기대지 않는다(겹친 표시가 사이에 끼어든다)", () => {
    expect(css).toMatch(/\.date-in > input\[type=date\]:focus ~ \.date-show \{ display: none; \}/);
    expect(css).not.toMatch(/\+ \.date-show/);
  });
  it("두 열 양식에서 겹친 표시는 입력 열에 선다", () => {
    expect(css).toMatch(/\.form > \.clash-note \{ grid-column: 2; \}/);
  });
  it("붙은 머리글 높이만큼 입력 칸 위에 여백을 둔다", () => {
    expect(css).toMatch(/scroll-margin-top: calc\(var\(--head-h/);
    expect(read("components/ScrollCue.tsx")).toContain('setProperty("--head-h"');
  });
});

describe("읽을 수 없는 옛 날짜는 화면이 원문을 함께 보낸다(점검 21)", () => {
  it("계산서 발행일은 줄마다, 지급희망일은 한 칸", () => {
    const inv = renderToStaticMarkup(createElement(InvoiceRows, { rows: [{ money: "1,000", date: "", raw: "5월 말" }, { money: "", date: "", raw: "6월 중" }, { money: "2,000", date: "2026-07-01", raw: "" }] }));
    expect([...inv.matchAll(/name="invoice_raw" value="([^"]*)"/g)].map((m) => m[1])).toEqual(["5월 말", "6월 중", "", ""]); // 마지막은 새로 적을 빈 줄
    expect(inv).toContain("저장된 발행일: 「6월 중」");
    const pay = renderToStaticMarkup(createElement(PayDateReason, { date: "", reason: "업체 요청", options: ["업체 요청"], lenient: false, raw: "11월 말" }));
    expect(pay).toContain('name="pay_date_raw" value="11월 말"');
  });
});
