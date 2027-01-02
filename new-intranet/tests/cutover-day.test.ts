/**
 * 전환 점검표(docs/cutover-day.md)와 README 전환 절의 「 」 인용이 실제 화면 글자인지 본다(불편-50·60).
 * 점검표가 화면과 따로 고쳐져, 화면의 「완료」를 「끝남」으로 적는 등 없는 글자를 찾게 했다.
 * 견주는 곳은 점검표가 열라고 하는 화면들뿐이다(src 전체로 보면 짧은 말은 엉뚱한 화면에서 맞는다).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
/** 주석을 뺀 코드. 화면에 안 보이는 주석 글자에 맞지 않게 */
const code = (f: string) =>
  read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1").replace(/\s+/g, " ");

const SCREENS = [
  "src/app/(app)/settings/page.tsx",
  "src/app/(app)/settings/sync/page.tsx",
  "src/app/(app)/settings/sync/after-cutover/page.tsx",
  "src/lib/afterCutover.ts",
  "src/lib/siteNotesText.ts", // 전환 상태와 할 일(syncPace)
  "src/lib/cutover.ts", // 전환 화면 「지워질 건수」의 이름
  "src/app/(app)/projects/[id]/lines/page.tsx", // 전환 전에 누를 「증빙 모두 받기」
  "src/app/(app)/reserve/page.tsx", // 전환 당일 리저브 정리의 「기존 수기 입력분」 탭
  "src/lib/reserveRules.ts", // 이관 상태 이름
  "src/components/InvoiceRows.tsx", // 되돌릴 때 계산서 칸에 더할 「리저브로 전환할 금액」
  "src/app/(app)/leave/members/page.tsx", // 연차를 다시 입력할 「시작 입력」 표
  "src/lib/cardKinds.ts", // 반환된 내역의 안내에 쓰는 이름 「내 행사 아님」(CARD_RETURN)
].map(code).join("\n");

/** 화면 글자가 아닌 인용: 문서의 절 이름 */
const HEADINGS: Record<string, string> = {
  "넘어가는 날(전환)": "README.md",
  "전환 뒤 되돌리기(30일 안)": "README.md",
  "자동 가져오기가 1시간 넘게 돌지 않을 때": "docs/operations.md",
  "계정·결제 메모": "docs/operations.md",
  "프로젝트 밖 백업": "docs/operations.md",
};
/** 화면 글자가 아닌 인용: README 의 시각 보기, 경보 이름(deploy/alerts) */
const README_ONLY = ["14:15", "13:45", "자동 가져오기 멈춤"];

const quotes = (s: string) => [...new Set([...s.matchAll(/「([^」\n]+)」/g)].map((m) => m[1]))];

describe("전환 점검표의 화면 글자", () => {
  const doc = read("docs/cutover-day.md");

  it("점검표의 「 」 글자가 모두 그 화면에 있다", () => {
    const q = quotes(doc).filter((x) => !(x in HEADINGS));
    expect(q.length).toBeGreaterThan(20);
    expect(q.filter((x) => !SCREENS.includes(x))).toEqual([]);
  });
  it("점검표가 가리키는 다른 문서의 절이 실제로 있다", () => {
    for (const [h, f] of Object.entries(HEADINGS)) expect(read(f), `${f}: ${h}`).toMatch(new RegExp(`^#+ ${h.replace(/[()]/g, "\\$&")}$`, "m"));
  });
  it("절 이름은 큰따옴표가 아니라 「 」로 적는다(큰따옴표면 위 시험이 보지 못한다)", () => {
    expect(doc.match(/"[^"\n]+" ?절/g) ?? []).toEqual([]);
  });
  it("README 전환 절의 「 」 글자도 모두 그 화면에 있다", () => {
    const readme = read("README.md");
    const from = readme.indexOf("## 넘어가는 날(전환)");
    const part = readme.slice(from, readme.indexOf("\n## ", from + 5));
    expect(quotes(part).filter((x) => !README_ONLY.includes(x) && !SCREENS.includes(x))).toEqual([]);
  });
  it("전환 상태 이름은 화면의 것 그대로 쓴다", () => {
    for (const s of ["완료", "실패", "멈춤", "진행 중", "예약됨"]) {
      expect(SCREENS, s).toMatch(new RegExp(`status: ["\`]${s}`));
      expect(doc, s).toContain(`「${s}`);
    }
  });
  it("직원에게 보낼 글과 날마다 볼 곳이 들어 있다", () => {
    expect(doc).toMatch(/> .*새 인트라넷에만/);
    expect(doc).toMatch(/예전 인트라넷에 적으면 새 인트라넷에 들어오지 않아/);
    const daily = doc.slice(doc.indexOf("## 전환 뒤 30일"));
    for (const s of ["예전 인트라넷 입력 있음", "예전 인트라넷 입력 없음", "무엇이 들어왔는지 보기", "확인함"]) expect(daily).toContain(`「${s}」`);
  });
});
