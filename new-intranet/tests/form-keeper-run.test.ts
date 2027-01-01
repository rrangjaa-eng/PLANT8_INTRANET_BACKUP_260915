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
  focus() {}
  childNodes = [];
  getAttribute(k: string) { return this.attr[k] ?? null; }
  hasAttribute(k: string) { return k in this.attr; }
  closest(_: string): unknown { return null; }
  getClientRects() { return [1]; }
  getBoundingClientRect() { return { top: 0 }; }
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
  kids: Note[] = [];
  append(...x: (string | Note)[]) { for (const t of x) if (typeof t === "string") this.textContent += t; else this.kids.push(t); }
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

let forms: Form[], box: Record<string, string>, frames: Map<number, () => void>, watch: Set<() => void>, stands: boolean, doc: EventTarget;
beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  [forms, box, frames, watch, stands] = [[], {}, new Map(), new Set(), true];
  let n = 0;
  vi.stubGlobal("window", Object.assign(new Target(), { name: "" }));
  vi.stubGlobal("CSS", { escape: (s: string) => s });
  vi.stubGlobal("scrollY", 0);
  vi.stubGlobal("innerHeight", 800);
  vi.stubGlobal("scrollTo", () => {});
  vi.stubGlobal("location", { hash: "", get pathname() { return at.path; }, get search() { return at.query && `?${at.query}`; } });
  doc = Object.assign(new Target(), {
    title: "시험 화면", body: {}, documentElement: { hasAttribute: () => false, toggleAttribute: () => {} }, getElementById: () => null, createElement: () => new Note(),
    querySelector: (s: string) => (s.includes("data-oops") ? null : s.includes("#main") ? (stands ? {} : null) : { dataset: { who: "10" } }),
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

describe("지운 자료에 적던 것 (12-30)", () => {
  const edit = () => { const f = new Form("cal-edit", new Input("title", "답사")); f.dataset.item = "cal:7"; return f; };
  const del = (drops: string) => { const f = new Form("cal-del"); f.dataset.drops = drops; return f; };
  /** 고치던 채로 삭제를 누르고, 그 폼이 없어진 화면으로 돌아왔다 */
  async function gone(drops: string) {
    const f = edit(), d = del(drops), a = await start("/inbox", "tab=cal&open=7", f, d);
    await a.type(f, "title", "적던 제목");
    await a.send(d);
    await show();
    await a.go("/inbox", "tab=cal&msg=삭제했습니다.");
    await paint();
    const left = a.left();
    a.leave();
    return left;
  }
  it("내가 지운 자료의 수정 폼이면 알리지 않고, 다른 자료를 지운 것이면 알린다", async () => {
    expect(await gone("cal:7")).toEqual([]);
    expect(await gone("cal:8")).toEqual([expect.stringContaining("적던 제목")]);
  });
  it("한 폼에 여러 줄이 든 표는 지운 줄의 글만 잊는다", async () => {
    const row = (n: number, v: string) => { const x = new Input(`memo_${n}`, v); x.closest = (s: string) => (s === "[data-item]" ? { dataset: { item: `ledger:${n}` } } : null); return x; };
    const f = new Form("ledger-all", row(1, ""), row(2, "")), d = del("ledger:1"), a = await start("/ledger", "", f, d);
    await a.type(f, "memo_1", "지울 줄");
    await a.type(f, "memo_2", "남을 줄");
    await a.send(d);
    await show();
    await a.go("/ledger", "msg=제외했습니다.");
    await paint();
    expect(a.left().join()).toContain("남을 줄");
    expect(a.left().join()).not.toContain("지울 줄");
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
  it("「그 값으로」를 누르면 그 값이 들어가고, 칸을 보는 부품에 되채웠을 때와 같은 알림이 간다", async () => {
    const { REFILLED } = await import("@/components/ActionForm");
    const { a, next } = await retry(""), told: unknown[] = [];
    window.addEventListener(REFILLED, (e) => told.push((e as CustomEvent).detail));
    const date = next.elements.namedItem("issue_date")!;
    date.under[0].kids.at(-1)!.dispatchEvent(new Event("click"));
    expect([next.get("issue_date"), next.clash("issue_date"), told.length, told[0] === next]).toEqual(["2026-12-29", "", 1, true]);
    a.leave();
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
      expect(left, kept).toEqual([expect.stringMatching(/^old\|입력하던 내용은 남아 있지 않습니다/)]);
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
    expect(readFileSync("src/components/OopsBody.tsx", "utf8")).toContain("두 시간 안에 화면이 돌아오면 입력하던 내용이 다시 채워집니다");
    a.leave();
  });
});

describe("다른 직원으로 바뀐 화면", () => {
  /** 탭들이 함께 쓰는 저장소. put: 다른 탭이 적고 알린다 */
  const shared = () => {
    const kept: Record<string, string> = {}, went: string[] = [], html: string[] = [];
    vi.stubGlobal("localStorage", { getItem: (k: string) => kept[k] ?? null, setItem: (k: string, v: string) => void (kept[k] = v) });
    Object.assign(location, { origin: "http://h.test", replace: (u: string) => void went.push(decodeURIComponent(u)) });
    Object.assign((doc as unknown as Document).documentElement, { setAttribute: (k: string) => void html.push(k) });
    return { kept, went, html, now: () => JSON.parse(kept["p8:who"]) as { who: string; at: number },
      put: (who: string, at = Date.now()) => { kept["p8:who"] = JSON.stringify({ who, at }); window.dispatchEvent(new Event("storage")); } };
  };
  it("다른 탭에서 다른 직원으로 로그인하면 바로 내용을 가리고 적던 것을 버리고 프로젝트 목록으로 새로 연다(앞 직원이 고른 것이 든 주소로 열지 않는다). 멈춰도 화면의 주인은 그대로다", async () => {
    const t = shared();
    const f = new Form("bulk-due", new Input("due", "")), a = await start("/payments/request", "pro_num=1&line=10&line=11", f);
    const { useOwner } = await import("@/components/DataEpoch"), { isDirty, markDirty } = await import("@/components/dirtyForms"), { leave } = await import("@/components/leftOver");
    const { ownerNow } = await import("@/components/tabStore");
    const page = run.mount(({ of }: { of: string }) => (useOwner(of), null), { of: "10" });
    expect(t.now().who).toBe("10"); // 이 탭도 다른 탭에 알린다
    await a.type(f, "due", "2027-01-05");
    markDirty(f as never);
    leave("x", [{ why: "gone", text: "가" }]);
    t.put("10"); // 같은 직원이 다른 탭을 열었다
    window.dispatchEvent(new Event("focus"));
    expect([t.went, t.html, a.left()]).toEqual([[], [], ["gone|가"]]);
    t.put(""); // 다른 탭에서 로그인 단추를 눌렀다. 누구인지는 화면을 받아야 안다
    expect(t.went).toEqual([]);
    t.put("11");
    expect([t.went, t.html, a.left(), isDirty(), ownerNow()]).toEqual([[expect.stringMatching(/^\/projects\?error=로그인한 직원이 바뀌어/)], ["data-other"], [], false, "10"]);
    const next = new Form("bulk-due", new Input("due", "")); // 새로 열리기 전에 화면이 또 바뀌어도 되살리지 않는다
    await show(next);
    expect(next.get("due")).toBe("");
    t.put("10"); // 새로 여는 것이 멈춘 뒤 앞 직원이 다시 로그인했다: 가려진 채 두지 않는다
    expect(t.went).toHaveLength(2);
    page.unmount();
    t.put("12");
    expect(t.went).toHaveLength(2);
    a.leave();
  });
  it("저장이 거절돼 새 직원의 틀을 받았으면 새로 열고 안내한다. 주소에 있던 앞 직원의 안내는 넘기지 않는다", async () => {
    const t = shared();
    Object.assign(at, { path: "/projects", query: "error=앞 직원의 오류" });
    const { useOwner } = await import("@/components/DataEpoch");
    const page = run.mount(({ of }: { of: string }) => (useOwner(of), null), { of: "10" });
    page.update({ of: "11" });
    expect(t.went).toEqual([expect.stringMatching(/^\/projects\?error=로그인한 직원이 바뀌어.*누른 저장은 받지 않았습니다\.$/)]);
    expect(t.now().who).toBe("10"); // 알리는 것은 새로 연 문서가 한다
    page.unmount();
  });
  it("로그인이 풀린 동안 다른 직원이 다녀갔어도, 같은 직원이 다시 로그인하면 적던 것을 그대로 채운다", async () => {
    const t = shared();
    vi.stubGlobal("performance", { timeOrigin: Date.now() - 1, now: Date.now });
    const f = new Form("memo", new Input("m", "")), a = await start("/payments", "", f);
    const { useOwner } = await import("@/components/DataEpoch");
    const Page = ({ of }: { of: string }) => (useOwner(of), null), page = run.mount(Page, { of: "10" });
    await a.type(f, "m", "적던 글");
    await a.send(f);
    page.unmount();
    const login = new Form("login", new Input("id", ""));
    await a.go("/login", "next=%2Fpayments");
    await show(login);
    vi.setSystemTime(Date.now() + 1000);
    t.put("11"); // 다른 탭에서 로그인했다 나갔다
    vi.setSystemTime(Date.now() + 1000);
    await a.send(login);
    expect(t.now().who).toBe(""); // 다른 탭에 알렸다
    vi.setSystemTime(Date.now() + 1000);
    const again = new Form("memo", new Input("m", ""));
    run.mount(Page, { of: "10" });
    await a.go("/payments", "");
    await show(again);
    expect([t.went, again.get("m"), t.now().who]).toEqual([[], "적던 글", "10"]);
    a.leave();
  });
  it("로그인을 몇 번 틀려도 적은 아이디가 남는다", async () => {
    const login = () => Object.assign(new Form("login", new Input("id", "")), { closest: (s: string) => (s === ".login" ? {} : null) });
    let f = login();
    const a = await start("/login", "", f);
    await a.type(f, "id", "staff");
    for (const _ of [1, 2, 3]) {
      await a.send(f);
      f = login(); // 답이 오면 폼은 새로 선다
      await show(f);
      await a.go("/login", "error=틀림");
      expect(f.get("id")).toBe("staff");
      await a.go("/login", ""); // 안내를 주소에서 뗀다
    }
    a.leave();
  });
  it("로그인이 풀린 화면에 다른 직원이 로그인하면 새로 열고, 스스로 로그아웃한 뒤면 새로 열지 않는다", async () => {
    const t = shared(), a = await start("/payments", "", new Form("f", new Input("m", "")));
    const { useOwner } = await import("@/components/DataEpoch"), { ownerNow } = await import("@/components/tabStore");
    const Page = ({ of }: { of: string }) => (useOwner(of), null);
    run.mount(Page, { of: "10" }).unmount();
    await a.go("/login", "next=%2Fpayments");
    expect(ownerNow()).toBe("10");
    await a.go("/login", ""); // 스스로 로그아웃
    vi.setSystemTime(Date.now() + 1000);
    const login = new Form("login", new Input("id", ""));
    await show(login);
    await a.send(login);
    run.mount(Page, { of: "13" }).unmount();
    expect([t.went, ownerNow(), t.now().who]).toEqual([[], "13", "13"]);
    await a.go("/login", "next=%2Fpayments");
    run.mount(Page, { of: "14" }).unmount();
    expect([t.went.length, ownerNow()]).toEqual([1, "13"]);
    await a.go("/login", "expired=here"); // 스스로 로그아웃했지만 다른 기기는 끊지 못했다
    expect(ownerNow()).toBe("");
    a.leave();
  });
  it("다른 직원이 로그인한 뒤에 늦게 뜬 앞 직원의 화면은 다른 탭에 알리지 않고 저만 새로 연다. 그 뒤에 부른 화면은 알린다", async () => {
    for (const [at, late, who = "11"] of [[5, true], [-5, false], [HOURS, false], [5, true, ""]] as const) { // 이 문서를 부른 때와 견준 때(ms). 앞으로 간 시계로 적힌 것은 믿지 않는다
      vi.resetModules();
      vi.stubGlobal("performance", { timeOrigin: Date.now() - 100, now: Date.now });
      const t = shared();
      t.put(who, performance.timeOrigin + at); // "": 다른 탭에서 로그인 단추를 눌렀다
      const { useOwner } = await import("@/components/DataEpoch");
      run.mount(({ of }: { of: string }) => (useOwner(of), null), { of: "10" }).unmount();
      expect([t.went.length, t.now().who], String(at)).toEqual(late ? [1, who] : [0, "10"]);
    }
  });
  it("자료 판이 바뀐 뒤 같은 탭에서 처음 연 문서도 화면을 연 직원 번호를 보낸다. 저장소를 못 쓰면 틀을 새로 받은 때만 안다", async () => {
    const t = shared(), sent: (string | null)[] = [];
    vi.stubGlobal("localStorage", { getItem: () => '{"who":"99","at":1}', setItem: () => { throw new Error("막힘"); } });
    Object.assign(window, { fetch: async (_: string, i: RequestInit) => { sent.push(new Headers(i.headers).get("x-p8-who")); return new Response(); } });
    box["p8:epoch"] = "1.0";
    Object.assign(at, { path: "/payments", query: "" });
    const { DataEpoch } = await import("@/components/DataEpoch");
    const frame = run.mount(DataEpoch, { value: "2.0", who: "10" });
    window.dispatchEvent(new Event("focus"));
    await window.fetch("/payments");
    expect([sent, t.went]).toEqual([["10"], []]);
    frame.unmount();
  });
  it("가린 화면은 화면에도 종이에도 안내만 보인다", () => {
    const css = readFileSync("src/app/globals.css", "utf8");
    expect(css).toMatch(/\nhtml\[data-other\] body \{ display: none; \}\nhtml\[data-other\]::before \{ content: "로그인한 직원이 바뀌어/);
  });
});
