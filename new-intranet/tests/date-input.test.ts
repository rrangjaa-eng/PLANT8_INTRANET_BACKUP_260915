/**
 * 날짜 칸(DateInput)이 저장된 모양(2026.11.10)을 받아도 날짜를 보이는지.
 * 브라우저 날짜 칸은 2026-11-10 만 받고, 점 모양을 넣으면 아무 표시 없이 빈칸이 된다.
 * 화면마다 바꿔 넣게 했더니 리저브 「이관」의 발행일에서 빠져 빈칸으로 보였다(2026-12-30). 바꾸는 일은 부품 한 곳에서 한다.
 */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DateInput } from "@/components/DateInput";

const noop = () => {};
/** 브라우저 날짜 칸에 들어가는 값과 그 위에 겹쳐 보이는 글자 */
const seen = (props: Parameters<typeof DateInput>[0]) => {
  const html = renderToStaticMarkup(createElement(DateInput, props));
  return { value: html.match(/ value="([^"]*)"/)?.[1] ?? "", shown: html.match(/class="date-show[^>]*>([^<]*)</)?.[1] };
};

describe("날짜 칸은 저장된 모양과 달력 칸 모양을 모두 읽는다", () => {
  for (const [given, value, shown] of [
    ["2026.11.10", "2026-11-10", "2026.11.10"],
    ["2026.4.6", "2026-04-06", "2026.04.06"],
    ["2026/11/10", "2026-11-10", "2026.11.10"],
    ["2026-11-10", "2026-11-10", "2026.11.10"],
    ["", "", "연도.월.일"],
    // 읽을 수 없는 글은 칸도 비고 겹쳐 보이는 글자도 빈칸 안내다(칸은 비었는데 글자만 보이면 적힌 줄 안다)
    ["미정", "", "연도.월.일"],
    ["2026.02.30", "", "연도.월.일"],
  ]) {
    it(`「${given}」`, () => {
      expect(seen({ name: "d", defaultValue: given })).toEqual({ value, shown });
      expect(seen({ name: "d", value: given, onChange: noop })).toEqual({ value, shown });
    });
  }
  it("해를 입력하는 중의 값(0002-11-10)은 지우지 않는다", () => {
    expect(seen({ name: "d", value: "0002-11-10", onChange: noop }).value).toBe("0002-11-10");
  });
});
