/** 엑셀 쓰기(lib/xlsx): 글자는 글자로, 금액은 숫자로, 화면과 같은 색·정렬 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { colName, XLSX_COLORS, xlsxFile, type XlsxCell, type XlsxCol } from "@/lib/xlsx";
import { readXlsx } from "./readXlsx";

const COLS: XlsxCol[] = [{ name: "번호", kind: "c" }, { name: "행사명", kind: "l" }, { name: "견적", kind: "money" }, { name: "실행", kind: "money" }, { name: "수익률", kind: "rate" }];
const make = async (rows: XlsxCell[][], value: XlsxCell = null) => readXlsx(Buffer.from(await xlsxFile({ name: "목록", cols: COLS, rows, rate: { at: 4, of: [2, 3], value } })));
/** 칸 모양 번호 → 표시 형식·맞춤 */
const looks = (styles: string) => [.../<cellXfs[^>]*>(.*?)<\/cellXfs>/s.exec(styles)![1].matchAll(/<xf numFmtId="(\d+)" fontId="(\d+)" fillId="(\d+)"[^>]*?(?:\/>|>(.*?)<\/xf>)/g)]
  .map((m) => ({ fmt: Number(m[1]), font: Number(m[2]), fill: Number(m[3]), align: /horizontal="(\w+)"/.exec(m[4] ?? "")?.[1] }));

