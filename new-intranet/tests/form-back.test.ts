/** 목록의 줄 단추를 눌러도 위에 열린 등록·수정 양식이 닫히지 않는다 (form.rowBack) */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { backOf, FormError, rowBack, str } from "@/lib/form";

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
  it("긴 한글 검색 조건도 자르지 않고, 폼의 back 은 backOf 로만 읽는다", () => {
    const fd = new FormData();
    const url = `/cards?q=${encodeURIComponent("가".repeat(60))}&text=${encodeURIComponent("나".repeat(60))}&page=3`;
    expect(url.length).toBeGreaterThan(1000);
    fd.set("back", url);
    expect(backOf(fd, "/cards")).toBe(url);
    fd.set("back", "/cards?q=" + "a".repeat(9000));
    expect(backOf(fd, "/cards")).toBe("/cards");
    const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []));
    expect(files(APP).filter((f) => /str\(fd, "back"/.test(fs.readFileSync(f, "utf8")))).toEqual([]);
  });
  it("폼 값은 길다고 앞부분만 잘라 쓰지 않는다", () => {
    const fd = new FormData();
    fd.set("no", " 12345 ");
    expect(str(fd, "no", 5)).toBe("12345");
    fd.set("no", "123456");
    expect(() => str(fd, "no", 5)).toThrow(FormError);
  });
  /** 되돌릴 수 없는 삭제는 화면이 본 모습(지문)을 함께 보낸다. 새 삭제 동작을 만들면 여기서 걸린다 */
  it("삭제 동작은 모두 화면이 본 지문을 읽는다", () => {
    const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : e.name === "actions.ts" || e.name.endsWith("Actions.ts") ? [path.join(d, e.name)] : []));
    const found = files(APP).flatMap((f) => fs.readFileSync(f, "utf8").split(/\nexport /).filter((b) => /^async function remove\w+/.test(b)).map((b) => ({ name: b.match(/function (\w+)/)![1], seen: /"_ver"|"_seen"|"was"/.test(b) })));
    expect(found.length).toBeGreaterThanOrEqual(12);
    // 두 가지는 다른 작업(PR 93, 프로젝트·견적 갈래)이 지문을 더하고 있다. 합쳐지면 이 예외를 지운다
    expect(found.filter((x) => !x.seen).map((x) => x.name)).toEqual(["removePayment", "removeProject"]);
  });
});
