/** 새 디자인(먹색·초록, 27-01-01) 적용 뒤 여섯 영역 검토에서 나온 것이 다시 생기지 않게 막는다 */
import { readdirSync, readFileSync } from "node:fs";
import sharp from "sharp";
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@/assets/logo.png", () => ({ default: { src: "/basic.png", width: 1701, height: 298 } }));
vi.mock("@/assets/logo-light.png", () => ({ default: { src: "/basic-light.png", width: 488, height: 85 } }));
import { moneyCls, projectActions, projectStepNow } from "@/lib/rules";
import { projectDateText } from "@/lib/dates";
import { lightLogo } from "@/lib/repo/logoLight";
import { logoOf } from "@/lib/siteLogo";
import { jumpTo } from "@/components/rowArrival";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const css = read("src/app/globals.css");

describe("「결재 차례」 한 칸", () => {
  const flags = ["Y", "N"].flatMap((m) => ["Y", "N"].flatMap((k) => ["Y", "N"].flatMap((a) => ["Y", "N"].map((c) => [m, k, a, c]))));
  const who = (o: object) => ({ neo_no: 1, neo_id: "x", neo_name: "가", neo_team: "기획실", neo_subteam: "기획1팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o }) as Parameters<typeof projectActions>[0];
  const people = [who({ neo_id: "lead" }), who({ neo_id: "adm", neo_team: "관리팀", neo_subteam: "관리팀" }), who({ neo_id: "boss", neo_team: "대표", neo_subteam: "대표" })];
  it("앞 단계가 빈 예전 프로젝트까지 모든 경우에, 누를 수 있는 결재 단추가 그 칸에 나온다", () => {
    let seen = 0;
    for (const [m, k, a, c] of flags) {
      const p = { writeid: "w", project_date: "2026.01.01", confirm_manager: m, confirm_kuckjang: k, confirm_admin: a, confirm_ceo: c } as Parameters<typeof projectActions>[1];
      const now = projectStepNow(p);
      for (const person of people) for (const act of projectActions(person, p, "lead", false, "2027-01-01")) {
        if (c === "Y" && act !== "ceoCancel") continue; // 대표 승인이 난 예전 프로젝트의 빈 앞 칸은 「결재 대기」에서 처리한다. 이 칸은 「완료」와 대표의 「취소」
        seen++;
        expect(act === "ceoCancel" ? "done" : act.replace("Reject", ""), `${m}${k}${a}${c} ${act}`).toBe(now);
      }
    }
    expect(seen).toBeGreaterThan(8);
  });
});

describe("같은 화면 안의 자리(#)로 가기", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("그 자리로 옮기고 자판 차례도 거기서 잇는다. 없는 자리면 브라우저에 맡긴다", () => {
    const el = { tagName: "DIV", tabIndex: 0, scrollIntoView: vi.fn(), focus: vi.fn(), hasAttribute: () => false, addEventListener: vi.fn(), removeAttribute: vi.fn() };
    vi.stubGlobal("document", { getElementById: (id: string) => (id === "sum" ? el : null) });
    expect(jumpTo("#sum")).toBe(true);
    expect([el.scrollIntoView.mock.calls.length, el.focus.mock.calls.length, el.tabIndex]).toEqual([1, 1, -1]);
    expect(jumpTo("#none")).toBe(false);
  });
  it("방문 기록에 남기지 않고, 자리만 바뀌는 뒤로 가기는 떠나는 것으로 묻지 않는다", () => {
    const src = read("src/components/InputGuard.tsx");
    expect(src).toMatch(/jumpTo\(url\.hash\)\) e\.preventDefault\(\)/);
    expect(src).toMatch(/navigationType !== "traverse" \|\| e\.hashChange/);
  });
});

