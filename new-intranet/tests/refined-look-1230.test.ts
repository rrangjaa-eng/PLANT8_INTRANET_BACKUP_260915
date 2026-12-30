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
const log = (action: string, day: string, reason: string | null = null, actor_id = action === "request" ? "me" : "other") => ({ action, actor_id, actor_name: "누구", reason, created_at: `2026-12-${day} 10:00:00` });

describe("결재란 도장", () => {
  const all = { leader: "이팀장", admin: "박관리", ceo: "김대표" };
  it("단계마다 자기 결재 날짜가 찍힌다. 담당은 마지막 요청일", () => {
    expect(signDates(all, [log("request", "01"), log("leaderApprove", "02"), log("adminApprove", "03"), log("ceoApprove", "04")], "me"))
      .toEqual({ writer: "2026.12.01", leader: "2026.12.02", admin: "2026.12.03", ceo: "2026.12.04" });
  });
  it("반려 뒤 다시 올린 건에는 반려 전 승인 날짜가 남지 않는다", () => {
    const again = [log("request", "01"), log("leaderApprove", "02"), log("adminReject", "03", "금액"), log("request", "05")];
    expect(signDates({ leader: "", admin: "", ceo: "" }, again, "me")).toEqual({ writer: "2026.12.05", leader: "", admin: "", ceo: "" });
  });
  it("팀장이 직접 올려 자동 통과한 팀장 칸은 요청일이다", () => {
    expect(signDates({ leader: "이팀장", admin: "", ceo: "" }, [log("request", "07")], "me").leader).toBe("2026.12.07");
  });
  it("언제 승인했는지 모르는 옛 승인에는 날짜를 지어내지 않는다", () => {
    expect(signDates({ leader: "옛팀장", admin: OLD_INTRANET_SIGN, ceo: "" }, [], "me")).toEqual({ writer: "", leader: "", admin: "", ceo: "" });
    expect(signDates({ leader: "옛팀장", admin: OLD_INTRANET_SIGN, ceo: "" }, [log("request", "01"), log(OLD_INTRANET_ACTION, "02", REQUEST_AGAIN)], "me"))
      .toEqual({ writer: "", leader: "", admin: "", ceo: "" });
  });
  it("관리팀·대표가 대신 요청한 건은 등록자가 누르지 않은 칸(담당·자동 통과)에 도장이 없다", () => {
    const by = (id: string) => signDates(all, [log("request", "01", null, id), log("adminAuto", "01", null, "me"), log("ceoApprove", "04")], "me");
    expect(by("other")).toEqual({ writer: "", leader: "", admin: "", ceo: "2026.12.04" });
    expect(by("me")).toEqual({ writer: "2026.12.01", leader: "2026.12.01", admin: "2026.12.01", ceo: "2026.12.04" });
    expect(signDates(all, [log("request", "01", null, "")], "").writer).toBe(""); // 등록자를 모르는 옛 건
  });
  it("대표가 직접 올린 건의 대표 칸은 관리팀이 승인해 끝난 날이다", () => {
    expect(signDates(all, [log("request", "01"), log("ceoOwn", "01"), log("adminApprove", "03"), log("ceoAuto", "03", null, "me")], "me"))
      .toEqual({ writer: "2026.12.01", leader: "2026.12.01", admin: "2026.12.03", ceo: "2026.12.03" });
  });
  it("다른 대표가 대신 요청해 자동 통과한 옛 건의 대표 칸에는 도장이 없다", () => {
    expect(signDates(all, [log("request", "01", null, "other"), log("ceoAuto", "01", null, "me")], "me").ceo).toBe("");
  });
  it("예전 인트라넷에서 승인만 바뀌면 요청 도장은 남고, 승인한 날은 모른다", () => {
    expect(signDates(all, [log("request", "01"), log(OLD_INTRANET_ACTION, "02")], "me")).toEqual({ writer: "2026.12.01", leader: "", admin: "", ceo: "" });
  });
  it("요청을 취소하면 모두 지운다", () => {
    expect(signDates(all, [log("request", "01"), log("leaderApprove", "02"), log("requestCancel", "03")], "me")).toEqual({ writer: "", leader: "", admin: "", ceo: "" });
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
    for (const r of css.match(/[^{}]*\.btn[^{}]*:active[^{}]*\{[^}]*filter: b[^}]*\}/g)!) expect(r).toContain("not(summary");
    expect(css).toMatch(/tr:active:not\(\.total, :has\(details\[open\], summary:active, button:active\)\)/);
  });
  it("단추는 올리거나 눌러도 자리와 크기가 그대로다: 움직이면 가장자리를 누른 것이 빗나간다", () => {
    for (const r of css.match(/[^{}]*(\.btn|button)[^{}]*:(hover|active)[^{}]*\{[^}]*\}/g)!.filter((x) => !x.includes(".m-cards tbody tr:active"))) expect(r).not.toMatch(/transform: (?!none)/);
  });
  it("불러오는 중 막대는 적던 화면·열린 창을 가리지 않고, 이동이 실패해도 스스로 걷히며, 누름과 인쇄에 끼지 않는다", () => {
    const bones = css.match(/[^{};]*\{[^{}]*animation: bone-[^{}]*\}/g)!;
    expect(bones).toHaveLength(3);
    for (const r of bones) {
      expect(r).toMatch(/html:not\(\[data-unsaved\]\)[^{]*\.m-cards:not\(:has\(details\[open\]\)\)/);
      expect(r).toMatch(/animation: bone-\w+ 10s \.3s/);
      expect(r).not.toContain("forwards");
    }
    expect(bones[2]).toContain("pointer-events: none");
    expect(css).toMatch(/@media screen \{\s*html:not\(\[data-unsaved\]\) \.shell:has\(\.link-wait\)/);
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
  it("바탕색으로만 가른 묶음(.panel)은 종이에서 선으로 가른다: 종이에는 바탕색이 찍히지 않는다", () => {
    expect(css).toMatch(/@media print \{ \.panel \{[^}]*border: 1px solid var\(--line\)/);
  });
  it("화면에서 굵게·흐리게 한 이름·번호·제목은 종이에 옮기지 않는다: 굵으면 줄이 더 접혀 쪽이 늘어난다", () => {
    for (const r of [/\ntd:is\(\.name, \.ev, \.co\) a:not\(\.btn\) \{[^}]*font-weight: 500/, /\ntd\.code \{ font-variant-numeric: tabular-nums; \}/, /\nh1 \{ font-size: var\(--f-input\); margin: 0; \}/, /\nth, h1, h2, td\.code, td b\.cl, \.chip\.yes \{ font-weight: 600; \}/, /\ntr\.total td \{[^}]*font-weight: 600/, /\n\.inbox h2 \{(?![^}]*font-weight)/]) expect(css).toMatch(r);
  });
  it("본문을 자르지 않는다: 자르면 넓은 표가 종이 폭에 맞춰 줄지 않고 오른쪽 칸(승인·수익률)이 잘려 나온다", () => {
    for (const r of css.match(/(^|[\s,}])\.(main|shell)\s*\{[^}]*\}/g) ?? []) expect(r).not.toMatch(/overflow(-x)?:/);
  });
});

describe("수익률 선", () => {
  const rate = (expect: number, execute: number, gold = false) => renderToStaticMarkup(createElement("table", null, createElement("tbody", null, createElement("tr", null, createElement(ProjectFigureCells, { f: { invoice: 0, expect, execute }, gold })))));
  it("수익률 40%에서 가득 차고(12-31 사용자 결정), 합계와 계산할 수 없는 칸에는 없다", () => {
    expect(rate(100, 80)).toContain("--v:50%");
    expect(rate(100, 60)).toContain("--v:100%");
    expect(rate(100, 20)).toContain("--v:100%");
    expect(rate(100, 150)).toContain("--v:0%");
    expect(rate(0, 10)).not.toContain("--v");
    expect(rate(100, 75, true)).not.toContain("--v");
  });
});

describe("캘린더의 모양", () => {
  const raw = fs.readFileSync(path.resolve(__dirname, "../src/app/globals.css"), "utf8"); // 주석으로 자리를 찾는다
  const at = raw.indexOf("/* 캘린더의 모양"), look = raw.slice(at, raw.indexOf("/* 고르는 칸 + 「새로 등록」 */", at));
  it("화면에서만 걸린다: 종이는 격자 그대로", () => {
    expect(at).toBeGreaterThan(0);
    expect(look.match(/^@media[^{]*/gm)?.map((m) => m.trim())).toEqual(["@media screen", "@media screen and (min-width: 761px)", "@media screen and (max-width: 760px)"]);
    expect(look).not.toMatch(/^\.cal/m);
  });
  it("보기 단추(월별·주별·일별)의 틀은 위 탭과 같다", () => {
    const frame = (s: string) => ["border-radius", "background", "box-shadow"].map((k) => s.match(new RegExp(`[ ;]${k}: ([^;]+);`))?.[1]);
    expect(frame(look.match(/\.cal-view \{([^}]*)\}/)![1])).toEqual(frame(css.match(/\n\.seg-tabs \{([^}]*)\}/)![1]));
    expect(look).toMatch(/\.cal-view \.btn \{ border-radius: var\(--r\);/);
    expect(css).toMatch(/\.seg-ind \{[^}]*border-radius: var\(--r\);/); // 안쪽 흰 조각의 모서리도
  });
  it("단추 틀의 여백과 요일 밑선이 달력의 높이를 줄이지 않는다: 한 주가 몇 px 낮아져도 칸에 보이는 일정이 한 줄 준다", () => {
    const pad = look.match(/\.cal-view \{ padding: (\d+)px/)![1];
    expect(look).toContain(`@media screen and (min-width: 761px) { .cal-view { margin-block: -${pad}px; } .cal-dow { border-top-width: 0; } }`);
  });
  it("시간표의 추가 일정은 선이 한 겹이고, 다른 팀 막대는 끝이 보인다", () => {
    expect(css).toMatch(/\.cal-ev\.at\.cal-add[^{]*\{ background: var\(--added\)[^}]*border-color: var\(--added-edge\);/);
    expect(look).not.toContain(".cal-add"); // 색과 선은 위 한 곳에서만 정한다
    expect(look).toContain(".cal-dim { border-color: var(--line); }");
  });
});
