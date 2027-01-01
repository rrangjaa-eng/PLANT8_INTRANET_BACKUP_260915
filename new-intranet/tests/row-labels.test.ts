/**
 * 여러 줄 표의 칸 이름은 줄마다 달라야 한다.
 * 화면 읽기 프로그램은 칸 이름(aria-label)을 읽는다. 「단가」가 줄마다 같으면 몇 번째 줄인지 알 수 없다.
 *   1) 여러 줄 표 부품을 실제로 그려 칸 이름이 겹치지 않는지 본다(부품이 다른 부품에 칸을 맡겨도 잡힌다).
 *   2) 화면 코드에서 .map( 으로 줄을 그리는 곳 안에 글자 그대로의 칸 이름(aria-label="…")이 없는지 본다.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { QuoteRows } from "@/components/QuoteRows";
import { TaxRulesEditor } from "@/components/TaxRulesEditor";
import { rowLabel, rowName } from "@/lib/form";

const labels = (html: string) => [...html.matchAll(/aria-label="([^"]*)"/g)].map((m) => m[1]);
const dups = (xs: string[]) => [...new Set(xs.filter((x, i) => xs.indexOf(x) !== i))];

describe("여러 줄 표의 칸 이름", () => {
  it("줄 이름·칸 이름 꼴은 한 곳: 「3번째 항목 단가」", () => {
    expect(rowLabel(rowName(2), "단가")).toBe("3번째 항목 단가");
    expect(rowLabel(rowName(0, "새 "), "실행가")).toBe("새 1번째 항목 실행가");
  });

  it("견적 줄 추가(5줄): 칸 이름이 줄마다 다르다", () => {
    const html = renderToStaticMarkup(createElement(QuoteRows, { cate1: [{ cate_num: 1, cate_title: "무대" }], cate2: [], onces: ["a", "b", "c", "d", "e"] }));
    const xs = labels(html);
    expect(xs).toContain("1번째 항목 대분류");
    expect(xs).toContain("5번째 항목 단가");
    expect(xs).toContain("3번째 항목 비고");
    expect(dups(xs)).toEqual([]);
  });

  it("세금 계산식 표: 칸 이름이 줄마다 다르다", () => {
    const rules = [
      { id: "a", name: "부가세", mode: "tax", formula: "반올림(공급가 * 10%)" },
      { id: "b", name: "사업소득", mode: "pay", formula: "공급가 * 0.967" },
    ];
    const html = renderToStaticMarkup(createElement(TaxRulesEditor, { rules } as never));
    const xs = labels(html);
    expect(xs).toContain("2번째 항목 계산식");
    expect(dups(xs)).toEqual([]);
  });

  it("화면 코드의 줄 그리기(.map) 안에 글자 그대로의 칸 이름이 없다", () => {
    const ROOT = path.resolve(__dirname, "../src");
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith(".tsx") ? [path.join(d, e.name)] : []));
    // 마지막 줄에 한 번만 뜨는 안내의 닫기 단추는 겹치지 않는다
    const ALLOW = new Set(["안내 닫기"]);
    const found: string[] = [];
    for (const f of walk(ROOT)) {
      const s = fs.readFileSync(f, "utf8");
      for (const m of s.matchAll(/\.map\(/g)) {
        let i = m.index! + m[0].length;
        let depth = 1;
        while (depth && i < s.length) {
          if (s[i] === "(") depth++;
          else if (s[i] === ")") depth--;
          i++;
        }
        for (const a of s.slice(m.index!, i).matchAll(/aria-label="([^"]+)"/g)) if (!ALLOW.has(a[1])) found.push(`${path.relative(ROOT, f)}: ${a[1]}`);
      }
    }
    expect(found).toEqual([]);
  });
});
