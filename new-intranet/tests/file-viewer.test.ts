/** 증빙 바로 보기 창·내려받기 단추: 고른 파일의 자리와 화면 코드의 약속(tests 는 브라우저 없이 돈다) */
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { checkUrl, Download } from "@/components/Download";
import { fileAt, FileViewer, stepAt } from "@/components/FileViewer";

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, "..", f), "utf8");

describe("증빙 보기 창", () => {
  it("고른 파일이 그사이 제외됐으면 첫 파일을 대신 보이지 않는다", () => {
    const list = [{ id: 3 }, { id: 5 }];
    expect([fileAt(list), fileAt(list, 5), fileAt(list, 9), fileAt([]), fileAt([], 3)]).toEqual([0, 1, -1, -1, -1]);
  });
  it("이전·다음은 끝에서 돌고, 제외된 파일에서는 처음·끝으로 간다", () => {
    expect([stepAt(1, 1, 2), stepAt(0, -1, 2), stepAt(-1, 1, 2), stepAt(-1, -1, 2)]).toEqual([0, 1, 0, 1]);
  });
  it("서버에서는 그리지 않고, 인쇄에서 뺀다", () => {
    expect(renderToStaticMarkup(createElement(FileViewer, { files: [], onClose: () => {} }))).toBe("");
    expect(read("src/components/FileViewer.tsx")).toContain('className="fv noprint"');
  });
});

describe("내려받기", () => {
  it("받을 수 있는지 먼저 묻는 주소", () => {
    expect([checkUrl("/files/1?dl=1"), checkUrl("/projects/2/files")]).toEqual(["/files/1?dl=1&check=1", "/projects/2/files?check=1"]);
  });
  it("download 를 단 링크다(입력 화면 보호가 화면을 떠나는 것으로 보지 않는다)", () => {
    expect(renderToStaticMarkup(createElement(Download, { href: "/files/1?dl=1", className: "btn", children: "내려받기" }))).toMatch(/^<a href="\/files\/1\?dl=1" download="[^"]*" class="btn">내려받기<\/a>$/);
  });
  it("증빙 내려받기는 모두 이 단추로 한다", () => {
    for (const f of ["src/components/FileViewer.tsx", "src/components/PayFiles.tsx", "src/app/(app)/projects/[id]/lines/page.tsx"])
      expect(read(f), f).not.toMatch(/<a [^>]*href=\{`(\/files\/[^`]*dl=1|\/projects\/[^`]*\/files)`\}/);
  });
});
