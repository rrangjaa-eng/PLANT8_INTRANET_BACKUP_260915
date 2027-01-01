/** 견적 입력 표(견적서·실행가)에 엑셀 여러 칸을 붙이기(lib/pasteCells)와 저장 전 합계. 기대값은 손으로 센다 */
import { describe, expect, it, vi } from "vitest";
import { BLANK } from "@/lib/lineMerge";
import { cate1Unread, ENTRY_COLS, fillRow, onlyCate1, QUOTE_ENTRY, readCells, type EntryCol } from "@/lib/pasteCells";

const c1 = [{ cate_num: 3, cate_title: "무대" }, { cate_num: 5, cate_title: "인건비" }, { cate_num: 43, cate_title: "기타" }];
const c2 = [
  { NUM: 11, CATE_NUM: "3", SUBCATE_TIT: "트러스" }, { NUM: 12, CATE_NUM: "3", SUBCATE_TIT: "운반" },
  { NUM: 13, CATE_NUM: "5", SUBCATE_TIT: "MC" }, { NUM: 14, CATE_NUM: "5", SUBCATE_TIT: "운반" },
];
const full = (cells: string[], from: EntryCol = "대분류", was = BLANK) => fillRow(was, cells, ENTRY_COLS, from, c1, c2);

describe("붙인 글을 칸으로 나누기", () => {
  it("칸 하나짜리 글은 손대지 않는다(끝의 줄바꿈 하나는 엑셀이 붙인 것)", () => {
    expect(readCells("1,000,000")).toBeNull();
    expect(readCells("1,000,000\r\n")).toBeNull();
    expect(readCells("")).toBeNull();
  });
  it("탭은 오른쪽 칸, 줄바꿈은 아래 줄", () => {
    expect(readCells("무대\t트러스\r\n인건비\tMC\r\n")).toEqual([["무대", "트러스"], ["인건비", "MC"]]);
    expect(readCells("100\n200\n\n300")).toEqual([["100"], ["200"], [""], ["300"]]);
  });
  it("칸 안의 줄바꿈·탭은 한 칸으로 두고, 글자로 쓴 따옴표는 그대로 둔다", () => {
    expect(readCells('"첫 줄\n둘째 ""줄"""\t5')).toEqual([['첫 줄 둘째 "줄"', "5"]]);
    expect(readCells('"특가" 조명\t5')).toEqual([['"특가" 조명', "5"]]);
  });
});

describe("한 줄 채우기", () => {
  it("실행가 화면: 화면에 보이는 칸의 차례 그대로 채운다", () => {
    const { v, off } = full(["무대", "트러스", "₩1,000", "2", "3", "6,000", "4,500원", "1,500", "가상업체", "메모"]);
    expect(v).toMatchObject({ c1: 3, t2: "트러스", price: "1,000", qty: "2", days: "3", exe: "4,500", company: "가상업체", remark: "메모" });
    expect(off).toBe(false);
  });
  it("견적서 화면에는 실행가·매출이익·업체명 칸이 없다", () => {
    expect(QUOTE_ENTRY).toEqual(["대분류", "소분류", "단가", "수량", "일", "견적가", "비고"]);
    expect(fillRow(BLANK, ["MC", "500", "1", "1", "500", "메모"], QUOTE_ENTRY, "소분류", c1, c2).v).toMatchObject({ c1: 5, t2: "MC", price: "500", remark: "메모", company: "" });
  });
  it("누른 칸부터 채우고 나머지 칸은 그대로 둔다", () => {
    const was = { ...BLANK, c1: 3, t2: "트러스", price: "100", company: "가상업체" };
    expect(full(["-50"], "실행가", was).v).toEqual({ ...was, exe: "-50" });
  });
  it("견적가가 셈과 다르면 알린다(넣지는 않는다)", () => {
    expect(full(["1,000", "2", "1", "9,999"], "단가").off).toBe(true);
    expect(full(["1,000", "2", "1", "2,000"], "단가").off).toBe(false);
  });
  it("목록에 없는 대분류는 짐작하지도 비우지도 않는다: 붙인 글을 들고 있다", () => {
    const { v } = full(["무대장치", "트러스"]);
    expect([v.c1, v.n1, v.t2]).toEqual([0, "무대장치", "트러스"]);
    expect(cate1Unread(v)).toBe(true);
    expect(cate1Unread(full(["무대"]).v)).toBe(false);
  });
  it("대분류 없이 소분류만 있으면, 그 소분류가 한 대분류에만 있을 때만 대분류를 채운다", () => {
    expect([onlyCate1("MC", c2), onlyCate1("운반", c2), onlyCate1("없는 이름", c2), onlyCate1("", c2)]).toEqual([5, 0, 0, 0]);
    expect(full(["운반"], "소분류").v).toMatchObject({ c1: 0, t2: "운반" });
  });
  it("숫자로 읽을 수 없는 금액은 고치지 않고 그대로 두어 금액 칸이 알린다", () => {
    expect(full(["1식"], "수량").v.qty).toContain("식");
  });
});

vi.mock("@/components/gridKeys", () => ({
  cellOf: (e: { closest: () => unknown }) => e.closest(),
  rowsOf: (td: { parentElement: { all: unknown[] } }) => td.parentElement.all,
}));
describe("표에 채우기(gridPaste)", async () => {
  const { gridPaste, gridRow } = await import("@/components/entryGrid");
  const table = (n: number, shut: number[] = []) => {
    const vals = Array.from({ length: n }, () => BLANK), all: object[] = [];
    for (let i = 0; i < n; i++) {
      const tr = { all, closest: () => null, querySelector: () => ({}) };
      all.push(tr);
      if (!shut.includes(i)) gridRow(tr as never, { v: vals[i], set: (f) => { vals[i] = f(vals[i]); } });
    }
    const paste = (at: number, text: string, room = 30) => {
      const added: (typeof BLANK)[] = [];
      let stopped = false;
      const td = { dataset: { l: "실행가" }, parentElement: all[at] };
      const said = gridPaste({ target: { closest: () => td }, defaultPrevented: false, preventDefault: () => { stopped = true; }, clipboardData: { getData: () => text } } as never, c1, c2, BLANK, (r) => { added.push(...r.slice(0, room)); return Math.min(r.length, room); });
      return { said, added: added.map((v) => v.exe), now: vals.map((v) => v.exe), stopped };
    };
    return paste;
  };
  it("아래로 채우고 모자라는 줄은 더한다", () => {
    expect(table(2)(1, "10\n20\n30")).toEqual({ said: "", added: ["20", "30"], now: ["", "10"], stopped: true });
  });
  it("한 칸짜리 글은 브라우저에 맡긴다", () => {
    expect(table(1)(0, "10")).toMatchObject({ said: null, stopped: false, now: [""] });
  });
  it("수정할 수 없는 줄은 건너뛴 만큼 밀지 않고 알린다. 한도를 넘은 것도 알린다", () => {
    expect(table(3, [1])(0, "10\n20\n30")).toMatchObject({ now: ["10", "", "30"], said: "수정할 수 없는 항목 1건에는 입력하지 않았습니다." });
    expect(table(1)(0, "1\n2\n3\n4", 1)).toMatchObject({ added: ["2"], said: expect.stringContaining("2건은 추가하지 않았습니다") });
  });
});
