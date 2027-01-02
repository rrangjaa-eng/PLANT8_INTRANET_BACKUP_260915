/**
 * 까닭은 누르면 보이는 표시(components/Why)로만 낸다. 표시(span·small·b·td)에 붙인 풍선 글(title)은 마우스가 있어야 보여 휴대폰에서는 볼 수 없다.
 * 풍선 글로 두어도 되는 것(잘린 글자의 전체 보기, 같은 내용이 옆에 이미 보이는 것)만 아래에 까닭과 함께 적는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { whyPlace } from "@/components/Why";

const ROOT = path.resolve(__dirname, "../src");
const ALLOW: [RegExp, string][] = [
  [/title=\{l\.company(_text)? \|\| undefined\}/, "말줄임된 업체명 전체"],
  [/title=\{\(p\.com_name \?\? ""\)\.trim\(\) \|\| undefined\}/, "말줄임된 업체명 전체"],
  [/className="co" title=\{v\.company \|\| undefined\}/, "적는 칸에서 잘린 업체명 전체"],
  [/title=\{l\.cate[12]_name \|\| undefined\}/, "말줄임된 분류 이름 전체(휴대폰은 줄이지 않는다)"],
  [/title=\{p\.writeid \?\? undefined\}/, "등록자 아이디(이름이 보인다)"],
  [/title=\{rule\.formula\}/, "세액 계산식(금액이 보인다)"],
  [/className="who" title=\{who\}/, "로그인한 사람(PC 는 글자 그대로 보이고, 휴대폰은 「전체」 메뉴 맨 위에 보인다)"],
  [/className="line-grip"[^>]*title="끌어서 순서를 바꿉니다 \(키보드는 Alt\+↑·↓\)"/, "끄는 손잡이 이름(마우스를 쓰는 PC 에만 나온다. 휴대폰·태블릿은 ▲▼ 를 쓴다)"],
  [/className="h" title=\{o\.name\}/, "말줄임된 공휴일 이름 전체"],
  [/className="one-line" title=\{c\.event_tit\}/, "말줄임된 행사명 전체(좁은 화면과 휴대폰은 줄이지 않는다)"],
  [/className="sub pay-memo" title=\{memo\}/, "말줄임된 세부사항 전체(요청서를 열면 다 보인다)"],
  [/title="지급희망일 사유"/, "무슨 칸인지 이름(사유 글자가 보인다)"],
];
const files = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : e.name.endsWith(".tsx") ? [path.join(d, e.name)] : []));

describe("까닭이 딸린 표시", () => {
  it("표시에 풍선 글로만 까닭을 달지 않는다", () => {
    const bad: string[] = [];
    for (const f of files(ROOT))
      for (const m of fs.readFileSync(f, "utf8").matchAll(/<(?:span|small|b|i|em|strong|td)\b(?:[^>"{]|"[^"]*"|\{(?:[^{}]|\{[^{}]*\})*\})*?\stitle=(?:"[^"]*"|\{(?:[^{}]|\{[^{}]*\})*\})/g))
        if (!ALLOW.some(([re]) => re.test(m[0]))) bad.push(`${path.relative(ROOT, f)}: ${m[0].slice(0, 160)}`);
    expect(bad).toEqual([]);
  });
  it("까닭 상자는 화면 안에 놓인다: 아래, 안 되면 위, 둘 다 모자라면 넓은 쪽에 줄여서", () => {
    expect(whyPlace({ top: 100, bottom: 120 }, 80, 600)).toEqual({ top: 124, max: 468 });
    expect(whyPlace({ top: 540, bottom: 560 }, 80, 600)).toEqual({ top: 456, max: 528 });
    expect(whyPlace({ top: 100, bottom: 120 }, 900, 300)).toEqual({ top: 124, max: 168 });
    expect(whyPlace({ top: 200, bottom: 220 }, 900, 300)).toEqual({ top: 8, max: 188 });
  });
  it("인쇄에서 단추를 감출 때 까닭 표시는 남긴다(「이월」·「팀장 없음」이 목록 인쇄에서 사라지지 않게)", () => {
    const css = fs.readFileSync(path.join(ROOT, "app/globals.css"), "utf8");
    expect(css).toContain("button:not(.why)");
    expect(css).not.toMatch(/(^|,)\s*button\s*,[^{]*\{ display: none/m);
  });
});