describe("둥근 흰 판 로고", () => {
  const svg = (s: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">${s}</svg>`)).png().toBuffer();
  const same = async (s: string) => { const x = { hash: s, mime: "image/png", img: await svg(s) }; return (await lightLogo(x)) === x; };
  const at = async (s: string, pts: number[][]) => { const { data: d, info } = await sharp((await lightLogo({ hash: s, mime: "image/png", img: await svg(s) })).img).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return pts.map(([x, y]) => [...d.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)]); };
  const INK = [0, 0, 0, 255], PAPER = [255, 255, 255, 255];
  it("흰 판 위의 검은 글자를 희게 바꾸면 아무것도 안 보인다: 판도 글자도 받은 색 그대로", async () => {
    expect(await at(`<circle cx="200" cy="100" r="95" fill="#fff"/><rect x="150" y="80" width="100" height="40" fill="#000"/>`, [[200, 100], [200, 40]])).toEqual([INK, PAPER]);
    expect(await at(`<rect width="400" height="200" rx="100" fill="#fff"/><rect x="60" y="60" width="280" height="80" fill="#000"/>`, [[200, 100], [200, 30]])).toEqual([INK, PAPER]);
  });
  it("어두운 부분과 흰 부분이 함께 있으면 색을 바꾸지 않고 흰 판을 깐다: 색 판 속 흰 글자 옆의 검은 회사명, 흰 구멍이 남은 글자", async () => {
    expect(await at(`<circle cx="80" cy="100" r="70" fill="#005446"/><rect x="50" y="80" width="60" height="40" fill="#fff"/><rect x="200" y="70" width="180" height="60" fill="#000"/>`, [[88, 100], [300, 100], [180, 40]])).toEqual([PAPER, INK, PAPER]);
    expect(await at(`<rect x="40" y="60" width="80" height="80" fill="#000"/><rect x="160" y="60" width="80" height="80" fill="#000"/><rect x="180" y="80" width="40" height="40" fill="#fff"/>`, [[84, 100], [200, 100], [140, 100], [170, 100]])).toEqual([INK, PAPER, PAPER, INK]);
  });
  // 로고의 꼴마다 메뉴에서 쓸 모습. 새 꼴에서 문제가 나오면 여기에 한 줄을 더한다
  const word = (x: number, fill: string, w = 60, h = 60) => `<path d="M${x} ${100 - h / 2}h${w}v${h}h-${w}zM${x + w / 4} ${100 - h / 4}v${h / 2}h${w / 2}v-${h / 2}z" fill-rule="evenodd" fill="${fill}"/>`;
  it.each([
    ["검은 글자와 초록 도형", word(40, "#000") + word(140, "#005446"), "밝게"],
    ["검은 글자와 명암비가 3에 가까운 초록 동그라미", `<circle cx="60" cy="100" r="50" fill="#0a7a4a"/>` + word(140, "#000") + word(240, "#000"), "밝게"],
    ["구멍이 모두 희게 남은 검은 글자", [40, 130, 220].map((x) => word(x, "#000") + `<rect x="${x + 15}" y="85" width="30" height="30" fill="#fff"/>`).join(""), "흰 판"],
    ["흰 글자와 검은 글자", word(40, "#fff") + word(140, "#000"), "밝게"],
    ["흰 회사명과 진초록 동그라미", word(140, "#fff") + word(240, "#fff") + `<circle cx="70" cy="100" r="40" fill="#005446"/>`, "밝게"],
    ["흰 큰 글자와 작은 검은 글자", word(40, "#fff", 120, 120) + word(200, "#222", 14, 14) + word(220, "#222", 14, 14), "밝게"],
    ["주황 막대 여럿과 작은 검은 글자", Array.from({ length: 20 }, (_, i) => `<rect x="${i * 18 + 10}" y="20" width="9" height="90" fill="#f90"/>`).join("") + `<g transform="translate(0 50)">${word(40, "#000", 20, 20)}</g>`, "밝게"],
    ["아주 옅게 비치는 검은 글자", word(40, "#000").replace("<path", `<path fill-opacity=".2"`), "그대로 아님"],
    ["회색 글자", word(40, "#555") + word(140, "#555"), "밝게"],
    ["남색 판 속 하늘색 글자와 검은 글자", `<circle cx="80" cy="100" r="70" fill="#0a1f5c"/>` + word(50, "#9cf") + word(200, "#000"), "흰 판"],
    ["초록 판 속 흰 글자와 검은 글자", `<circle cx="80" cy="100" r="70" fill="#005446"/>` + word(50, "#fff") + word(200, "#000"), "흰 판"],
    ...["#ffd400", "#fff"].map((c) => ["밝은 판 속 검은 글자와 작은 검은 회사명 " + c, `<circle cx="100" cy="100" r="95" fill="${c}"/>` + word(30, "#000") + word(110, "#000") + word(240, "#000", 24, 24) + word(280, "#000", 24, 24), "흰 판"]),
    ["주황 이름과 옅게 비치는 검은 부제", word(40, "#f58220", 120, 120) + word(200, "#000", 30, 30).replace("<path", `<path fill-opacity=".45"`), "밝게"],
    ["밝은 곡선이 가로지르는 검은 글자", word(40, "#000") + word(140, "#000") + `<rect x="20" y="82" width="220" height="6" fill="#f58220"/>`, "흰 판"],
    ["가장자리에 흰 점이 남은 검은 글자(배경만 지운 사진)", `<rect x="38" y="68" width="64" height="64" fill="#fff"/>` + word(40, "#000") + `<rect x="138" y="68" width="64" height="64" fill="#fff"/>` + word(140, "#000"), "흰 판"],
    ["둥근 흰 판", `<rect x="20" y="20" width="360" height="160" rx="30" fill="#fff"/>` + word(100, "#005446"), "흰 판"],
    ["칠한 네모 바탕", `<rect width="400" height="200" fill="#fff"/>` + word(100, "#000"), "그대로"],
    ["주황 글자", word(40, "#f90") + word(140, "#f90"), "그대로"],
  ])("메뉴의 로고: %s", async (_, s, want) => {
    const got = (await same(s)) ? "그대로" : (await at(s, [[200, 4]]))[0].join() === "255,255,255,255" ? "흰 판" : "밝게";
    if (want === "그대로 아님") expect(got).not.toBe("그대로"); else expect(got).toBe(want);
  });
  it("조금 비치는 검은 로고도 밝게 바꾸고, 흰 글자만 있는 로고는 그대로 둔다", async () => {
    expect((await at(`<rect x="60" y="60" width="280" height="80" fill="#000" fill-opacity=".9"/>`, [[200, 100]]))[0].slice(0, 3)).toEqual([244, 247, 245]);
    expect(await same(`<rect x="60" y="60" width="280" height="80" fill="#fff"/>`)).toBe(true);
  });
  it("만드는 법의 차례 번호가 주소에 들어가, 1년 보관된 옛 그림이 보이지 않는다", () => {
    const hash = "a".repeat(64);
    const key = JSON.stringify({ hash, w: 400, h: 200 });
    const l = [key, `${hash}:400x200`, `${hash}.400x200`, `${hash}-400-200`].map((logo) => logoOf({ logo, siteName: "회사" }).light).find((x) => x.startsWith("/logo"));
    if (l) expect(l).toMatch(/&on=dark&m=\d+$/);
    expect(read("src/lib/siteLogo.ts")).toContain("&on=dark&m=${LIGHT_VER}");
  });
});

