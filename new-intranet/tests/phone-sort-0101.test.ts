import fs from "node:fs";
import path from "node:path";
import { createElement as h, Fragment } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { projectDateLines } from "@/lib/dates";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {} }) }));
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { FoldRow } from "@/components/FoldRow";

const SRC = path.join(__dirname, "../src");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".tsx") ? [path.join(d, e.name)] : []));
const ctx = (sort?: SortCtx["sort"]): SortCtx => ({ base: "/x", params: { q: "가" }, sort });
const head = (sort?: SortCtx["sort"]) => renderToStaticMarkup(h("table", null, h(SortHead, { ctx: ctx(sort), children: h("tr", null,
  h("th", null, "번호"),
  h(SortTh, { k: "client", ctx: ctx(sort), children: h(Fragment, null, "클라이언트", h("br"), h("span", { className: "sub" }, "담당자")) }),
  h(SortTh, { k: "team", ctx: ctx(sort), sub: { k: "writer", label: "등록자" }, children: "팀" })) })));

describe("휴대폰의 정렬은 고르는 칸 하나", () => {
  it("이름과 차례를 표 머리글에서 읽는다(작은 줄은 빼고, 둘째 정렬은 따로)", () => {
    expect([...head().matchAll(/<option value="([^"]*)"[^>]*>([^<]*)/g)].map((m) => `${m[1]}=${m[2]}`)).toEqual(["=기본 순서", "client=클라이언트", "team=팀", "writer=등록자"]);
  });
  it("지금 정렬이 골라져 있고, 그때만 차례를 뒤집는 단추가 나온다", () => {
    expect(head()).not.toContain("오름차순</button>");
    const on = head({ key: "writer", dir: "desc" });
    expect(on).toMatch(/<option value="writer" selected/);
    expect(on).toContain("▼ 내림차순</button>");
    expect(on).toMatch(/<th class="sortable sorted" aria-sort="descending"/);
  });
  it("카드로 바뀌는 목록은 모두 SortHead 를 쓴다: <thead> 로 두면 휴대폰에서 정렬할 수 없다", () => {
    const bad = walk(SRC).flatMap((f) => {
      const s = fs.readFileSync(f, "utf8");
      return [...s.matchAll(/<thead>([\s\S]*?)<\/thead>/g)].filter((m) => /<SortTh/.test(m[1]) && /m-cards/.test(s.slice(Math.max(0, m.index - 600), m.index))).map(() => path.basename(path.dirname(f)));
    });
    expect(bad).toEqual([]);
  });
});

describe("합계 줄", () => {
  it("접힌 채로 나오고, 펼침 상태를 알린다", () => {
    const s = renderToStaticMarkup(h("table", null, h("tbody", null, h(FoldRow, { label: "합계", more: " (내 팀)", span: 5, children: h("td", null, "1") }))));
    expect(s).toContain('class="total fold"');
    expect(s).toMatch(/aria-expanded="false" aria-label="합계 금액 모두 보기"/);
  });
});

describe("행사일", () => {
  it("시작일과 종료일이 같으면 날짜를 한 번만 적는다", () => {
    expect(projectDateLines("2027-02-20 ~ 2027-02-20")).toHaveLength(1);
    expect(projectDateLines("2027-02-20 ~ 2027-02-21")).toHaveLength(2);
    expect(projectDateLines("2027-02-20")).toHaveLength(1);
  });
});
