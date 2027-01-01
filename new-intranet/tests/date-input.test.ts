/**
 * 날짜 칸(DateInput)이 저장된 모양(2026.11.10)을 받아도 날짜를 보이는지.
 * 브라우저 날짜 칸은 2026-11-10 만 받고, 점 모양을 넣으면 아무 표시 없이 빈칸이 된다.
 * 화면마다 바꿔 넣게 했더니 리저브 「이관」의 발행일에서 빠져 빈칸으로 보였다(2026-12-30). 바꾸는 일은 부품 한 곳에서 한다.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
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

/**
 * 달력을 마우스로 눌러도 지급예정일·행사일·계산서 발행일·법인카드 사용일이 옛 날짜로 되돌아갔다(2026-12-31).
 * 칸 자체에 단 브라우저 이벤트는 React 의 onChange 보다 먼저 온다. 거기서 다시 그리면 value 를 쥔 칸은 고른 값이 전해지기 전에 옛 값으로 덮인다.
 * 자판으로 고르면 나타나지 않으므로 화면 확인은 달력을 마우스로 눌러서 한다.
 */
describe("값을 바깥에서 쥔 칸은 onChange 보다 먼저 다시 그리지 않는다", () => {
  const src = join(__dirname, "../src");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  it("DateInput 은 value 를 받으면 브라우저 이벤트를 듣지 않는다", () => {
    const effect = readFileSync(join(src, "components/DateInput.tsx"), "utf8").split("useEffect(").find((x) => x.includes('addEventListener("input"'))!;
    expect(effect).toMatch(/if \(!el \|\| controlled\) return;[\s\S]*addEventListener\("input"/);
    expect(effect).toMatch(/\}, \[controlled\]\);/);
  });
  it("칸이나 폼에 input·change 를 직접 다는 곳은 확인한 부품뿐이다", () => {
    const direct = files.filter((f) => /\.addEventListener\("(input|change)"|\[[^\[\]]+, "(input|change)", /.test(readFileSync(join(src, f), "utf8"))).map((f) => f.replaceAll("\\", "/")).sort();
    // 새로 달 때: 듣는 부품이 value 를 쥔 칸을 그리면 안 된다. 그런 칸이면 onChange 를 쓴다
    expect(direct).toEqual([
      "app/(app)/cards/CardSave.tsx", // 저장 단추만 다시 그린다
      "app/(app)/leave/LeaveForm.tsx", // 날짜 칸은 값을 쥐지 않고 읽기만 한다
      "app/(app)/leave/PlanRows.tsx", // 날짜 칸은 처음 값만 준다
      "app/(app)/leave/members/FirstLeft.tsx", // 날짜 칸은 값을 쥐지 않고 읽기만 한다
      "app/(app)/members/LeaveGap.tsx", // 안내 글만 그린다
      "components/ClientFirstPick.tsx", // 선택지 차례만 바꾸고 칸은 defaultValue 다
      "components/DateInput.tsx",
      "components/DropList.tsx", // 부품이 아닌 펼침 목록만 그린다
      "components/FollowMoney.tsx", // 따라갈 다른 칸의 입력에만 다시 그린다
      "components/FormKeeper.tsx", // 부품이 아닌 안내 글만 다룬다
      "components/InputGuard.tsx", // 아무것도 그리지 않는다
      "components/LeaderSave.tsx", // 안내 글만 그린다
      "components/PartnerNames.tsx", // 추천 목록만 그린다
      "components/PickSum.tsx", // 합계 줄만 그린다
      "components/Picks.tsx", // 단추와 모두 선택만 그린다
      "components/ProjectPairs.tsx", // 날짜 칸은 onChange 로 쥐고, 밖에 있는 「종류」 칸(kind)만 듣는다
      "components/RailToggle.tsx", // 창 폭(matchMedia)
      "components/SimilarNameInput.tsx", // 칸은 defaultValue 다
      "components/TabBar.tsx", // 창 폭(matchMedia)
      "components/keepGroup.ts", // 고침이 끝난 뒤(change·focusout)에만 겹침을 지운다. 적는 도중에는 그리지 않는다
    ]);
  });
});
