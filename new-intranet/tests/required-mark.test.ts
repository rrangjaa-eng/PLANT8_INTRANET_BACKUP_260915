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
import { FieldName } from "@/components/FieldName";
import { REOPEN_NOTE } from "@/lib/rules";

vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));

const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith(".tsx") ? [path.join(dir, d.name)] : []));

/** <label>이름<input required /></label>, <label htmlFor="a">이름</label><input id="a" required /> 두 꼴에서 이름에 * 가 없는 칸 */
function unmarked(file: string): string[] {
  const s = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  // 필수 표시는 FieldName 의 req 하나다(글자로 적은 * 는 tests/form-look-1231 이 막는다)
  const isName = (n: ts.Node): n is ts.JsxElement => ts.isJsxElement(n) && n.openingElement.tagName.getText() === "FieldName";
  const starIn = (n: ts.Node): boolean => isName(n) && !!attr(n.openingElement, "req");
  const parts = (l: ts.JsxElement): readonly ts.Node[] => l.children.filter((c) => ts.isJsxText(c) || isName(c) || (ts.isJsxExpression(c) && c.expression));
  const nameOf = (l: ts.JsxElement) => parts(l).map((c) => (isName(c) ? c.children.map((x) => x.getText()).join("") : c.getText()).trim()).join("");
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
      const at = path.relative("src", file).replace("app/(app)/", "");
      if (!up) out.push(`${at} (표) ${attr(n, "name")?.initializer?.getText() ?? n.tagName.getText()}`);
      else if (!parts(up as ts.JsxElement).some(starIn)) out.push(`${at} ${nameOf(up as ts.JsxElement)}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(s);
  return out;
}

/** * 를 붙이지 않는 칸: 로그인 아이디, 검색 칸, 묶음 제목(「사용 카드 *」)에 이미 표시한 선택지 */
const NO_MARK = ["app/login/page.tsx 아이디", "ledger/page.tsx 다른 연도 프로젝트 추가", "cards/CardPick.tsx {k.label}", "components/SimilarNameInput.tsx 위와 다른{what}입니다"];
/** 이름표가 같은 파일의 <label> 이 아닌 필수 칸. 새로 생기면 표 머리글이나 쓰는 화면의 이름에 * 를 붙였는지 보고 더한다 */
const NO_LABEL = [
  // 표 머리글에 * (QuoteRows 의 수량·일은 비우면 1 이라 붙이지 않는다)
  ...["used_date", "used_money", "used_name", "used_name_text", "used_reason"].map((n) => `cards/CardItems.tsx (표) "${n}"`),
  ...["price", "qty", "days"].map((n) => `components/AmountFields.tsx (표) "${n}"`),
  "components/EntryCells.tsx (표) {`${pre}cate1`}",
  // 이름표는 아래 「분류 칸은 필수일 때만」 시험이 본다
  ...["cate1", "cate1_text"].map((n) => `components/CategoryPicker.tsx (표) "${n}"`),
  "components/TaxRulesEditor.tsx (표) input", 'settings/categories/page.tsx (표) "title"',
  // 이름표를 다른 파일이나 앞 칸의 이름표가 맡는다
  "components/PasswordInput.tsx (표) {name}", "components/ProjectPick.tsx (표) {name}", "components/PayeeFields.tsx (표) AccountFields", 'settings/page.tsx (표) "to"',
  // 확인 체크(「다른 계산서임」·「등록되지 않은 금액임」): 이름표는 SameBillBox 에 있고, SimilarNameInput 의 확인처럼 * 를 붙이지 않는다
  "components/InvoiceRows.tsx (표) input", "components/SameBills.tsx (표) {SAME_OK}",
  // 단추나 날짜 칸에 딸린 사유 선택, 저장된 실행가 항목을 고치는 칸, 여러 칸이 이름 하나를 함께 쓰는 PO 번호
  ...["PayDateReason.tsx (표) \"date_reason_pick\"", "PaymentButtons.tsx (표) \"reason_pick\"", "ProjectApprove.tsx (표) \"reason_pick\"", "ProjectPairs.tsx (표) \"po_number\"", "LineCells.tsx (표) \"company\""].map((x) => `components/${x}`),
];

const name = (children: string, req: boolean) => renderToStaticMarkup(createElement(FieldName, { req, children }));

describe("필수 표시", () => {
  it("이름에 * 가 없는 필수 칸이 새로 생기지 않는다", () => {
    expect(files("src").flatMap(unmarked).sort()).toEqual([...NO_MARK, ...NO_LABEL].sort());
  });
  it("required 를 달 수 없는 칸(상황에 따라 필수)과 표 머리글에도 * 가 있다", () => {
    const has = (f: string, t: string) => expect(fs.readFileSync(path.join("src", f), "utf8"), f).toContain(t);
    has("app/(app)/reserve/[id]/page.tsx", "<FieldName req>사용 프로젝트</FieldName>");
    has("app/(app)/partners/page.tsx", '<FieldName req={!(edit && !edit.biz_no)}>사업자등록번호</FieldName>');
    has("components/TaxMoney.tsx", "<FieldName req>공급가</FieldName>");
    has("components/TaxRulesEditor.tsx", "<FieldName req>구분 이름</FieldName></th>");
    has("app/(app)/settings/categories/page.tsx", '<FieldName req={!fixed}>소분류 이름</FieldName></th>');
    has("components/QuoteRows.tsx", '<th className="l"><FieldName req>대분류</FieldName></th><th className="l">소분류</th><th className="n"><FieldName req>단가</FieldName></th>');
    // 휴대폰에서는 표 머리글 대신 칸의 data-l 이 이름이다
    for (const n of ["사용일", "사용자", "업체", "금액"]) {
      has("app/(app)/cards/CardItems.tsx", `<FieldName req>${n}</FieldName></th>`);
      has("app/(app)/cards/CardItems.tsx", `data-l="${n} *"`);
    }
  });
  it("분류 칸은 필수일 때만 대분류에 * 를 붙인다", () => {
    const html = (optional: boolean) => renderToStaticMarkup(createElement(CategoryPicker, { cate1: [], cate2: [], optional }));
    expect(html(false)).toContain(`<label>${name("대분류", true)}<select`);
    expect(html(true)).toContain(`<label>${name("대분류", false)}<select`);
    expect(html(false)).toContain("<label>소분류<select");
  });
  it("「기타」를 고르면 나오는 대분류 이름에도 * 가 있다", () => {
    const html = renderToStaticMarkup(createElement(CategoryPicker, { cate1: [], cate2: [], value: { cate1: 43, cate2: null, cate1_name: "직접", cate2_name: null } }));
    expect(html).toContain(`<label>${name("대분류 이름", true)}<input`);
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
