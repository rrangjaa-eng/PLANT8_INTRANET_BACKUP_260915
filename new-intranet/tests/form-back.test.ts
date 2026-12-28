/** 목록의 줄 단추를 눌러도 위에 열린 등록·수정 양식이 닫히지 않는다 (form.rowBack) */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { rowBack } from "@/lib/form";

const APP = path.resolve(__dirname, "../src/app");
const pages = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? pages(path.join(d, e.name)) : e.name === "page.tsx" ? [path.join(d, e.name)] : []));

describe("줄 단추가 돌아올 주소", () => {
  it("열린 양식을 남기고, 고치던 것을 지웠을 때만 닫는다", () => {
    const keep = { q: "시오", page: 2 };
    const editing = rowBack("/partners", keep, 7, true);
    expect(editing(7)).toBe("/partners?q=%EC%8B%9C%EC%98%A4&page=2&edit=7");
    expect(editing(8, true)).toContain("edit=7");
    expect(editing(7, true)).not.toContain("edit");
    expect(rowBack("/partners", keep, undefined, true)(8, true)).toContain("new=1");
    expect(rowBack("/partners", {}, undefined, false)(8)).toBe("/partners");
  });
  it("양식이 함께 열리는 목록은 모두 이것을 쓴다", () => {
    const withForm = pages(APP).filter((f) => /const showForm = /.test(fs.readFileSync(f, "utf8")));
    expect(withForm.length).toBeGreaterThanOrEqual(4);
    for (const f of withForm) {
      const src = fs.readFileSync(f, "utf8");
      expect(src, f).toMatch(/rowBack\(/);
      // 목록 주소로 그냥 돌아가는 것은 양식 자신(저장 뒤 닫힘) 하나뿐
      expect(src.match(/name="back" value=\{back\}/g), f).toHaveLength(1);
    }
  });
});
