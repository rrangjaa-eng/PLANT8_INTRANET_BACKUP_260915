/** 비슷한 업체명·사업자등록번호 규칙 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { nameKey, readBizNo, showBizNo, SIMILAR_OK, similarLeft, similarMark, similarName, similarOk, similarView } from "../src/lib/partnerRules";

describe("비슷한 업체명", () => {
  it("법인 표시·띄어쓰기·전각·대소문자는 다른 업체로 보지 않는다", () => {
    for (const n of ["(주)가나 기획", "주식회사 가나기획", "㈜가나기획", "가나기획(주)", "（주）가나기획"]) expect(nameKey(n), n).toBe("가나기획");
    expect(similarName("LG CNS", "lgcns(주)")).toBe(true);
  });
  it("품는 이름과 한 글자 다른 이름을 찾는다", () => {
    expect(similarName("가나기획", "가나 기획실")).toBe(true);
    expect(similarName("삼성전저", "삼성전자")).toBe(true);
    expect(similarName("삼성전", "삼성전자")).toBe(true);
  });
  it("관계없는 이름은 찾지 않는다", () => {
    expect(similarName("가나기획", "다라기획")).toBe(false);
    expect(similarName("가온", "가람")).toBe(false);
    expect(similarName("기획", "서울무대조명기획")).toBe(false);
    expect(similarName("", "가나기획")).toBe(false);
    expect(similarName("(주)", "(주)가나")).toBe(false);
  });
});

describe("사업자등록번호", () => {
  it("줄표·띄어쓰기·전각을 받아 숫자 10자리로 읽는다", () => {
    for (const v of ["124-81-00998", "1248100998", " 124 81 00998 ", "１２４－８１－００９９８"]) expect(readBizNo(v), v).toBe("1248100998");
    expect(readBizNo("")).toBe("");
    expect(showBizNo("1248100998")).toBe("124-81-00998");
  });
  it("자리 수나 검증 숫자가 틀리면 받지 않는다", () => {
    for (const v of ["124-81-00997", "124810099", "12481009981", "가나다", "0000000000"]) expect(readBizNo(v), v).toBeNull();
  });
});

describe("비슷한 곳 확인 표시", () => {
  it("비슷한 곳이 아주 많아도 뒤쪽 번호가 잘리지 않는다", () => {
    const hits = Array.from({ length: 2000 }, (_, i) => ({ num: 100000 + i, name: `업체${i}` }));
    const fd = new FormData();
    fd.set(SIMILAR_OK, similarMark(hits));
    expect(similarLeft(hits, similarOk(fd))).toEqual([]);
  });
});

describe("나눠 둔 계좌(app_partner_account)", () => {
  it("업체 화면의 SQL 은 낡은 값을 보지 않게 신선한지 함께 본다", () => {
    const src = readFileSync("src/lib/repo/masters.ts", "utf8");
    const uses = src.split("\n").filter((l) => /FROM app_partner_account X/.test(l));
    expect(uses.length).toBeGreaterThan(0);
    for (const l of uses) expect(l).toContain("${FRESH}");
  });
});

describe("비슷한 곳 보이기(D-05)", () => {
  const hits = Array.from({ length: 13 }, (_, i) => ({ num: i + 1, name: i === 12 ? "(주) 가나기획" : `가나기획${i}` }));
  it("열 곳까지 먼저 보이고 나머지를 따로 준다. 이름이 사실상 같은 곳이 맨 앞이다", () => {
    const v = similarView(hits, "가나기획", "업체");
    expect(v.shown.map((h) => h.num)).toEqual([13, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(v.rest.map((h) => h.num)).toEqual([10, 11, 12]);
    expect(similarView(hits.slice(0, 10), "가나기획", "업체").rest).toEqual([]);
  });
  it("이름마다 그 등록을 여는 주소가 있다", () => {
    expect(similarView([{ num: 7, name: "가" }], "가", "업체").shown[0].href).toBe("/partners?edit=7");
    expect(similarView([{ num: 7, name: "가" }], "가", "클라이언트").shown[0].href).toBe("/clients?edit=7");
  });
});