it("하루 행사의 날짜는 한 번만 적는다", () => {
  expect(projectDateText("2027.01.06-2027.01.06")).toBe("2027.01.06");
  expect(projectDateText("2027.01.06")).toBe("2027.01.06");
  expect(projectDateText("2027.01.06-2027.01.07")).toBe("2027.01.06-2027.01.07");
});

it("화면은 저장된 행사일 글자를 그대로 찍지 않는다(하루 행사가 두 번 나온다)", () => {
  const files = ["src/app", "src/components"].flatMap((d) => readdirSync(new URL(`../${d}`, import.meta.url), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".tsx")).map((f) => `${d}/${f}`));
  expect(files.filter((f) => /[>}]\s*\{[\w.]*project_date( \|\| [^}]*)?\}/.test(read(f)))).toEqual([]);
});

it("휴대폰 실행가 카드: 세 금액이 한 줄에 안 들어가는 줄만 가린다", () => {
  expect([moneyCls(99_999_999, 95_000_000), moneyCls(100_000_000, 99_000_000), moneyCls(20_000_000, 9_000_000), moneyCls(0, -100_000_000), moneyCls(0, 0)]).toEqual([undefined, "big", "big", "big", undefined]);
});

describe("globals.css", () => {
  it("인쇄에서 비고와 「조정」 사유는 칸 폭을 다 쓴다(가로 배치는 화면에서만)", () => { expect(css).toMatch(/@media screen \{ \.lines-tbl \.adjust-remark \{[^}]*display: flex/); expect(css.match(/^\s*\.lines-tbl \.adjust-remark \{[^}]*display/gm)).toBeNull(); });
  it("「조정」 사유 칸은 창이나 표가 아니라 그 칸의 폭으로 좁은지 가린다", () => { expect(css).toContain("container: adjust / inline-size"); expect(css).toContain("@container adjust (width < 150px)"); });
  const value = (n: string) => new RegExp(`^  --${n}:\\s*(#[0-9a-f]{6})`, "m").exec(css)![1];
  const lum = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  const ratio = (a: string, b: string) => { const [x, y] = [lum(value(a)), lum(value(b))].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  it.each([["label", "surface"], ["label", "bg"], ["muted", "surface"], ["muted", "bg"], ["faint", "surface"], ["faint", "bg"], ["th-fg", "th"], ["th-sub", "th"], ["th-fg", "th-on"], ["nav-fg", "nav"], ["nav-sub", "nav"], ["nav-on-fg", "nav-on"], ["go-fg", "go"], ["th-soft-fg", "th-soft"], ["total-fg", "total"]])("글자 --%s 는 바탕 --%s 에서 읽힌다(명암비 4.5 이상)", (fg, bg) => {
    expect(ratio(fg, bg)).toBeGreaterThanOrEqual(4.5);
  });
  it("초록 표 머리의 필수 표시는 머리글자색을 따른다", () => { expect(css).toMatch(/th \.req \{ color: inherit; \}/); });
  it("검색으로 숨긴 카드 줄은 휴대폰에서도 숨는다", () => { expect(css).toContain(":is(tbody, tfoot) tr:where(:not([hidden])) { display: grid;"); }); // :where 가 없으면 합계 줄의 바탕색을 이긴다
  it("태블릿 폭의 완료보고서는 글 칸을 꺾어 화면 안에 든다", () => { expect(css).toMatch(/max-width: 900px\) \{ \.report > \.done-report \{/); expect(read("src/app/(app)/projects/[id]/preview/page.tsx")).toContain('className="reg" data-l="등록일"'); });
});
