import { describe, expect, it } from "vitest";
import ts from "typescript";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { safePath } from "@/lib/form";

const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));

describe("화면 부품", () => {
  it("useEffect 는 무엇이 바뀔 때 도는지 늘 적는다: 빠지면 그릴 때마다 돌고, 그 안에서 화면 값을 바꾸면 끝없이 다시 그린다", () => {
    const bad: string[] = [];
    for (const f of files("src")) {
      const src = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true);
      const walk = (n: ts.Node) => {
        if (ts.isCallExpression(n) && /(^|\.)use(Layout)?Effect$/.test(n.expression.getText()) && n.arguments.length < 2)
          bad.push(`${f}:${src.getLineAndCharacterOfPosition(n.getStart()).line + 1}`);
        ts.forEachChild(n, walk);
      };
      walk(src);
    }
    expect(bad).toEqual([]);
  });
});

describe("돌아갈 주소(safePath)", () => {
  it("브라우저가 바깥 주소로 읽는 모양은 모두 막는다", () => {
    for (const s of ["https://evil.example", "//evil.example", "/\t/evil.example", "/\n/evil.example", "\t//evil.example", "/\\evil.example", "/.//evil.example", "/a/..//evil.example", "/login", "/x/../login?next=/", "", "projects"])
      expect(safePath(s, "/ok"), JSON.stringify(s)).toBe("/ok");
  });
  it("앱 안쪽 주소는 그대로", () => {
    for (const s of ["/", "/payments?gyear=2026%2B&q=가 나", "/projects/12/lines#q3", "/projects?back=//x"]) expect(safePath(s, "/ok")).toBe(s);
  });
});
