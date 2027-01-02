/**
 * 사용설명서 원본(manuals/src 의 common.py·easy.py·gen.py)이 지금 화면과 맞는지 본다(기록-1).
 * 근원: 원본이 저장소 밖에 있어, 화면이 바뀌어도 설명서가 옛 이름·없어진 규칙을 그대로 알려 주는 것을 아무것도 알리지 않았다.
 * 견주는 것은 이름과 말뿐이다. 동작 설명이 맞는지와 그림은 사람이 본다(manuals/src/README.md).
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { GLOSSARY } from "@/lib/glossary";
import { PAYMENT_ACTION_LABEL } from "@/lib/rules";
import { SECTION_NAME, sectionSave } from "@/lib/settingsRules";
import { TRIAL_NOTE, TRIAL_STOP } from "@/lib/siteNotesText";
import { STALE_SAVE } from "@/lib/ver";

const ROOT = path.resolve(__dirname, "..");
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8");
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(path.join(dir, d.name)) : /\.tsx?$/.test(d.name) ? [path.join(dir, d.name)] : []));

/** 주석을 뺀 화면 코드(한 칸 띄어쓰기로). 용어집은 쓰지 않을 말을 담고 있어 뺀다 */
const CODE = files(path.join(ROOT, "src"))
  .filter((f) => !f.endsWith("glossary.ts"))
  .map((f) => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1"))
  .join("\n")
  .replace(/\s+/g, " ")
  // 건수는 money.cases 한 곳이 「○건」으로 그린다: 설명서의 「○건」과 견줄 수 있게 풀어 적는다
  .replace(/\{cases\((?:[^()]|\([^()]*\))*\)\}/g, "{n}건");
const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\/-]/g, "\\$&");
/** 설명서의 숫자·○·○○팀 자리는 화면이 값을 끼우는 자리(${…}·{…})로도 본다: 「2027년으로 이월」·「페이먼트 ○건」·「○○팀 팀장은 지금」 */
const loose = (x: string) => x.split(/\d[\d.]*|「○+팀」|○+팀|○+/).map(esc).join("(?:「?\\$?\\{[^{}]*\\}」?|\\d[\\d.]*|○+)");
/** 글자열·JSX 글자 하나로 통째로 있는가: 「등록」이 「업체 등록」의 한 조각으로만 있으면 단추 이름이 아니다 */
const whole = (x: string) => new RegExp(`["'\`>}]\\s*${loose(x)}\\s*["'\`<{(]`).test(CODE) || (Object.values(PAYMENT_ACTION_LABEL) as string[]).includes(x);

