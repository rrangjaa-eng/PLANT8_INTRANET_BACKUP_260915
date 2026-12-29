/**
 * 되채우기(FormKeeper)를 실제로 돌려 본다: 주소가 먼저 바뀌고 폼이 늦게 서는 화면, 답을 못 받은 등록, 화면을 그대로 둔 채 지나는 기한.
 * 브라우저가 없으므로 폼·칸·화면 변화 알림을 여기서 흉내 낸다. 훅은 runHooks 가 돌린다.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ path: "", query: "" }));
/** 부품이 쓰는 훅과 같은 벌의 도우미 (시험마다 모듈을 새로 읽는다) */
const run = vi.hoisted(() => ({}) as typeof import("./runHooks"));
vi.mock("react", async (real) => {
  Object.assign(run, await import("./runHooks"));
  return { ...(await real<typeof import("react")>()), ...run.hooks };
});
vi.mock("next/navigation", () => ({ usePathname: () => at.path, useSearchParams: () => new URLSearchParams(at.query) }));

const HOURS = 60 * 60 * 1000;
class Node_ extends EventTarget {
  dataset: Record<string, string> = {};
  attr: Record<string, string> = {};
  isConnected = true;
  childNodes = [];
  getAttribute(k: string) { return this.attr[k] ?? null; }
  hasAttribute(k: string) { return k in this.attr; }
  closest(_: string): unknown { return null; }
  getClientRects() { return [1]; }
  setAttribute(k: string, v: string) { this.attr[k] = v; }
  removeAttribute(k: string) { delete this.attr[k]; }
  /** 칸 아래에 붙은 말(겹침 표시) */
  under: Note[] = [];
  insertAdjacentElement(_: string, n: Note) { this.under.push(n); n.at = this; }
  matches() { return false; }
}
class Note extends Node_ {
  at?: Node_;
  className = "";
  id = "";
  textContent = "";
  append(...x: (string | Note)[]) { for (const t of x) if (typeof t === "string") this.textContent += t; }
  remove() { if (this.at) this.at.under = this.at.under.filter((n) => n !== this); }
}
class Input extends Node_ {
  form: Form | null = null;
  labels = [];
  title = "";
  #v: string;
  constructor(public name: string, value: string, public type = "text") { super(); this.#v = value; this.defaultValue = value; this.attr["aria-label"] = name; }
  defaultValue: string;
  get value() { return this.#v; }
  set value(v: string) { this.#v = v; }
}
class Other {}
class Form extends Node_ {
  elements: Input[] & { namedItem: (n: string) => Input | null };
  constructor(keep: string, ...els: Input[]) {
    super();
    this.dataset.keep = keep;
    this.elements = Object.assign(els, { namedItem: (n: string) => els.find((e) => e.name === n) ?? null });
    for (const e of els) e.form = this;
  }
  get(n: string) { return this.elements.namedItem(n)!.value; }
  /** 그 칸의 겹침 표시 */
  clash(n: string) { return this.elements.namedItem(n)!.under.map((x) => x.textContent.trim()).join(); }
}

/** node 의 EventTarget 은 removeEventListener(…, true) 를 capture 로 읽지 않아, 떠난 화면의 듣기가 남는다. 브라우저처럼 떼게 한다 */
class Target extends EventTarget {
  removeEventListener(type: string, f: EventListenerOrEventListenerObject | null, o?: boolean | EventListenerOptions) { super.removeEventListener(type, f, typeof o === "boolean" ? { capture: o } : o); }
}

let forms: Form[], box: Record<string, string>, frames: Map<number, () => void>, watch: Set<() => void>, stands: boolean, who: string, doc: EventTarget;
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  [forms, box, frames, watch, stands] = [[], {}, new Map(), new Set(), true];
  who = "10";
  let n = 0;
  vi.stubGlobal("window", Object.assign(new Target(), { name: "", CustomEvent }));
  vi.stubGlobal("location", { get pathname() { return at.path; }, get search() { return at.query && `?${at.query}`; } });
  doc = Object.assign(new Target(), {
    title: "시험 화면", body: {}, documentElement: { hasAttribute: () => false, toggleAttribute: () => {} }, getElementById: () => null, createElement: () => new Note(),
    querySelector: (s: string) => (s.includes("data-oops") ? null : s.includes("#main") ? (stands ? {} : null) : { dataset: { who } }),
    querySelectorAll: () => forms.filter((f) => f.dataset.busy),
  });
  Object.defineProperty(doc, "forms", { get: () => forms });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => box[k] ?? null, setItem: (k: string, v: string) => void (box[k] = v), removeItem: (k: string) => void delete box[k] });
  vi.stubGlobal("requestAnimationFrame", (f: () => void) => { frames.set(++n, f); return n; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => void frames.delete(id));
  vi.stubGlobal("MutationObserver", class { constructor(public f: () => void) {} observe() { watch.add(this.f); } disconnect() { watch.delete(this.f); } });
  for (const [k, c] of Object.entries({ HTMLInputElement: Input, HTMLSelectElement: Other, HTMLTextAreaElement: Other, HTMLButtonElement: Other, HTMLFormElement: Form })) vi.stubGlobal(k, c);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** 화면이 다 그려질 때까지 */
const paint = async () => { for (let i = 0; i < 6; i++) { await Promise.resolve(); const now = [...frames.values()]; frames.clear(); now.forEach((f) => f()); } };
const show = async (...next: Form[]) => { forms.forEach((f) => (f.isConnected = next.includes(f))); forms = next; [...watch].forEach((f) => f()); await paint(); };
async function start(path: string, query: string, ...first: Form[]) {
  Object.assign(at, { path, query });
  forms = first;
  const { FormKeeper } = await import("@/components/FormKeeper");
  const { leftNow } = await import("@/components/leftOver");
  const on = run.mount(FormKeeper, {});
  await paint();
  return {
    left: () => leftNow().map((x) => `${x.why}|${x.text}`),
    go: async (p: string, q: string) => { Object.assign(at, { path: p, query: q }); on.update({}); await paint(); },
    /** 사람이 적고 저장을 누른다 */
    send: async (f: Form) => { window.dispatchEvent(submitOf(f)); await paint(); },
    type: async (f: Form, name: string, v: string) => { f.elements.namedItem(name)!.value = v; window.dispatchEvent(new CustomEvent("p8:edited", { detail: f })); await paint(); },
    leave: on.unmount,
  };
}
const submitOf = (f: Form) => { const e = new Event("submit", { cancelable: true }); Object.defineProperty(e, "target", { value: f }); return e; };

describe("주소가 먼저 바뀌고 폼이 늦게 서는 화면 (삼-01)", () => {
  const due = (v = "") => new Form("bulk-due", new Input("due", v));
  it("주소 조건만 달라졌으면 폼이 선 뒤에 채우고, 고칠 수 없다고 하지 않는다", async () => {
    const f = due(), a = await start("/payments", "", f);
    await a.type(f, "due", "2027-01-05");
    await a.send(f);
    stands = false;
    forms = [];
    f.isConnected = false;
    await a.go("/payments", "page=1&error=x");
    expect(a.left()).toEqual([]);
    stands = true;
    const next = due();
    await show(next);
    expect([next.get("due"), a.left()]).toEqual(["2027-01-05", []]);
    a.leave();
  });
  it("화면이 다 서도 그 폼이 없으면 적던 것을 글로 남긴다", async () => {
    const f = due(), a = await start("/payments", "", f);
    await a.type(f, "due", "2027-01-05");
    await a.send(f);
    await show();
    await a.go("/payments", "page=1&error=x");
    expect(a.left()).toEqual(["form|due: 2027-01-05"]);
    a.leave();
  });
  it("정하기 전에 화면이 또 바뀌어도 적던 것을 잃지 않는다", async () => {
    const f = due(), a = await start("/payments", "", f);
    await a.type(f, "due", "2027-01-05");
    await a.send(f);
    stands = false;
    await show();
    await a.go("/payments", "page=1&error=x");
    stands = true;
    await a.go("/projects", "error=x");
    expect(a.left()).toEqual(["form|due: 2027-01-05"]);
    a.leave();
  });
  it("다른 조건의 화면에 두고 온 것은 돌아온 화면의 폼이 늦게 서도 채운다", async () => {
    const f = due(), a = await start("/partners", "new=1", f);
    await a.type(f, "due", "가");
    await a.go("/partners", "edit=5");
    await show();
    expect(a.left()).toEqual(["away|[시험 화면] due: 가"]);
    await a.go("/partners", "new=1");
    const next = due();
    await show(next);
    expect([next.get("due"), a.left()]).toEqual(["가", []]);
    a.leave();
  });
});

describe("답을 못 받은 등록 (삼-03)", () => {
  const T = "a".repeat(36);
  const bill = (date: string, once: string, memo = "") => new Form("bill-new:", new Input("_once", once, "hidden"), new Input("issue_date", date, "date"), new Input("memo", memo));
  /** 12월 28일에 손대지 않은 날짜로 보낸 뒤, 29일에 다시 연 화면 */
  async function retry(query: string) {
    const f = bill("2026-12-28", T), a = await start("/reserve/new", "", f);
    await a.type(f, "memo", "메모");
    await a.send(f);
    if (!query) (await import("@/components/FormKeeper")).markRetry();
    const next = bill("2026-12-29", "새 표");
    if (query) { await show(next); await a.go("/reserve/new", query); return { a, next }; }
    a.leave();
    vi.resetModules(); // 화면을 통째로 새로 읽었다
    return { a: await start("/reserve/new", "", next), next };
  }
  it("손대지 않은 날짜도 처음 보낸 값으로 되돌려, 그대로 다시 누르면 같은 내용이다", async () => {
    for (const q of ["", "error=끊김", "error=다름&again=1"]) {
      vi.stubGlobal("window", Object.assign(window, { confirm: () => false }));
      const { a, next } = await retry(q);
      expect([next.get("issue_date"), next.get("memo"), next.get("_once")], q).toEqual(["2026-12-28", "메모", T]);
      // 옛 값이 들어간 것을 말없이 두지 않는다. 사람이 적은 칸과 달라지지 않은 칸에는 붙지 않는다(사-03)
      expect([next.clash("issue_date"), next.clash("memo")], q).toEqual(["새로 불러온 값: 2026.12.29", ""]);
      a.leave();
      vi.resetModules();
      box = {};
    }
  });
  it("저장된 것이 없다고 확인되면(free) 손대지 않은 칸은 새 기본값을 받는다", async () => {
    const { a, next } = await retry("error=거절&free=1");
    expect([next.get("issue_date"), next.get("memo")]).toEqual(["2026-12-29", "메모"]);
    a.leave();
  });
  it("되채운 것을 다시 보내 저장된 것이 없다고 확인되면, 손대지 않은 칸은 새 기본값을 받고 사람이 고친 칸은 남는다(사-12)", async () => {
    for (const typed of [false, true]) for (const same of [false, true]) {
      const { a, next } = await retry("");
      if (typed) await a.type(next, "issue_date", "2026-12-20");
      await a.send(next);
      const last = same ? next : bill("2026-12-29", "또 새 표"); // 폼이 그대로 남은 화면과 새로 선 화면
      await show(last);
      await a.go("/reserve/new", "error=거절&free=1");
      expect([last.get("issue_date"), last.get("memo"), last.clash("issue_date")], `${typed} ${same}`).toEqual([typed ? "2026-12-20" : "2026-12-29", "메모", typed ? "새로 불러온 값: 2026.12.29" : ""]);
      a.leave();
      vi.resetModules();
      box = {};
    }
  });
  it("되채운 것을 다시 보내도 확인되지 않으면(free 없음) 보낸 값과 겹침 표시가 그대로다(사-04)", async () => {
    const { a, next } = await retry("");
    await a.send(next);
    await a.go("/reserve/new", "error=끊김");
    expect([next.get("issue_date"), next.clash("issue_date"), next.get("_once")]).toEqual(["2026-12-28", "새로 불러온 값: 2026.12.29", T]);
    a.leave();
  });
  it("다시 채운 뒤 다른 화면에 두고 왔다 와도 보낸 값이다", async () => {
    const { a } = await retry("");
    await a.go("/reserve/new", "asset=5");
    await show();
    await a.go("/reserve/new", "");
    const next = bill("2026-12-30", "또 새 표");
    await show(next);
    expect([next.get("issue_date"), next.get("_once")]).toEqual(["2026-12-28", T]);
    a.leave();
  });
});

describe("누가 적었는지 모르는 옛 화면의 보관 (오-08)", () => {
  /** 사람(who)·판(fmt)·글(texts)을 적지 않던 화면이 남긴 꼴 */
  const old = (x: object = {}) => JSON.stringify({ path: "/reserve/new", idx: 0, sig: "memo", fields: [["memo", 0, "비밀 글", null]], at: Date.now(), retry: true, ...x });
  const memo = () => new Form("reserve-new", new Input("memo", ""));
  const open = async (kept: string, path = "/reserve/new", query = "") => {
    vi.resetModules();
    box = { p8keep: kept };
    const f = memo(), a = await start(path, query, f);
    const seen = [a.left(), f.get("memo"), box.p8keep];
    a.leave();
    return seen;
  };
  it("적던 화면으로 돌아오면 채우지 않고 내용 없이 다시 채우지 못했다고만 알린다", async () => {
    for (const [kept, q] of [[old(), ""], [old({ retry: undefined, viaLogin: true }), ""], [old({ retry: undefined }), "error=거절"], [old({ fmt: 8, texts: ["비고: 비밀 글"], main: null, others: [] }), ""]]) {
      const [left, now, box] = await open(kept, undefined, q);
      expect(left, kept).toEqual([expect.stringMatching(/^old\|적던 내용은 남아 있지 않습니다/)]);
      expect(JSON.stringify(left)).not.toContain("비밀 글");
      expect([now, box]).toEqual(["", undefined]);
    }
  });
  it("다른 사람이 적던 것, 다른 화면, 되채울 일이 없는 화면에는 뜨지 않는다", async () => {
    const nothing = [[], "", undefined];
    expect(await open(old({ who: "11" }))).toEqual(nothing);
    expect(await open(old(), "/projects")).toEqual(nothing);
    expect(await open(old({ retry: undefined }))).toEqual(nothing);
    expect(await open(old(), undefined, "msg=저장")).toEqual(nothing);
    expect((await open(old(), "/login", "next=/reserve/new"))[0]).toEqual([]);
  });
});

describe("다시 채우는 기한 (삼-08)", () => {
  it("화면을 그대로 두어도 두 시간이 지나면 「다시 열면 채웁니다」를 거둔다", async () => {
    const x = new Form("x", new Input("memo", "")), a = await start("/a", "", x);
    await a.type(x, "memo", "가");
    await a.go("/a", "edit=5");
    await show();
    expect(a.left()[0]).toMatch(/^away\|/);
    vi.advanceTimersByTime(2 * HOURS - 1000);
    expect(a.left()[0]).toMatch(/^away\|/);
    vi.advanceTimersByTime(3000);
    expect(a.left()[0]).toMatch(/^old\|/);
    a.leave();
  });
  it("잠들었던 기기는 창으로 돌아온 때 본다. 오류 화면의 약속에도 기한을 적는다", async () => {
    const x = new Form("x", new Input("memo", "")), a = await start("/a", "", x);
    await a.type(x, "memo", "가");
    await a.go("/a", "edit=5");
    await show();
    vi.setSystemTime(Date.now() + 3 * HOURS); // 시계만 가고 setTimeout 은 돌지 않았다
    expect(a.left()[0]).toMatch(/^away\|/);
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(a.left()[0]).toMatch(/^old\|/);
    expect(readFileSync("src/components/OopsBody.tsx", "utf8")).toContain("두 시간 안에 화면이 돌아오면 적던 내용이 다시 채워집니다");
    a.leave();
  });
});

describe("저장하고 돌아와도 고른 것이 남는다(불편-1~3)", () => {
  class Box_ extends Input {
    checked = false;
    constructor(name: string, value: string, of?: string) { super(name, value, "checkbox"); if (of !== undefined) this.dataset.of = of; }
  }
  /** 실행가 표의 고르기 칸. of: 저장된 업체·실행가의 지문(linePick) */
  class Line extends Box_ {
    constructor(n: string, of = "가") { super("line", n, of); this.attr = { "aria-label": `항목${n} 선택` }; }
  }
  const on = (f: Form) => f.elements.filter((x) => (x as Box_).checked).map((x) => x.value).join();
  const tick = async (f: Form, ...v: string[]) => {
    f.elements.forEach((x) => { if (v.includes(x.value)) (x as Box_).checked = true; });
    const e = new Event("change"); Object.defineProperty(e, "target", { value: f }); window.dispatchEvent(e);
    window.dispatchEvent(new CustomEvent("p8:edited", { detail: f }));
    await paint();
  };
  const group = (...nums: (string | Line)[]) => { const f = new Form("", ...nums.map((n) => (typeof n === "string" ? new Line(n) : n))); delete f.dataset.keep; Object.assign(f, { id: "group", method: "get", classList: { contains: () => false } }); f.attr = { id: "group", method: "get" }; return f; };
  const bulk = () => new Form("bulk", new Input("remark", ""));
  /** 실행가 화면에서 둘을 고르고 일괄 저장한 뒤 새로 선 화면 */
  async function saved(next: Form, path = "/projects/1/lines") {
    const g = group("1", "2", "3"), f = bulk(), a = await start("/projects/1/lines", "", g, f);
    await tick(g, "1", "3");
    await a.send(f);
    await show();
    await a.go(path, "msg=ok");
    await show(next, bulk());
    return a;
  }
  it("그룹페이먼트로 묶으려고 고른 항목은 화면이 새로 서도 다시 고르고, 합계를 다시 세게 알린다", async () => {
    const next = group("1", "2", "3");
    let told = 0;
    next.addEventListener("change", () => told++);
    const a = await saved(next);
    expect([on(next), told]).toEqual(["1,3", 1]);
    a.leave();
  });
  it("그 사이 없어진 항목은 빠지고 다른 항목을 고르지 않는다", async () => {
    const next = group("2", "3", "4"), a = await saved(next);
    expect(on(next)).toBe("3");
    a.leave();
  });
  it("다른 프로젝트로 옮기면 고른 것을 잊는다", async () => {
    const next = group("1", "2", "3"), a = await saved(next, "/projects/2/lines");
    expect(on(next)).toBe("");
    a.leave();
  });
  /** 1·2·3 을 고르고 일괄 저장(답의 own)한 뒤 새로 선 화면 */
  async function mixed(own: string, ...next: Line[]) {
    const g = group("1", "2", "3"), f = bulk(), a = await start("/projects/1/lines", "", g, f), n = group(...next);
    await tick(g, "1", "2", "3");
    await a.send(f);
    await show();
    await a.go("/projects/1/lines", `msg=ok&own=${own}`);
    await show(n, bulk());
    const seen = [on(n), a.left()];
    a.leave();
    return seen;
  }
  it("남이 업체·실행가를 바꾼 항목은 고르지 않고 알린다. 이 저장으로 바뀌었다고 서버가 답한 항목은 그대로 고른다", async () => {
    expect(await mixed("line=2~가~나", new Line("1", "다"), new Line("2", "나"), new Line("3"))).toEqual(["2,3", ["base|항목1 선택: 체크함"]]);
  });
  it("내가 적던 값과 같게 남이 바꿨어도 서버가 내 저장이라고 답하지 않으면 고르지 않는다. 내 저장 뒤 남이 또 바꾼 것도 같다", async () => {
    expect(await mixed("", new Line("1"), new Line("2", "나"), new Line("3"))).toEqual(["1,3", ["base|항목2 선택: 체크함"]]);
    vi.resetModules();
    box = {};
    expect(await mixed("line=2~가~나", new Line("1"), new Line("2", "다"), new Line("3"))).toEqual(["1,3", ["base|항목2 선택: 체크함"]]);
  });
  it("줄만 새로 읽혀(폼은 그대로) 남이 바꾼 항목이 새 값으로 바뀌면 바로 풀고 알린다. 이어서 일괄 저장해도 되살리지 않는다", async () => {
    const g = group("1", "2"), f = bulk(), a = await start("/projects/1/lines", "", g, f), next = group(new Line("1", "다"), "2");
    await tick(g, "1", "2");
    g.elements[0] = Object.assign(new Line("1", "다"), { form: g }); // 줄 하나를 「수정」한 뒤 새로 읽혔다: 본 것이 바뀐 칸은 새 칸이 된다
    await show(g, f);
    expect([on(g), a.left()]).toEqual(["2", ["base|항목1 선택: 체크함"]]);
    await a.send(f);
    await show();
    await a.go("/projects/1/lines", "msg=ok");
    await show(next, bulk());
    expect(on(next)).toBe("2");
    a.leave();
  });
  it("줄 「수정」으로 내가 바꾼 항목은 새로 읽히기 전에 화면이 움직여도(결과 안내) 고른 채로 두고, 새로 읽혀도 둔다. 그 뒤 남이 되돌렸다 다시 바꾼 것은 푼다", async () => {
    const g = group("1", "2"), a = await start("/projects/1/lines", "", g), put = async (of: string) => { g.elements[0] = Object.assign(new Line("1", of), { form: g }); await show(g); };
    await tick(g, "1", "2");
    (await import("@/components/FormKeeper")).tellOwn("line=1~가~나");
    await show(g);
    expect([on(g), a.left()]).toEqual(["1,2", []]);
    await put("나");
    window.dispatchEvent(new Event("p8:ownseen"));
    expect([on(g), a.left()]).toEqual(["1,2", []]);
    await put("가");
    expect([on(g), a.left()]).toEqual(["2", ["base|항목1 선택: 체크함"]]);
    a.leave();
  });
  it("줄 「수정」 뒤 새로 읽기 전에 남이 되돌렸으면, 나중에 남이 같은 값으로 바꾼 것을 내 것으로 보지 않는다", async () => {
    const g = group("1"), a = await start("/projects/1/lines", "", g);
    await tick(g, "1");
    (await import("@/components/FormKeeper")).tellOwn("line=1~가~나");
    await show(g);
    window.dispatchEvent(new Event("p8:ownseen"));
    g.elements[0] = Object.assign(new Line("1", "나"), { form: g });
    await show(g);
    expect(on(g)).toBe("");
    a.leave();
  });
  it("없어진 항목은 알린다. 내가 페이먼트로 올렸거나 검색 조건을 바꿔 숨긴 것은 알리지 않는다", async () => {
    for (const [how, left] of [["", ["gone|항목1 선택: 체크함"]], ["group", ["gone|항목1 선택: 체크함"]], ["made", []], ["find", []]] as const) {
      const g = group("1", "2"), a = await start("/projects/1/lines", "", g), next = group("2");
      await tick(g, "1", "2");
      if (how === "group") { const e = new Event("submit"); Object.defineProperty(e, "target", { value: g }); window.dispatchEvent(e); } // 창만 열었다(거절됐거나 저장하지 않고 닫았다)
      if (how === "made") (await import("@/components/FormKeeper")).tellOwn("line=1~가~");
      if (how === "find") await a.go("/projects/1/lines", "q=가");
      await show(next);
      expect([on(next), a.left()], how).toEqual(["2", left]);
      a.leave();
      vi.resetModules();
      box = {};
    }
  });
  it("다른 직원으로 바뀌면 앞 직원이 고른 것·못 채운 안내·적던 것을 모두 버리고 문서를 새로 연다. 처음 열 때와 같은 직원이면 그대로 둔다", async () => {
    let opened = 0;
    Object.defineProperty(location, "reload", { value: () => void opened++ });
    const g = group("1", "2"), l = new Form("due-many", new Box_("pick", "7", "가")), a = await start("/projects/1/lines", "", g, l);
    const { useOwner } = await import("@/components/DataEpoch"), { isDirty, markDirty } = await import("@/components/dirtyForms");
    const Page = ({ of }: { of: string }) => (useOwner(of), null);
    const page = run.mount(Page, { of: "10" });
    await tick(g, "1", "2");
    await tick(l, "7");
    markDirty(l as never);
    await show(group("2"), l);
    page.update({ of: "10" });
    expect([opened, a.left()]).toEqual([0, ["gone|항목1 선택: 체크함"]]);
    who = "11";
    page.update({ of: "11" });
    expect([opened, a.left(), isDirty()]).toEqual([1, [], false]);
    const g2 = group("1", "2"), l2 = new Form("due-many", new Box_("pick", "7", "가")); // 새로 열리기 전에 화면이 또 바뀌어도 되살리지 않는다
    await show(g2, l2);
    expect([on(g2), on(l2)]).toEqual(["", ""]);
    a.leave();
  });

  const list = (a: string, b = "05") => new Form("due-many", new Box_("pick", "7", `1/2027-01-${a}`), new Box_("pick", "8", `1/2027-01-${b}`));
  const one = (d: string, n = "7") => new Form(`due-${n}`, new Input("num", n, "hidden"), new Input("_due_seen", `1/2027-01-${d}`, "hidden"), new Input("due_date", `2027-01-${d}`, "date"));
  /** 서버의 답: n 의 날짜가 a 에서 b 로 바뀌었다 */
  const own = (a: string, b: string, n = "7") => `msg=ok&own=${encodeURIComponent(`pick=${n}~1/2027-01-${a}~1/2027-01-${b}`)}`;
  type Page = Awaited<ReturnType<typeof start>>;
  /** f 의 날짜를 저장하고 새 화면(next)이 선다 */
  const save = async (a: Page, f: Form, d: string, flash: string, ...next: Form[]) => {
    await a.type(f, "due_date", `2027-01-${d}`);
    await a.send(f);
    await show();
    await a.go("/payments", flash);
    await show(...next);
    await a.go("/payments", ""); // 안내를 주소에서 뗀다
  };
  it("페이먼트 목록: 내가 지급예정일을 바꾼 건은 이어서 두 번 바꿔도 고른 채로 두고, 남이 바꾼 건은 풀고 알린다", async () => {
    const l = list("05"), f = one("05"), a = await start("/payments", "", l, f);
    await tick(l, "7", "8");
    const l2 = list("09", "06"), f2 = one("09"), l3 = list("12", "06");
    await save(a, f, "09", own("05", "09"), l2, f2);
    expect(on(l2)).toBe("7");
    expect(a.left().join()).toMatch(/pick/);
    await save(a, f2, "12", own("09", "12"), l3, one("12"));
    expect(on(l3)).toBe("7");
    a.leave();
  });
  it("남이 먼저 같은 날짜로 저장해 바뀐 것이 없으면(own 없음) 풀고 알린다", async () => {
    const l = list("05"), f = one("05"), a = await start("/payments", "", l, f), l2 = list("09");
    await tick(l, "7", "8");
    await save(a, f, "09", "msg=그대로", l2, one("09"));
    expect(on(l2)).toBe("8");
    a.leave();
  });
  it("앞서 내가 바꾼 기록이 남아, 나중에 남이 같은 날짜로 바꾼 것까지 내 것으로 보지 않는다", async () => {
    const l = list("05"), f = one("05"), a = await start("/payments", "", l, f);
    await tick(l, "7");
    const l2 = list("09"), other = one("05", "8");
    await save(a, f, "09", own("05", "09"), l2, other);
    const l3 = list("05"), other2 = one("06", "8"); // 남이 5일로 되돌렸다
    await save(a, other, "06", own("05", "06", "8"), l3, other2);
    expect(on(l3)).toBe("");
    await tick(l3, "7");
    const l4 = list("09"); // 남이 다시 9일로 바꿨다
    await save(a, other2, "07", own("06", "07", "8"), l4, one("07", "8"));
    expect(on(l4)).toBe("");
    a.leave();
  });
  it("팝업에서 저장하면 같은 직원의 알림만 받는다", async () => {
    for (const from of ["10", "11"]) {
      const l = list("05"), a = await start("/payments", "", l), l2 = list("09");
      await tick(l, "7");
      window.dispatchEvent(new CustomEvent("p8:owndue", { detail: JSON.stringify({ who: from, x: [{ box: "pick=7", from: "1/2027-01-05", to: "1/2027-01-09" }] }) }));
      await tick(l, "8"); // 새로 읽히기 전에 다른 건을 더 골라도 앞의 것이 풀리지 않는다
      await show(l2);
      window.dispatchEvent(new Event("p8:ownseen"));
      expect(on(l2), from).toBe(from === "10" ? "7,8" : "8");
      a.leave();
      vi.resetModules();
      box = {};
    }
  });
  it("팝업 둘에서 잇따라 저장해 한꺼번에 새로 읽혀도 둘 다 고른 채로 둔다. 같은 건을 두 번 바꾼 것도 같다", async () => {
    const l = list("05"), a = await start("/payments", "", l), l2 = list("12", "08");
    await tick(l, "7", "8");
    for (const [n, from, to] of [["7", "05", "09"], ["8", "05", "08"], ["7", "09", "12"]])
      window.dispatchEvent(new CustomEvent("p8:owndue", { detail: JSON.stringify({ who: "10", x: [{ box: `pick=${n}`, from: `1/2027-01-${from}`, to: `1/2027-01-${to}` }] }) }));
    await show(l2);
    window.dispatchEvent(new Event("p8:ownseen"));
    expect([on(l2), a.left()]).toEqual(["7,8", []]);
    a.leave();
  });
  it("팝업에서 저장한 날짜를 남이 되돌린 뒤 다시 바꾸면 고른 것을 되살리지 않는다: 팝업의 알림은 그때 한 번 새로 읽는 데만 쓴다", async () => {
    const l = list("05"), a = await start("/payments", "", l), l2 = list("09");
    await tick(l, "7");
    window.dispatchEvent(new CustomEvent("p8:owndue", { detail: JSON.stringify({ who: "10", x: [{ box: "pick=7", from: "1/2027-01-05", to: "1/2027-01-09" }] }) }));
    await show(l); // 남이 5일로 되돌려, 새로 읽어도 화면이 그대로다
    window.dispatchEvent(new Event("p8:ownseen"));
    expect(on(l)).toBe("7");
    await show(l2); // 남이 9일로 바꿨다
    expect(on(l2)).toBe("");
    a.leave();
  });
});
