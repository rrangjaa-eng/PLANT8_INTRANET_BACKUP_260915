/**
 * 꼭 입력해야 하는 칸(required)의 이름에는 * 가 있다.
 * 근원: 필수 여부는 입력 칸에, * 는 이름에 따로 적어 한쪽만 적혀도 아무것도 알리지 않았다(법인카드 등록의 「대분류」).
 */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import { PartnerAccount } from "@/components/AccountFields";
import { CategoryPicker } from "@/components/CategoryPicker";
import { REOPEN_NOTE } from "@/lib/rules";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith(".tsx") ? [path.join(dir, d.name)] : []));

/** <label>이름<input required /></label>, <label htmlFor="a">이름</label><input id="a" required /> 두 꼴에서 이름에 * 가 없는 칸 */
function unmarked(file: string): string[] {
  const s = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const nameOf = (l: ts.JsxElement) => l.children.filter((c) => ts.isJsxText(c) || ts.isJsxExpression(c)).map((c) => c.getText().trim()).join("");
  const attr = (n: ts.JsxOpeningLikeElement, k: string) => n.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === k);
  const byId = new Map<string, ts.JsxElement>();
  const collect = (n: ts.Node) => {
    const id = ts.isJsxElement(n) && attr(n.openingElement, "htmlFor")?.initializer?.getText();
    if (id) byId.set(id, n as ts.JsxElement);
    ts.forEachChild(n, collect);
  };
  collect(s);
  const visit = (n: ts.Node) => {
    if ((ts.isJsxSelfClosingElement(n) || ts.isJsxOpeningElement(n)) && attr(n, "required")) {
      let up: ts.Node | undefined = byId.get(attr(n, "id")?.initializer?.getText() ?? "") ?? n.parent;
      while (up && !(ts.isJsxElement(up) && up.openingElement.tagName.getText() === "label")) up = up.parent;
      if (up) {
        const name = nameOf(up as ts.JsxElement);
        if (!/\*|star/.test(name)) out.push(`${path.relative("src", file).replace("app/(app)/", "")} ${name}`);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(s);
  return out;
}

/** * 를 붙이지 않는 칸: 로그인 아이디, 검색 칸, 묶음 제목(「사용 카드 *」)에 이미 표시한 선택지 */
const NO_MARK = ["app/login/page.tsx 아이디", "ledger/page.tsx 대조표에 추가할 프로젝트 검색", "cards/CardPick.tsx {k.label}"];

describe("필수 표시", () => {
  it("이름에 * 가 없는 필수 칸이 새로 생기지 않는다", () => {
    expect(files("src").flatMap(unmarked).sort()).toEqual([...NO_MARK].sort());
  });
  it("분류 칸은 필수일 때만 대분류에 * 를 붙인다", () => {
    const html = (optional: boolean) => renderToStaticMarkup(createElement(CategoryPicker, { cate1: [], cate2: [], optional }));
    expect(html(false)).toContain("<label>대분류 *<select");
    expect(html(true)).toContain("<label>대분류<select");
    expect(html(false)).toContain("<label>소분류<select");
  });
  it("「기타」를 고르면 나오는 대분류 이름에도 * 가 있다", () => {
    const html = renderToStaticMarkup(createElement(CategoryPicker, { cate1: [], cate2: [], value: { cate1: 43, cate2: null, cate1_name: "직접", cate2_name: null } }));
    expect(html).toContain("<label>대분류 이름 *<input");
  });
});

describe("안내 문구", () => {
  it("업체 등록의 은행 칸은 실제 은행을 예로 들지 않는다", () => {
    expect(renderToStaticMarkup(createElement(PartnerAccount, { bank: "", account: "", holder: "" }))).toContain('placeholder="은행명"');
  });
  it("팀장 승인이 해제된 사실만 알리고 다음 승인 순서는 적지 않는다", () => {
    expect(REOPEN_NOTE.trim()).toBe("팀장 승인 뒤 내용이 바뀌어 팀장 승인을 해제했습니다.");
  });
});