const py = (f: string) => read(`manuals/src/${f}`).replace(/"""[\s\S]*?"""/g, "").replace(/^\s*#.*$/gm, "");
/** 기획팀용·대표용(EASY)과 관리팀용(MGMT), 함께 쓰는 말(COMMON) */
const EASY = py("easy.py"), MGMT = py("gen.py"), COMMON = py("common.py");
const SRC = [COMMON, EASY, MGMT].join("\n");
const uniq = (xs: string[]) => [...new Set(xs)];
/** 「 」 인용 */
const quotes = (s: string) => uniq([...s.matchAll(/「([^」]+)」/g)].map((m) => m[1]));
/** 큰따옴표로 인용한 안내 글을 문장마다. 화면 코드는 문장을 나눠 두고 이어 붙이기도 한다(ver.ts). 화면이 말을 이어 적는 「…」 자리는 끊는다 */
const said = (s: string) => uniq([...s.matchAll(/(?<!=)"([^"<>\n]*[가-힣][^"<>\n]*)"/g)].flatMap((m) => m[1].split(/(?<=[.?!])\s+|\s*…\s*/)).filter(Boolean));
/** 단추 B('…')와 표시 mark('…') */
const names = (s: string, fn: string) => uniq([...s.matchAll(new RegExp(`\\b(?:${fn})\\('([^']+)'\\)`, "g"))].map((m) => m[1]));

/** 화면 글자가 아니라 가짜 자료·관리팀이 정하는 값이거나, 화면이 그때그때 만드는 글자. 여기에 메뉴·단추 이름을 더해 넘어가지 않는다 */
const MADE: RegExp[] = [
  /^공급가 [+−±] 세액$/, // 셈하는 식
  /^(개인카드정산|세금계산서, 현금영수증)$/, // 관리팀이 정하는 세금 구분
  /^위와 다른 업체입니다$/, // 「위와 다른 {업체·클라이언트}입니다」
  /^(대표 차례|기획1팀 팀장)$/, // 단계·팀 이름을 붙여 만드는 말
  /^카드명 \(사용 중지\)$/,
  /^칸: 전 → 후$/,
  /^15일 부여$/, // 일수에 「부여」를 붙여 만드는 단추(GiveButton)
];

/** 시스템 설정의 묶음마다 이름을 붙여 만드는 저장 단추: 「공지 저장」 */
const SAVES = (Object.keys(SECTION_NAME) as (keyof typeof SECTION_NAME)[]).map(sectionSave);
const made = (x: string) => SAVES.includes(x) || MADE.some((r) => r.test(x));
const shown = (x: string) => new RegExp(loose(x)).test(CODE) || made(x);
const sectionTitles = [...SRC.matchAll(/SEC\('[^']+', '([^']+)'|<h3>([^<']+)<\/h3>|^\s+\('([^']+)', '(?:메뉴|결재|프로젝트|실행가|리저브|PO)|\('[a-z]+', '([^']+)', '[^']*', [A-Z_a-z]+/gm)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4]);

describe("사용설명서 원본과 화면", () => {
  it("단추 이름이 화면의 단추 글자 그대로다", () => {
    const b = names(SRC, "B");
    expect(b.length).toBeGreaterThan(40);
    expect(b.filter((x) => !whole(x) && !made(x))).toEqual([]);
  });
  it("표시 이름이 화면에 있다", () => {
    const marks = names(SRC, "mark");
    expect(marks.length).toBeGreaterThan(10);
    expect(marks.filter((x) => !shown(x))).toEqual([]);
  });
  it("「 」로 적은 메뉴·칸·안내 이름이 화면에 있다", () => {
    const q = quotes(SRC);
    expect(q.length).toBeGreaterThan(100);
    expect(q.filter((x) => !shown(x) && !sectionTitles.includes(x))).toEqual([]);
  });
  it("큰따옴표로 인용한 안내 글이 화면에 있다", () => {
    const q = said(SRC);
    expect(q).toContain(STALE_SAVE.split(/(?<=\.) /)[0]);
    expect(q.length).toBeGreaterThan(10);
    expect(q.filter((x) => !shown(x))).toEqual([]);
  });
  it("어디에 입력하는지는 한 문장(WHERE)에만 적고, 예약한 뒤에는 멈추라는 말까지 화면과 같다. 세 권 첫 쪽이 그것을 쓴다(육-01)", () => {
    const where = /^WHERE = '(.*)'$/m.exec(SRC)![1];
    expect(TRIAL_NOTE).toContain("예전 인트라넷에 입력");
    expect(TRIAL_STOP).toContain("예전 인트라넷과 새 인트라넷 모두 입력도 결재도 하지 마세요");
    expect(where).toMatch(/전환 전까지는 입력과 결재를 예전 인트라넷에서 합니다.*예약한 뒤에는 끝날 때까지 두 인트라넷 모두 입력과 결재를 멈춥니다/);
    for (const [f, s, first] of [["easy.py", EASY, /^    head = .*\+ SWITCH$/m], ["gen.py", MGMT, /^    s = SWITCH$/m]] as const) {
      expect(/^SWITCH = .*\n.*$/m.exec(s)![0], f).toContain("+ WHERE +");
      expect(s, `${f} 첫 쪽`).toMatch(first);
      expect(s, `${f} 자주 묻는 질문`).toMatch(/\('지금 새 인트라넷.{0,12} 되나요\?'.*'지금은 미리 보는 기간이므로[^']*' \+ WHERE \+ /);
    }
    expect(SRC.replace(where, "").split("\n").filter((l) => /(?<!새 인트라넷, |받아 )예전 인트라넷에서? ?[^.<]{0,12}(하세요|합니다|해 주세요|넣으세요)/.test(l)).map((l) => l.trim().slice(0, 80))).toEqual([]);
  });
  it("직원·대표용에 관리팀만 쓰는 화면을 알리지 않는다", () => {
    const common = EASY.split("\n");
    const only = /공지 저장|페이먼트 저장|자료 가져오기·전환|변경 기록|이월 후보|지급예정일 저장|팀 이름 바꾸기|비용 분류 관리/;
    expect(common.filter((l) => only.test(l)).map((l) => l.trim().slice(0, 80))).toEqual([]);
  });
  it("용어집에서 쓰지 않기로 한 말이 없다", () => {
    // 설명서는 지금 화면의 말을 적는다: 아래 화면이 아직 옛말이면 설명서도 그대로 두고, 화면에서 바꾸면 그때부터 설명서에서도 막는다
    const later = [["팀장아님", "components/TeamFields.tsx"], ["비어 있음", "app/(app)/partners/page.tsx"]]
      .filter(([w, f]) => fs.readFileSync(path.join(__dirname, "../src", f), "utf8").includes(w)).map(([w]) => w);
    const text = SRC.split("\n").map((l) => later.reduce((a, w) => a.replaceAll(w, ""), l));
    expect(GLOSSARY.flatMap((t) => text.filter((l) => t.avoid.test(l)).map((l) => `${t.avoidText}: ${l.trim().slice(0, 60)}`))).toEqual([]);
  });
  it("배포하는 PDF 세 권의 목차를 누르면 그 장으로 간다", () => {
    expect(MGMT).toContain('<li><a href="#%s">%s</a></li>');
    expect(EASY).toContain('<a href="#%s"><b>%d. %s</b>');
    for (const f of ["staff", "ceo", "admin"]) {
      const pdf = fs.readFileSync(path.join(ROOT, `manuals/${f}.pdf`), "latin1");
      expect((pdf.match(/\/Subtype\s*\/Link\b/g) ?? []).length, `${f}.pdf 목차 링크`).toBeGreaterThan(4);
    }
  });
  // 연차 안내는 기능보다 먼저 올렸다(사용자 결정 2026-12-30). 화면 이름은 연차 화면이 생기는 때부터 저절로 견준다
  it.each([["reserve", true], ["leave", fs.existsSync(path.join(ROOT, "src/app/(app)/leave/page.tsx"))]] as const)("따로 둔 새 기능 안내(%s)도 화면에 있는 이름만 쓰고, 쓰지 않을 말이 없다", (name, built) => {
    const text = read(`manuals/src/${name}/index.html`).replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, "\n");
    const q = uniq([...text.matchAll(/‘([^’\n]*[가-힣][^’\n]*)’/g)].map((m) => m[1]));
    expect(q.length).toBeGreaterThan(8);
    if (built) expect(q.filter((x) => !shown(x))).toEqual([]);
    expect(GLOSSARY.flatMap((t) => text.split("\n").filter((l) => t.avoid.test(l)).map((l) => `${t.avoidText}: ${l.trim().slice(0, 60)}`))).toEqual([]);
  });
  it("설명서와 새 기능 안내에 통장·선불카드 같은 비유가 없다", () => {
    // 사용자 지시(2026-12-30): 비유 대신 업무 용어로 기능을 설명한다. 새 안내 폴더(manuals/src/<이름>/index.html)는 저절로 검사한다
    const guides = fs.readdirSync(path.join(ROOT, "manuals/src")).map((d) => `manuals/src/${d}/index.html`).filter((f) => fs.existsSync(path.join(ROOT, f)));
    expect(guides).toContain("manuals/src/reserve/index.html");
    const metaphor = /통장(?! ?사본)|선불카드|충전|지갑|저금|금고|서랍|택배|폴더|책갈피|도서관|연필|노란불|(것|일|곳)[과와] 같습니다|쉽게 말하면/;
    const text = (f: string) => read(f).replace(/<style>[\s\S]*?<\/style>|<script>[\s\S]*?<\/script>|<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, "\n");
    const found = [["세 권", SRC], ...guides.map((f) => [f, text(f)])]
      .flatMap(([f, t]) => t.split("\n").filter((l) => metaphor.test(l)).map((l) => `${f}: ${l.trim().slice(0, 60)}`));
    expect(found).toEqual([]);
  });
  it("화면 요소는 실제 화면의 것을 쓴다: 모양은 globals.css 를 읽고, 단추·표시의 클래스는 화면에 있는 이름이다", () => {
    // 근원(2026-12-30): 설명서가 단추·표시·표 모양을 따로 정해 두어, 화면 디자인이 바뀌어도 설명서만 옛 모양으로 남았다
    const ui = read("manuals/src/ui.py").replace(/^\s*#.*$/gm, "");
    expect(ui).toContain("globals.css");
    for (const s of [EASY, MGMT]) expect(s).toContain("system_css()");
    const css = read("src/app/globals.css");
    const cls = uniq([...ui.matchAll(/'((?:btn|chip|fv-open|sub gap|sub signs|sub error|adjust-tag)[ a-z-]*)'/g)].flatMap((m) => m[1].trim().split(" ")).filter(Boolean));
    expect(cls.length).toBeGreaterThan(8);
    expect(cls.filter((c) => !css.includes(`.${c}`))).toEqual([]);
    // 설명서만의 CSS 에는 배치만 둔다. 색과 단추·표시 모양을 다시 정하지 않는다
    const own = read("manuals/src/style.css").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(own.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi) ?? []).toEqual([]);
    // 안내 문서에 둔 화면 값도 globals.css 와 같다
    const vars = (t: string) => new Map([...t.matchAll(/(--[\w-]+):\s*([^;}]+)/g)].reverse().map((m) => [m[1], m[2].trim()]));
    const sys = vars(css);
    for (const f of ["manuals/src/guide.css", "manuals/src/reserve/index.html"]) expect([...vars(read(f))].filter(([k, v]) => sys.get(k) !== v), f).toEqual([]);
  });
  it("기획팀·대표가 보는 글에 관리팀이 승인해야 업무가 진행되는 것처럼 적지 않는다(사용자 지시 2026-12-30)", () => {
    const guide = read("manuals/src/reserve/index.html").replace(/<style>[\s\S]*?<\/style>/g, "");
    const gate = /관리팀[이가은는]? ?[^.<]{0,14}(승인해야|등록해야|처리해야|허락|확정해 줘야)|관리팀에 ?[^.<]{0,14}(요청(합니다|해 주세요|하세요)|지시)/;
    expect(guide).not.toMatch(/관리팀만 ?[^.<]{0,8}(입력|등록)/);
    expect([...EASY.split("\n"), ...guide.split("\n")].filter((l) => gate.test(l)).map((l) => l.trim().slice(0, 120))).toEqual([]);
  });
  it("모든 설명서와 안내가 「~해 주세요」로 부탁하고, 무뚝뚝한 말을 쓰지 않는다(사용자 결정 2026-12-31)", () => {
    // 근원: 이 규칙을 기획팀용·대표용에만 두어, 관리팀용과 신규기능 안내에는 「~하세요」·「미리 낸 돈」·「가짜 자료」가 남아 있었다. 새 안내 폴더도 저절로 검사한다
    const guides = fs.readdirSync(path.join(ROOT, "manuals/src")).map((d) => `manuals/src/${d}/index.html`).filter((f) => fs.existsSync(path.join(ROOT, f)));
    const blunt = /[가-힣]세요|가짜 자료|미리 낸 돈|돌려준 돈|남은 돈|아직 안 됩니다|안 (돼요|나와요|보여요)|(없|있|했|됐|해)어요|\[미정\]/;
    const found = [["세 권", SRC] as const, ...guides.map((f) => [f, read(f).replace(/<!--[\s\S]*?-->/g, "")] as const)]
      // 화면 문구를 그대로 옮긴 큰따옴표 안은 화면과 같아야 하므로 보지 않는다
      .flatMap(([f, t]) => t.split("\n").filter((l) => blunt.test(l.replace(/주세요/g, "").replace(/(?<!=)"[^"<>]*"/g, ""))).map((l) => `${f}: ${l.trim().slice(0, 80)}`));
    expect(found).toEqual([]);
  });
  it("앞쪽 장에는 주 업무를 두고, 드문 상황과 안내 문구는 마지막 장 「추가 안내」에 번호를 붙여 둔다(사용자 지시 2026-12-31)", () => {
    // 번호로 문의에 답하므로 두 권의 번호가 같아야 한다: 대표용에만 있는 묶음은 맨 뒤(K)에만 둔다
    const rows = EASY.slice(EASY.indexOf("def EXTRA("), EASY.indexOf("def EXTRA_SEC("));
    const groups = [...rows.matchAll(/\('([A-Z])', '[^']+', \[/g)].map((m) => m[1]);
    expect(groups).toEqual("ABCDEFGHIJK".split(""));
    expect(rows.match(/if ceo else \[\]/g)).toHaveLength(1);
    expect(rows.indexOf("+ ([('K'")).toBeGreaterThan(rows.indexOf("('J'"));
    const names = [...rows.matchAll(/^ {8}\('(\w+)', /gm)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(60);
    expect(names.length).toBe(new Set(names).size);
    const refs = uniq([...EASY.matchAll(/X\('(\w+)'\)/g)].map((m) => m[1]));
    expect(refs.length).toBeGreaterThan(3);
    expect(refs.filter((x) => !names.includes(x))).toEqual([]);
    expect(EASY).toMatch(/ch\.append\(\('extra', '추가 안내'/);
  });
  it("사업소득 세율은 2.2%로만 적는다(2027-01-01 지급분부터, 사용자 지시 2026-12-30)", () => {
    expect(SRC).toContain("2.2%");
    expect(SRC.split("\n").filter((l) => /3\.3 ?%|0\.967/.test(l)).map((l) => l.trim().slice(0, 80))).toEqual([]);
  });
  it("안내 문서의 색·글꼴·둥글기는 실제 시스템(globals.css)의 값과 같다", () => {
    const vars = (f: string) => new Map([...read(f).matchAll(/(--[\w-]+):\s*([^;}]+)/g)].reverse().map((m) => [m[1], m[2].trim()]));
    const sys = vars("src/app/globals.css"), css = read("manuals/src/guide.css"), mine = vars("manuals/src/guide.css");
    expect(mine.size).toBeGreaterThan(10);
    expect([...mine].filter(([k, v]) => sys.get(k) !== v)).toEqual([]);
    // 이름을 거치지 않고 색을 직접 적지 않는다
    expect(css.slice(css.indexOf("*{box-sizing")).match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual([]);
  });
  it("언제 작성했는지 날짜를 표기하지 않는다: 글·꼬리말·PDF 문서 속성·파일 이름(사용자 지시 2027-01-02)", () => {
    const dir = path.join(ROOT, "manuals"), src = path.join(dir, "src");
    const guides = fs.readdirSync(src).map((d) => `manuals/src/${d}/index.html`).filter((f) => fs.existsSync(path.join(ROOT, f)));
    const stamp = /(작성|수정|개정|발행|배포|업데이트)(일자|일|한 날)? ?[:：] ?\d|\d일? ?(기준|판|작성|개정)(?![가-힣])|class="date"/;
    const text = [["세 권", SRC], ...["pdf.js", "guide-pdf.js"].map((f) => [f, read(`manuals/src/${f}`)]), ...guides.map((f) => [f, read(f)])];
    expect(text.flatMap(([f, t]) => t.split("\n").filter((l) => stamp.test(l)).map((l) => `${f}: ${l.trim().slice(0, 80)}`))).toEqual([]);
    const pdfs = fs.readdirSync(dir).filter((f) => f.endsWith(".pdf"));
    expect(pdfs.length).toBeGreaterThan(4);
    expect(pdfs.filter((f) => /\d{4}/.test(f) || /\/(CreationDate|ModDate)\b/.test(fs.readFileSync(path.join(dir, f), "latin1")))).toEqual([]);
    expect([...read("src/lib/manuals.ts").matchAll(/saveAs: ["`]([^"`]+)/g)].map((m) => m[1]).filter((n) => /\d{4}/.test(n))).toEqual([]);
  });
  it("그림과 만든 것은 저장소에, 원본은 배포 이미지에 들어가지 않는다", () => {
    expect(read(".gitignore")).toMatch(/^\/manuals\/src\/cap\/shots\/?$/m);
    for (const f of [".dockerignore", ".gcloudignore"]) expect(read(f), f).toMatch(/^\/manuals\/src$/m);
  });
});
