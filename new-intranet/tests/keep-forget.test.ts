/**
 * 적어 둔 입력을 버리는 때와 남기는 때(components/FormKeeper, 배포 갈래의 row-keep 시험이 보던 경우).
 * 로그아웃·자료 판이 바뀜 → 모두 버린다. 로그인이 풀린 것 → 같은 사람에게만 남긴다.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const src = (f: string) => readFileSync(`src/${f}`, "utf8");
const PAGE = "/projects/1/lines";
/** 적어 두는 꼴의 지금 판(FormKeeper) */
const FMT = Number(/const FMT = (\d+);/.exec(src("components/FormKeeper.tsx"))![1]);
const pack = (o: object = {}) => ({ fmt: FMT, at: Date.now(), path: PAGE, who: "10", texts: ["비고: 가"], main: null, others: [], ...o });
let box: Record<string, string>;
let full = false;
beforeEach(() => {
  vi.resetModules();
  box = {};
  full = false;
  vi.stubGlobal("window", { name: "", addEventListener: () => {}, dispatchEvent: () => true });
  vi.stubGlobal("location", { pathname: PAGE });
  vi.stubGlobal("document", { querySelector: () => ({ dataset: { who: "10" } }), forms: [] });
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => box[k] ?? null,
    setItem: (k: string, v: string) => { if (full) throw new Error("가득 참"); box[k] = v; },
    removeItem: (k: string) => void delete box[k],
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("적어 둔 것을 버린다", () => {
  it("로그아웃하거나 자료 판이 바뀌면 적던 것·못 채운 글·보낸 내용을 모두 지운다. 보낸 등록의 표는 남겨 두 번 등록되지 않게 한다", async () => {
    const { forgetKept } = await import("@/components/FormKeeper");
    const { sendToken, sentValues } = await import("@/components/sendOnce");
    const t = sendToken("copy:1", { name: "적던 이름" });
    Object.assign(box, { p8keep: JSON.stringify(pack()), "p8keep-away": JSON.stringify(pack({ path: "/projects/2/edit" })), "p8keep-login": JSON.stringify(pack({ path: "/login" })), p8left: JSON.stringify({ who: "10", pop: false, list: [{ why: "gone", text: "비고: 가" }] }) });
    forgetKept();
    expect(Object.keys(box)).toEqual(["p8once"]);
    expect(box.p8once).not.toContain("적던 이름");
    expect([sentValues("copy:1"), sendToken("copy:1")]).toEqual([null, t]);
  });
  it("자료 판이 바뀐 탭과 스스로 로그아웃한 로그인 화면이 그것을 부른다. 로그인이 풀린 것은 주소에 까닭·돌아갈 곳이 붙어 와 지우지 않는다", () => {
    expect(src("components/DataEpoch.tsx")).toMatch(/seen !== value\) forgetKept\(\)/);
    expect(src("components/FormKeeper.tsx")).toMatch(/if \(pathname === "\/login"\) \{[^\n]*\n[^\n]*\n\s*if \(how !== "keep"\) markBase\(true\);[^\n]*\n[^\n]*\n\s*if \(!query \|\| \(q\.get\("expired"\) === ONLY_HERE && !hasErr\)\) \{\s*setOwner\(""\);[^\n]*\n\s*return forgetKept\(\);/);
    expect(src("app/login/actions.ts")).toMatch(/endSession\(\);\s*redirect\(all \? "\/login" : `\/login\?expired=\$\{ONLY_HERE\}`\);/); // 다른 안내·돌아갈 곳을 붙이면 지우지 않게 된다
    expect(src("lib/session.ts")).toMatch(/redirect\("\/login" \+ qs\(\{ next: [^\n]*expired: ended \}\)\)/);
  });
  it("로그인 칸에 적은 것은 적던 내용으로 담지 않는다: 로그인 뒤 주소가 먼저 바뀌면 새 화면에 적던 것으로 보여 아이디가 「다시 채우지 못한 것」에 떴다. 실패했을 때의 되채우기는 보낸 폼(KEY_LOGIN)이 맡는다", () => {
    const fk = src("components/FormKeeper.tsx");
    expect(fk).toMatch(/function hold\(form: HTMLFormElement\) \{\s*if \(!form\.isConnected \|\| isGet\(form\) \|\| form\.closest\("\.login"\)\) return;/);
    // 로그인하자마자 화면이 서기 전에 다른 화면을 열어도(답을 기다리는 중이고 주소만 바뀌었다) 보낸 로그인 폼을 새 화면에 채울 것으로 적지 않는다
    expect(fk).toMatch(/const p = pack\(waiting && sentRec\?\.path !== "\/login" \? sentRec : null\);/);
    expect(fk).toMatch(/store\(p\.path === "\/login" \? KEY_LOGIN : KEY, p\)/);
    expect(src("app/login/page.tsx")).toMatch(/<div className="login">[^]*<ActionForm action=\{loginAction\}>/);
  });
  it("다른 사람이 로그인했거나 누가 적었는지 모르면 채우지 않고, 어느 화면에서든 지운다", () => {
    const fk = src("components/FormKeeper.tsx");
    const at = fk.indexOf("const p = load(KEY);\n    // 저장하는 순간");
    const rest = fk.slice(at);
    expect(at).toBeGreaterThan(0);
    expect(rest.indexOf("store(KEY, null);")).toBeLessThan(rest.indexOf("p.who === who")); // 화면 주소와 상관없이 먼저 지운다
    expect(rest).toMatch(/if \(p && \(nobody \? p\.path === pathname : !who \|\| p\.who === who\) &&/);
    expect(rest).toMatch(/if \(nobody \|\| stale\(p\)\) leave\("old", because\("old", oldTexts\(p, who\)\)\);\s*else/); // 누가 적었는지 모르면 알리기만 한다(오-08)
    expect(src("app/(app)/layout.tsx")).toMatch(/data-who=\{me\.neo_no\}/);
  });
});

describe("다른 화면에서 적던 것이라는 안내", () => {
  const note = (slot: string, text: string) => ({ why: "away" as const, text, slot });
  it("닫힌 팝업이 넘긴 글과 기한이 지난 글에는 「다시 열면 채웁니다」라고 하지 않는다", async () => {
    const lo = await import("@/components/leftOver");
    lo.leaveFromPop([note("a", "비고: 가"), { why: "gone", text: "비고: 나" }]);
    expect(lo.leftNow()).toEqual([{ why: "pop", text: "비고: 가" }, { why: "gone", text: "비고: 나" }]);
    lo.clearLeft();
    lo.leave("x", [note("a", "가"), note("b", "나")]);
    lo.expireLeft(["b"]);
    expect(lo.leftNow()).toEqual([{ why: "old", text: "가" }, note("b", "나")]);
    expect(src("components/Pop.tsx")).toMatch(/leaveFromPop\(b\.left\)/);
    lo.clearLeft();
  });
  it("그 화면에서 다시 채우면 그 폼의 글만 지운다. 새로 읽은 화면에서도 어느 폼의 글인지 안다", async () => {
    let lo = await import("@/components/leftOver");
    lo.ownLeft("10");
    lo.leave("a", [note("a", "장소: 가")]);
    lo.leave("b", [note("b", "비고: 나")]);
    vi.resetModules();
    lo = await import("@/components/leftOver");
    lo.ownLeft("10");
    expect([lo.hasLeft("a"), lo.hasLeft("b"), lo.hasLeft("c")]).toEqual([true, true, false]);
    lo.dropLeft("a");
    expect(lo.leftNow().map((x) => x.text)).toEqual(["비고: 나"]);
    lo.clearLeft(); // 닫았다: 돌아가도 다시 채우지 않는다
    expect(lo.hasLeft("b")).toBe(false);
  });
});

describe("저장됐는지 모르는 채로 새로고침", () => {
  it("줄 저장의 답을 기다리는 동안과 답이 끊긴 뒤에는 모르는 것으로 본다. 답을 받거나 다른 화면으로 옮겨 가면 푼다", async () => {
    const { asking, unsure } = await import("@/components/FormKeeper");
    expect(unsure()).toBe(false);
    let answer = (_: string) => {};
    const one = asking(() => new Promise<string>((go) => (answer = go)), "line:1");
    expect(unsure()).toBe(true);
    answer("됨");
    expect([await one, unsure()]).toEqual(["됨", false]);
    await expect(asking(() => Promise.reject(new Error("Failed to fetch")), "line:1")).rejects.toThrow("Failed to fetch");
    expect(unsure()).toBe(true);
    await asking(async () => "다시 눌러 됨", "line:1");
    expect(unsure()).toBe(false);
    await expect(asking(() => Promise.reject(Object.assign(new Error("x"), { digest: "NEXT_REDIRECT;replace;/login;307;" })), "line:1")).rejects.toThrow();
    expect(unsure()).toBe(false);
  });
  it("끊긴 저장은 바로 그 일의 답이 와야 풀린다: 다른 줄이 저장됐다고 앞 줄도 된 것으로 보지 않는다", async () => {
    const { asking, unsure } = await import("@/components/FormKeeper");
    const fail = (job: string) => expect(asking(() => Promise.reject(new Error("Failed to fetch")), job)).rejects.toThrow();
    await fail("line:1");
    await asking(async () => "됨", "line:2");
    expect(unsure()).toBe(true);
    await fail("line:2");
    await asking(async () => "됨", "line:1");
    expect(unsure()).toBe(true);
    await asking(async () => "됨", "line:2");
    expect(unsure()).toBe(false);
  });
  it("보낸 폼은 보낸 때의 내용과 표로, 함께 적던 것은 지금 내용으로 넘긴다. 폼을 보내지 않는 저장도 모두 asking 을 거친다", () => {
    const fk = src("components/FormKeeper.tsx");
    expect(fk).toMatch(/unsure = \(\) => waiting \|\| asked > 0 \|\| cuts\.size > 0/);
    expect(fk).toMatch(/const p = pack\(waiting && sentRec\?\.path !== "\/login" \? sentRec : null\);\s*return !!p && store\(KEY, \{ \.\.\.p, retry: true \}\) && \(old \|\| !cuts\.size\);/);
    expect(fk).toMatch(/lastSent = sentRec = null;\s*waiting = false;/); // 답을 받아 화면이 바뀌면 푼다
    expect(fk).toMatch(/if \(moved\) cuts\.clear\(\);/); // 끊긴 줄은 그 화면을 떠날 때 잊는다
    expect(src("components/RowToasts.tsx")).toMatch(/r = await asking\(act, o\.job\);/);
    expect(src("components/useAsk.ts")).toMatch(/await asking\(\(\) => action\(fd\), kind\)/);
    expect(src("components/NewLineRows.tsx")).toMatch(/once: /); // 새 항목은 표까지 넘긴다(두 번 등록은 tests/item-once 가 본다)
  });
});

describe("오류 화면의 「다시 채워집니다」", () => {
  it("이 화면에서 적던 것이 창에 정말 적혔을 때만 그렇게 말한다(저장 공간이 막힌 브라우저면 아니다)", async () => {
    const { keptForm, markRetry } = await import("@/components/FormKeeper");
    expect(keptForm()).toBe(false);
    box.p8keep = JSON.stringify(pack());
    markRetry();
    expect(JSON.parse(box.p8keep)).toMatchObject({ retry: true, who: "10" });
    expect(keptForm()).toBe(true);
    vi.stubGlobal("location", { pathname: "/projects" });
    expect(keptForm()).toBe(false);
    vi.stubGlobal("location", { pathname: PAGE });
    full = true;
    expect(keptForm()).toBe(false);
  });
});

describe("페이먼트 표의 새 항목", () => {
  it("되살린 것과 더 적은 것을 합쳐 한도를 넘어도 잘라 버리지 않는다. 표는 그대로 두고 자리만 새로 만든다", () => {
    const s = src("components/NewLineRows.tsx");
    expect(s).toMatch(/const list = \[\.\.\.back, \.\.\.more\];/);
    expect(s).not.toMatch(/\.slice\(0, MAX\)/);
  });
  it("표의 폼(「일괄 저장」)에 보이는 칸은 표 안에만 있다: 여기 칸을 더하면 FormKeeper 와 표 부품이 함께 채운다", () => {
    const page = src("app/(app)/projects/[id]/lines/page.tsx");
    const at = page.indexOf('<ActionForm id="bulk"');
    const form = page.slice(at, page.indexOf("</ActionForm>", at));
    expect(at).toBeGreaterThan(0);
    expect([...form.matchAll(/<(input|select|textarea)\b[^>]*>/g)].filter((m) => !m[0].includes('type="hidden"'))).toEqual([]);
    expect(form).toContain("<Once />");
  });
  it("승인으로 잠기기 전에 적은 보통 항목은 잠긴 뒤에도 조정 항목으로 저절로 바뀌지 않는다(5차 검토 21)", () => {
    expect(src("components/NewLineRows.tsx")).toContain("adjust={{ fixed: adjustOnly && !!kept.fixed }}");
    expect(src("components/NewLineRows.tsx")).toMatch(/init \?\? \{ v: \{ \.\.\.BLANK, adj: adjustOnly \}, once: uuid\(\), fixed: adjustOnly \}/);
  });
  it("수량·일수만 적은 줄을 사전견적도 말없이 빼지 않는다: 페이먼트 표와 같은 규칙(lineMerge.newLineTouched)", () => {
    const a = src("app/(app)/projects/lineActions.ts");
    expect(a.slice(a.indexOf("export async function addQuoteLines"), a.indexOf("async function boundNote"))).toMatch(/if \(!newTouched\(raw\)\) continue;/);
  });
});