describe("엑셀 파일", () => {
  it("글자는 적힌 그대로 글자로 남는다: 앞 0, 수식처럼 보이는 글, 특수문자, 줄바꿈", async () => {
    const odd = ["=1+1", "+82-10", "-5", "@SUM(A1)", "001-02-3456", "1-2-3", "<b>&\"'</b>", " 앞뒤 빈칸 ", "한 줄\n두 줄", "_x0041_ _x000D_", "😀 행사"];
    const x = await make(odd.map((s) => [s, s, 1, 1, 0]));
    expect(x.rows.slice(2).map((r) => r[1])).toEqual(odd);
    expect(x.rows.slice(2).map((r) => r[0])).toEqual(odd);
    expect(Object.keys(x.formula)).toEqual(["C2", "D2", "E2"]);
    const style = looks(x.files["xl/styles.xml"]);
    for (let i = 3; i < 3 + odd.length; i++) for (const c of ["A", "B"]) expect(style[x.style[c + i]].fmt).toBe(49); // 텍스트: 고쳐 적어도 수식이 되지 않는다
  });
  it("엑셀이 읽지 못하는 글자는 빼고, 한 칸의 끝(32,767자)을 넘지 않는다", async () => {
    const x = await make([["a\u0000b\u000bc\ud800d\uffff", "가".repeat(40_000), 1, 1, 0], ["\r\n", `${"가".repeat(32_766)}😀`, 1, 1, 0]]);
    expect(x.rows[2][0]).toBe("abcd");
    expect(x.rows[2][1]).toHaveLength(32_767);
    expect(x.rows[3][0]).toBe("\n");
    expect(x.rows[3][1]).toHaveLength(32_766); // 반으로 잘린 글자는 남기지 않는다
    expect(x.sheet).not.toMatch(/[\ud800-\udfff](?![\udc00-\udfff])(?<![\ud800-\udbff][\udc00-\udfff])/);
    for (const m of x.sheet.matchAll(/ht="([\d.]+)"/g)) expect(Number(m[1])).toBeLessThanOrEqual(409);
  });
  it("금액은 숫자라 더할 수 있고, 합계는 다시 셈하는 식과 지금 값을 함께 적는다", async () => {
    const x = await make([["27001", "가", 1_000_000, 700_000, 0.3], ["27002", "나", -500, 0, "—"], ["27003", "다", "미정", null, "—"]], 0.3);
    expect(x.rows[0]).toEqual(COLS.map((c) => c.name));
    expect(x.rows[1]).toEqual(["합계", null, 999_500, 700_000, 0.3]);
    expect(x.formula).toEqual({ C2: "SUM(C3:C5)", D2: "SUM(D3:D5)", E2: 'IF(AND(C2>0,D2<>0),(C2-D2)/C2,"—")' });
    expect(x.rows[4]).toEqual(["27003", "다", "미정", null, "—"]);
    const style = looks(x.files["xl/styles.xml"]);
    expect(["A", "B", "C", "D", "E"].map((c) => style[x.style[c + 3]])).toMatchObject([{ fmt: 49, align: "center" }, { fmt: 49, align: "left" }, { fmt: 3, align: "right" }, { fmt: 3, align: "right" }, { fmt: 10, align: "right" }]);
    // 머리·합계·내용은 칸마다 같은 쪽으로 맞추고, 바탕만 다르다
    for (const c of ["A", "B", "C", "D", "E"]) expect(new Set([1, 2, 3].map((n) => style[x.style[c + n]].align)).size).toBe(1);
    expect([1, 2, 3].map((n) => style[x.style["B" + n]].fill)).toEqual([2, 3, 0]);
    expect((await make([["1", "가", 0, 0, "—"]], "—")).rows[1]).toEqual(["합계", null, 0, 0, "—"]);
  });
  it("숫자로 적는 번호(P.NO)는 쉼표 없이 가운데", async () => {
    const x = await make([[1_000_123, "가", 1, 1, 0]]);
    expect(looks(x.files["xl/styles.xml"])[x.style.A3]).toMatchObject({ fmt: 1, align: "center" });
  });
  it("머리와 합계 두 줄을 고정하고, 칸 폭은 내용에 맞추되 끝이 있다", async () => {
    const x = await make([["27001", "가".repeat(100), 123_456_789_012, 1, 0]]);
    expect(x.sheet).toContain('<pane ySplit="2" topLeftCell="A3" activePane="bottomLeft" state="frozen"/>');
    const width = [...x.sheet.matchAll(/<col [^>]*width="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(width[2]).toBeGreaterThan("123,456,789,012".length);
    expect(width[1]).toBeLessThan(70);
    const ht = [...x.sheet.matchAll(/<row [^>]* ht="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(ht[2]).toBeGreaterThan(50); // 넘치는 글은 줄을 바꾸고 그만큼 높다
  });
  it("영문 대문자가 많은 글도 가려지지 않게 칸이 넓고, 여러 조각으로 나눠 만든 큰 목록도 줄이 빠지지 않는다", async () => {
    const wide = async (s: string) => Number(/<col min="2"[^>]*width="([\d.]+)"/.exec((await make([["1", s, 1, 1, 0]])).sheet)![1]);
    expect(await wide("HYUNDAI MOTOR GROUP")).toBeGreaterThan(await wide("hyundai motor group"));
    const x = await make(Array.from({ length: 1201 }, (_, i) => [String(i), "가", i, 1, 0]));
    expect(x.rows.slice(2).map((r) => r[2])).toEqual(Array.from({ length: 1201 }, (_, i) => i));
    expect(x.formula.C2).toBe("SUM(C3:C1203)");
    expect([...x.sheet.matchAll(/<row r="(\d+)"/g)].map((m) => Number(m[1]))).toEqual(Array.from({ length: 1203 }, (_, i) => i + 1));
  });
  it("만들다 멈추면 깨진 파일을 주지 않고 실패로 알린다", async () => {
    const bad = { get 1(): string { throw new Error("읽지 못함"); } } as unknown as XlsxCell[];
    await expect(xlsxFile({ name: "목록", cols: COLS, rows: [bad] })).rejects.toThrow("읽지 못함");
  });
  it("색은 화면(globals.css)과 같다", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    for (const [name, hex] of Object.entries(XLSX_COLORS)) {
      const v = new RegExp(`--${name}:\\s*#([0-9a-f]{3,6})\\b`, "i").exec(css)?.[1].toLowerCase();
      expect(v?.length === 3 ? [...v].map((c) => c + c).join("") : v, name).toBe(hex);
    }
  });
  it("칸 이름은 Z 다음이 AA", () => expect([0, 25, 26, 701, 702].map(colName)).toEqual(["A", "Z", "AA", "ZZ", "AAA"]));
});
