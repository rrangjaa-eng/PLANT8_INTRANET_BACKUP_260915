/** 새 디자인(사용자 결정 12-30 「B 떠 있는 층」+효과 1·2·4·5·6·7·8·11·13·14, 결재란 도장). 보기에는 멀쩡하지만 다른 기기·상황에서 깨지는 것만 막는다. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { Sign } from "@/components/Sign";
import { ProjectFigureCells } from "@/components/ProjectFigures";
import { OLD_INTRANET_SIGN, signDates } from "@/lib/repo/payments";
import { OLD_INTRANET_ACTION, REQUEST_AGAIN } from "@/lib/rules";

const css = fs.readFileSync(path.resolve(__dirname, "../src/app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const log = (action: string, day: string, reason: string | null = null) => ({ action, actor_name: "누구", reason, created_at: `2026-12-${day} 10:00:00` });

describe("결재란 도장", () => {
  const all = { leader: "이팀장", admin: "박관리", ceo: "김대표" };
  it("단계마다 자기 결재 날짜가 찍힌다. 담당은 마지막 요청일", () => {
    expect(signDates(all, [log("request", "01"), log("leaderApprove", "02"), log("adminApprove", "03"), log("ceoApprove", "04")]))
      .toEqual({ writer: "2026.12.01", leader: "2026.12.02", admin: "2026.12.03", ceo: "2026.12.04" });
  });
  it("반려 뒤 다시 올린 건에는 반려 전 승인 날짜가 남지 않는다", () => {
    const again = [log("request", "01"), log("leaderApprove", "02"), log("adminReject", "03", "금액"), log("request", "05")];
    expect(signDates({ leader: "", admin: "", ceo: "" }, again)).toEqual({ writer: "2026.12.05", leader: "", admin: "", ceo: "" });
  });
  it("팀장이 직접 올려 자동 통과한 팀장 칸은 요청일이다", () => {
    expect(signDates({ leader: "이팀장", admin: "", ceo: "" }, [log("request", "07")]).leader).toBe("2026.12.07");
  });
  it("언제 승인했는지 모르는 옛 승인에는 날짜를 지어내지 않는다", () => {
    expect(signDates({ leader: "옛팀장", admin: OLD_INTRANET_SIGN, ceo: "" }, [])).toEqual({ writer: "", leader: "", admin: "", ceo: "" });
    expect(signDates({ leader: "옛팀장", admin: OLD_INTRANET_SIGN, ceo: "" }, [log("request", "01"), log(OLD_INTRANET_ACTION, "02", REQUEST_AGAIN)]))
      .toEqual({ writer: "2026.12.02", leader: "", admin: "", ceo: "" });
  });
  const draw = (name: string, state: string, at: string) => renderToStaticMarkup(createElement(Sign, { s: { title: "담당", name, state, at } }));
  it("날짜를 아는 칸만 도장이고, 반려·옛 승인은 글자, 빈 칸은 「-」", () => {
    expect(draw("박관리", "승인", "2026.12.03")).toBe('<span class="stamp"><span>승인</span> <b>26.12.03</b> <span>박관리</span></span>');
    expect(draw("최기획", "반려됨", "")).toBe("최기획<br/>반려됨");
    expect(draw(OLD_INTRANET_SIGN, "승인", "")).toBe(`${OLD_INTRANET_SIGN}<br/>승인`);
    expect(draw("", "", "")).toBe("-");
  });
  it("도장에 들어가지 않는 긴 이름은 자르지 않고 아래에 적는다", () => {
    expect(draw("알렉산드라김", "승인", "2026.12.03")).toContain('<span class="stamp-name">알렉산드라김</span>');
  });
});

describe("움직임이 기능을 막지 않는다", () => {
  it("펼치는 단추(summary)에는 움직임을 주지 않는다: 휴대폰 반려 창의 어두운 막이 단추 안에 갇힌다", () => {
    for (const r of css.match(/[^{}]*\.btn[^{}]*\{[^}]*transform: (?!none)[^}]*\}/g) ?? []) expect(r).toContain("not(summary");
    expect(css).toMatch(/tr:active:not\(\.total, :has\(details\[open\], summary:active\)\)/);
  });
  it("움직임 줄이기를 켠 기기에서는 모두 멈춘다", () => {
    expect(css).toMatch(/prefers-reduced-motion: reduce\) \{\s*\*, ::before, ::after \{ transition: none !important; animation-duration: 0s !important/);
  });
  it("도장 색은 종이에서도 같고, 종이에는 단추 그림자가 없다", () => {
    const paper = css.match(/@media print \{ :root \{([^}]*)\}/)?.[1] ?? "";
    expect(paper).not.toContain("--stamp");
    expect(paper).toContain("--sh-lift: none");
  });
});

describe("목록 인쇄", () => {
  it("본문을 자르지 않는다: 자르면 넓은 표가 종이 폭에 맞춰 줄지 않고 오른쪽 칸(승인·수익률)이 잘려 나온다", () => {
    for (const r of css.match(/(^|[\s,}])\.(main|shell)\s*\{[^}]*\}/g) ?? []) expect(r).not.toMatch(/overflow(-x)?:/);
  });
});

describe("수익률 선", () => {
  const rate = (expect: number, execute: number, gold = false) => renderToStaticMarkup(createElement("table", null, createElement("tbody", null, createElement("tr", null, createElement(ProjectFigureCells, { f: { invoice: 0, expect, execute }, gold })))));
  it("0~100% 안에서만 차고, 합계와 계산할 수 없는 칸에는 없다", () => {
    expect(rate(100, 75)).toContain("--v:25%");
    expect(rate(100, 150)).toContain("--v:0%");
    expect(rate(0, 10)).not.toContain("--v");
    expect(rate(100, 75, true)).not.toContain("--v");
  });
});
