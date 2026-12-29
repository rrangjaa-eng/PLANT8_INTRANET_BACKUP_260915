/** 펼침 목록(DropList) 한 곳: 일치하는 항목 추리기 규칙과, 브라우저 기본 목록이 다시 섞이지 않게 막는 검사 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { dropMark, dropMatches } from "@/lib/dropMatch";
import { showTime } from "@/lib/dates";

const SRC = path.resolve(__dirname, "../src");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []);
const read = (p: string) => fs.readFileSync(path.join(SRC, p), "utf8");

describe("일치하는 항목 추리기", () => {
  const names = ["한빛은행", "신한 은행", "KB국민은행", "은행연합회"];
  it("입력이 없으면 모두, 있으면 그 글자가 든 것만. 그 글자로 시작하는 것이 위로 온다", () => {
    expect(dropMatches(names, "  ")).toEqual([0, 1, 2, 3]);
    expect(dropMatches(names, "은행")).toEqual([3, 0, 1, 2]);
    expect(dropMatches(names, "없음")).toEqual([]);
  });
  it("띄어쓰기와 대소문자를 가리지 않고, 굵게 표시할 자리는 원래 글자에서 찾는다", () => {
    expect(dropMatches(names, "신한은행")).toEqual([1]);
    expect(dropMatches(names, "kb 국민")).toEqual([2]);
    expect("신한 은행".slice(...dropMark("신한 은행", "한은")!)).toBe("한 은");
    expect(dropMark("신한 은행", "")).toBeNull();
    expect(dropMark("신한 은행", "우리")).toBeNull();
  });
});

describe("펼침 목록은 한 곳에서만 그린다", () => {
  it("추천 칸은 data-list 로 가리킨다(list 를 쓰면 브라우저 목록이 겹쳐 뜬다)", () => {
    const bad = walk(SRC).filter((f) => [...fs.readFileSync(f, "utf8").matchAll(/<input\b[^>]*?\slist=/g)].length).map((f) => path.relative(SRC, f));
    expect(bad).toEqual([]);
    expect(read("app/layout.tsx")).toContain("<DropList />");
  });
  it("목록에서 선택한 값도 사람이 입력한 것으로 본다: 「저장 전」 표시와 입력 보관이 isTrusted 를 직접 보지 않는다", () => {
    for (const f of ["components/InputGuard.tsx", "components/FormKeeper.tsx"]) {
      expect(read(f)).not.toContain("isTrusted");
      expect(read(f)).toContain("byHand(e)");
    }
    expect(read("components/InputGuard.tsx")).toContain("if (dropTakes(e)) return;");
  });
});

describe("페이먼트 등록일의 시각", () => {
  it("시각이 있으면 시:분만, 날짜만 저장된 옛 자료는 비운다", () => {
    expect(showTime("2026-12-29 09:05:07")).toBe("09:05");
    expect(showTime("2025-06-01 오후 10:03:47")).toBe("22:03");
    expect(showTime("2026-12-29")).toBe("");
    expect(showTime(null)).toBe("");
    expect(read("components/PayCells.tsx")).toMatch(/data-l="등록일">\{showDate\(p\.app_date\)\}\{showTime/);
  });
});
