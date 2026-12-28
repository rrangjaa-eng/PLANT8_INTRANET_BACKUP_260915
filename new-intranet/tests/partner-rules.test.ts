/** 비슷한 업체명·사업자등록번호 규칙 */
import { describe, expect, it } from "vitest";
import { nameKey, readBizNo, showBizNo, similarName } from "../src/lib/partnerRules";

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
