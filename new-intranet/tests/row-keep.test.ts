/**
 * 페이먼트 표의 줄에 적던 내용을 새로고침 너머로 넘기기(src/lib/rowKeep.ts, 2026-12-28 사용자 결정 「새 버전 안내 + 입력 유지」).
 * 새로고침은 모듈을 새로 불러오는 것으로 흉내 낸다(브라우저 저장 공간만 남는다).
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KeptNew, Vals } from "@/lib/rowKeep";
import { isOnce } from "@/lib/once";
import { MARK } from "@/components/FormKeeper";

let box: Record<string, string> = {};
const page = { pathname: "/projects/1/lines" };
/** 지금 로그인한 직원 번호("" = 로그인·오류 화면처럼 모름), 저장이 끝난 표들(null = 답을 못 받음) */
let who = "10";
let saved: string[] | null = [];
let asked: string[] = [];
/** 브라우저 저장 공간에 쓸 수 있나, 그때 물음에 뭐라고 답하나 */
let writable = true;
let goOn = true;
let warned = 0;
beforeEach(() => {
  box = {};
  who = "10";
  saved = [];
  asked = [];
  writable = goOn = true;
  warned = 0;
  vi.stubGlobal("window", { confirm: () => (warned++, goOn) });
  vi.stubGlobal("document", { querySelector: (q: string) => (q === "[data-who]" && who ? { dataset: { who } } : null) });
  vi.stubGlobal("fetch", async (_: string, o: { body: string }) => {
    asked.push(o.body);
    if (saved === null) throw new TypeError("Failed to fetch");
    return Response.json({ saved: saved.includes(o.body) });
  });
  page.pathname = "/projects/1/lines";
  vi.stubGlobal("location", page);
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => box[k] ?? null, setItem: (k: string, v: string) => { if (!writable) throw new Error("가득 참"); box[k] = v; }, removeItem: (k: string) => void delete box[k] });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const open = async () => {
  vi.resetModules();
  return import("@/lib/rowKeep");
};
const vals = (over: Partial<Vals> = {}): Vals => ({ c1: 1, t1: "", t2: "무대", price: "1,000", qty: "1", days: "1", exe: "", company: "", remark: "", adj: false, ...over });
const fresh = (t2: string, over: Partial<KeptNew> = {}): KeptNew => ({ vals: vals({ t2 }), once: t2, name: "", adj: false, adjustOnly: false, ...over });
const tick = () => new Promise((go) => setTimeout(go));
const src = (f: string) => fs.readFileSync(path.join(process.cwd(), "src", f), "utf8");
const bulk = { id: "bulk", token: "보낸표" };
const line = (num: number, remark: string) => ({ num, ver: `v${num}`, name: "행사 무대", base: vals(), vals: vals({ remark }) });

describe("새 버전이 나와 저장이 안 됐을 때 줄에 적던 내용", () => {
  it("저장을 누른 줄뿐 아니라 함께 적던 줄·새 항목, 안내 뒤에 더 적은 것까지 새로고침 뒤 한 번씩 돌려준다", async () => {
    const a = await open();
    let memo = "처음";
    a.watchRow(() => ({ form: "bulk", line: line(7, memo) }));
    a.watchRow(() => null); // 고치지 않은 줄
    a.watchRow(() => ({ form: "bulk", fresh: fresh("새것") }));
    a.markStaleRows();
    memo = "더 적음";
    a.keepOnLeave();
    const b = await open();
    expect(b.takeLine(8)).toBeNull();
    expect(b.takeLine(7)).toEqual(line(7, "더 적음")); // 고치기 전 내용·지문도 함께(그사이 남이 고쳤으면 겹침으로 알린다)
    expect(b.takeLine(7)).toBeNull();
    expect(b.takeNews(30, false)).toEqual([fresh("새것")]);
    expect(b.takeNews(30, false)).toEqual([]);
    expect((await open()).takeLine(7)).toBeNull(); // 다시 새로고침하면 되살리지 않는다
  });
  it("보내지 않았고 새 버전 탓도 아니면 적어 두지 않는다", async () => {
    const a = await open();
    a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.keepOnLeave();
    expect(a.rowsKept("bulk")).toBe(false);
    expect(box).toEqual({});
  });
  it("다른 화면에서는 채우지 않고, 두 시간이 지났거나 버리고 떠나기로 했으면 되살리지 않는다", async () => {
    const keep = async () => {
      const a = await open();
      a.takeLine(7); // 화면의 줄은 열릴 때 제 것을 꺼내 간다
      a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
      a.markStaleRows();
      return a;
    };
    await keep();
    page.pathname = "/projects/2/lines";
    expect((await open()).takeLine(7)).toBeNull();
    page.pathname = "/projects/1/lines";
    {
      const a = await keep();
      a.leaveRows();
      a.keepOnLeave(); // 떠나는 순간(pagehide)
    }
    expect((await open()).takeLine(7)).toBeNull();
    await keep();
    vi.useFakeTimers({ now: Date.now() + 2 * 60 * 60 * 1000 + 1000 });
    expect((await open()).takeLine(7)).toBeNull();
  });
  it("자리가 없는 것(검색에 가려짐·삭제됨·잠김)은 꺼내 갈 때까지 남아 다시 새로고침해도, 새 버전이 또 나와도 잃지 않는다", async () => {
    const a = await open();
    a.watchRow(() => ({ form: "bulk", line: line(7, "보이는 것") }));
    a.watchRow(() => ({ form: "bulk", line: line(9, "가려질 것") }));
    a.markStaleRows();
    const b = await open();
    let told = 0;
    b.watchLeft(() => told++);
    expect(b.takeLine(7)).not.toBeNull();
    expect(told).toBe(1);
    expect(b.leftRows().lines.map((l) => l.num)).toEqual([9]);
    b.watchRow(() => ({ form: "bulk", line: line(7, "또 고침") }));
    b.markStaleRows(); // 새 버전이 또 나옴
    const c = await open();
    expect(c.takeLine(7)?.vals.remark).toBe("또 고침");
    expect(c.takeLine(9)?.vals.remark).toBe("가려질 것");
    expect(c.leftRows()).toEqual({ lines: [], news: [] });
    expect(box).toEqual({});
  });
  it("프로젝트를 둘 열어 적던 중이어도 서로 지우지 않고, 「지우기」는 그 화면 것만 지운다", async () => {
    const a = await open();
    const off = a.watchRow(() => ({ form: "bulk", line: line(7, "하나") }));
    a.markStaleRows();
    off();
    page.pathname = "/projects/2/lines";
    const b = await open();
    const off2 = b.watchRow(() => ({ form: "bulk", line: line(8, "둘") }));
    b.markStaleRows();
    off2();
    const c = await open();
    c.leaveRows(); // 떠나기로 해도 자리를 못 찾은 것은 남는다
    expect(c.leftRows().lines.map((l) => l.num)).toEqual([8]);
    c.dropLeft();
    expect(c.leftRows().lines).toEqual([]);
    page.pathname = "/projects/1/lines";
    expect((await open()).takeLine(7)?.vals.remark).toBe("하나");
  });
  it("새 항목은 자리가 있는 만큼만 꺼내 가고 나머지는 남는다", async () => {
    const a = await open();
    for (const t of ["가", "나", "다"]) a.watchRow(() => ({ form: "bulk", fresh: fresh(t) }));
    a.markStaleRows();
    const b = await open();
    expect(b.takeNews(2, false).map((n) => n.once)).toEqual(["가", "나"]);
    expect(b.leftRows().news.map((n) => n.once)).toEqual(["다"]);
  });
  it("모두 적어 두었을 때만 「떠날까요?」를 묻지 않는다", async () => {
    const a = await open();
    a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.markStaleRows();
    expect(a.rowsKept("bulk")).toBe(true);
    expect(a.rowsKept("다른 폼")).toBe(false);
    vi.stubGlobal("sessionStorage", { setItem: () => { throw new Error("막힘"); }, removeItem: () => {}, getItem: () => null });
    expect(a.rowsKept("bulk")).toBe(false);
  });
});

describe("보낸 것은 저장됐는지 알 때까지 되살리지도 버리지도 않는다", () => {
  /** 표에 적고 「일괄 저장」을 보낸 뒤 표가 사라진 화면 */
  const send = async (form: { id: string; token?: string } = bulk) => {
    const a = await open();
    const offs = [a.watchRow(() => ({ form: "bulk", line: line(7, "x") })), a.watchRow(() => ({ form: "bulk", fresh: fresh("새것") }))];
    a.rememberSent(form);
    offs.forEach((f) => f());
    return a;
  };
  it("보내기 전에 보낸 표와 함께 적어 두어, 답을 받기 전에 새로고침해도 남고 서버에 물어 정한다", async () => {
    await send();
    saved = null;
    const b = await open();
    b.arrive(null);
    expect(b.takeLine(7)).toBeNull();
    expect(b.pendingCount()).toBe(2); // 고친 항목 하나와 새 항목 하나
    await b.askPending(); // 답을 못 받음
    expect(asked).toEqual(["보낸표"]);
    expect(b.takeNews(30, false)).toEqual([]);
    const c = await open();
    expect(c.pendingCount()).toBe(2);
    saved = [];
    let told = 0;
    c.watchLeft(() => told++);
    expect(await c.askPending()).toMatchObject({ saved: 0, back: 2 });
    expect(told).toBeGreaterThan(0); // 이미 떠 있는 표가 이때 채운다
    expect(c.takeLine(7)).toEqual(line(7, "x")); // 처음 지문 그대로
    expect(c.takeNews(30, false)).toEqual([fresh("새것")]);
    expect(box).toEqual({});
  });
  it("저장된 것으로 확인되면 버린다", async () => {
    await send();
    saved = ["보낸표"];
    const b = await open();
    const r = await b.askPending();
    expect([r.ids.size, r.saved, r.back]).toEqual([1, 2, 0]);
    expect(b.leftRows()).toEqual({ lines: [], news: [] });
    expect(box).toEqual({});
  });
  it("새로고침한 화면에 남은 안내는 결과로 보지 않는다(이 창에서 방금 보낸 것만)", async () => {
    await send();
    const b = await open();
    b.arrive("msg");
    expect(b.pendingCount()).toBe(2);
  });
  it("완료 안내로 돌아오면 묻지 않고 버린다. 오류로 돌아오면 정말 저장되지 않았는지 물은 뒤 이미 알린 것으로 되살린다", async () => {
    const a = await send();
    a.arrive("msg");
    expect(a.leftRows()).toEqual({ lines: [], news: [] });
    expect(asked).toEqual([]);
    const b = await send();
    b.arrive("error");
    expect(b.takeLine(7)).toBeNull();
    await b.askPending();
    expect(b.takeLine(7)).toEqual({ ...line(7, "x"), told: true });
    expect(b.takeNews(30, false)).toEqual([fresh("새것")]);
    const c = await send();
    c.arrive("error"); // 저장은 끝났는데 그 뒤의 일이 실패해 오류로 답했다
    saved = ["보낸표"];
    expect((await c.askPending()).ids.size).toBe(1); // 표를 새로 불러온다
    expect(c.leftRows()).toEqual({ lines: [], news: [] });
    expect(c.pendingCount()).toBe(0);
  });
  it("표가 아닌 폼을 보냈으면 그 일이 됐어도 적던 것은 되살리고, 그 폼으로 지운 항목만 버린다", async () => {
    const a = await send({ id: "del-9" });
    a.arrive("msg");
    expect(a.takeLine(7)).toEqual(line(7, "x"));
    expect(a.takeNews(30, false)).toHaveLength(1);
    const b = await send({ id: "del-7" });
    b.arrive("msg");
    expect(b.leftRows().lines).toEqual([]);
    await send({ id: "del-9" });
    const c = await open(); // 답을 받기 전에 새로고침: 물을 것도 없이 저장되지 않았다
    await c.askPending();
    expect(asked).toEqual([]);
    expect(c.takeLine(7)).not.toBeNull();
  });
  it("오류 화면: 돌지 않은 것이 확실하면 묻지 않고 되살리고, 아니면 저장이 끝났다는 답만 받아들인다", async () => {
    const a = await send();
    expect(await a.sentFailed(true)).toBe(false);
    expect(asked).toEqual([]);
    expect((await open()).takeLine(7)).toEqual(line(7, "x"));
    box = {};
    const b = await send();
    who = ""; // 오류 화면에는 로그인한 사람 표시가 없다
    saved = null;
    expect(await b.sentFailed(false)).toBe(false); // 답을 못 받았다
    expect(b.pendingCount()).toBe(2);
    saved = ["보낸표"];
    expect(await Promise.all([b.sentFailed(false), b.sentFailed(false)])).toEqual([true, true]);
    expect(box).toEqual({});
  });
  it("표가 그대로 떠 있으면(forgetSent) 되살릴 것이 없다. 적던 것이 없으면 적어 두지 않는다", async () => {
    const a = await send();
    a.forgetSent();
    expect(box).toEqual({});
    const b = await open();
    b.watchRow(() => null);
    b.rememberSent(bulk);
    expect(box).toEqual({});
  });
  it("답을 못 받은 것이 있는 채로 또 보내도 앞의 것을 덮지 않는다", async () => {
    await send();
    const b = await send({ id: "bulk", token: "둘째표" });
    b.arrive("msg");
    expect(b.pendingCount()).toBe(2);
    expect(box.p8rows).toContain("보낸표");
    expect(box.p8rows).not.toContain("둘째표");
  });
  it("옛 화면에서 보낸 것도 한 벌만 적는다", async () => {
    const a = await open();
    a.watchRow(() => ({ form: "bulk", fresh: fresh("새것") }));
    a.markStaleRows();
    a.rememberSent(bulk);
    a.keepOnLeave();
    const b = await open();
    await b.askPending();
    expect(b.takeNews(30, false)).toHaveLength(1);
  });
});

describe("페이먼트 표에서 저장은 한 번에 하나만 보낸다", () => {
  const table = async () => {
    const a = await open();
    a.arrive(null);
    return a;
  };
  it("답을 기다리는 동안 다른 폼도, 항목 하나 저장도 보내지 않는다. 답이 오면 푼다", async () => {
    const a = await table();
    let told = 0;
    a.watchLock(() => told++);
    expect(a.rememberSent(bulk)).toBe(true);
    expect(a.tableLocked()).toBe(true);
    expect(a.rememberSent({ id: "del-9" })).toBe(false);
    expect(a.sendRow("t", { num: 7 })).toBeNull();
    a.arrive("error");
    expect(a.tableLocked()).toBe(false);
    expect(told).toBe(2);
    const s = a.sendRow("t", { num: 7 })!;
    expect(a.rememberSent(bulk)).toBe(false);
    s.done();
    expect(a.rememberSent(bulk)).toBe(true);
    s.done(); // 늦게 온 놓기가 남의 잠금을 풀지 않는다
    expect(a.tableLocked()).toBe(true);
  });
  it("막힌 폼은 이미 보낸 것의 결과를 가로채지 않는다", async () => {
    const a = await table();
    const off = a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.rememberSent(bulk);
    a.rememberSent({ id: "del-9" });
    off();
    a.arrive("msg");
    expect(a.leftRows().lines).toEqual([]);
  });
  it("표가 그대로 남거나, 오류 화면이 뜨거나, 화면을 떠나거나, 보낸 폼이 사라져도 잠긴 채 남지 않는다", async () => {
    for (const end of ["forgetSent", "closeTable", "clearRows", "sentGone", "sentFailed"] as const) {
      const a = await table();
      a.rememberSent(bulk);
      await (a[end] as (x?: unknown) => unknown)(end === "sentFailed" ? true : undefined);
      await Promise.resolve();
      expect(a.tableLocked(), end).toBe(false);
    }
    const b = await table();
    b.rememberSent(bulk);
    b.sentGone();
    b.arrive("error"); // 새로 그려진 표에서 곧바로 보낸 것은 앞 폼이 풀지 않는다
    b.rememberSent({ id: "del-9" });
    await Promise.resolve();
    expect(b.tableLocked()).toBe(true);
  });
  it("표가 없는 화면의 폼은 막지 않는다", async () => {
    const a = await open();
    expect(a.rememberSent({ id: "x" })).toBe(true);
    expect(a.rememberSent({ id: "y" })).toBe(true);
    expect(a.sendRow("t", { num: 7 })).not.toBeNull();
  });
  it("보내지 못한 폼은 서버로도 가지 않고, 표·저장·항목 추가 단추가 함께 잠긴다", () => {
    const read = (f: string) => fs.readFileSync(path.join(process.cwd(), "src", f), "utf8");
    expect(read("components/InputGuard.tsx")).toMatch(/if \(!rememberSent\([\s\S]{0,400}?preventDefault\(\);\s*e\.stopImmediatePropagation\(\);/);
    const page = read("app/(app)/projects/[id]/lines/page.tsx");
    expect(page).toMatch(/lines-tbl" data-table-lock=""/);
    expect(page).toMatch(/form="bulk" data-table-lock=""/);
    expect(page).toMatch(/<ActionForm id="bulk" action=\{saveLinesBulk\} data-nokeep>/); // FormKeeper 가 앞서 보낸 표(_once)를 되돌리지 않게
    const news = read("components/NewLineRows.tsx");
    expect(news).toMatch(/className="btn" data-table-lock=""/);
    expect(news).toMatch(/name="n_once" value=\{once\}/);
    expect(page).toMatch(/form="group" data-table-lock=""/); // 저장하는 도중에 열면 저장 전 자료가 나온다
    // 잠금(inert)만으로 막는다: 단추를 따로 disabled 로 두면 잠금이 풀릴 때 초점이 돌아가지 못한다
    for (const f of ["components/NewLineRows.tsx", "components/LineCells.tsx"]) expect(read(f)).not.toMatch(/disabled=\{busy\}/);
  });
});

describe("항목 하나 저장(수정·등록·업체명)도 보내기 전에 표 전체를 적어 두고, 답을 알 때까지 표를 잠근다", () => {
  /** 7번을 고치고 8번·새 항목에도 적던 표에서 하나만 보낸다 */
  const table = async (one: { num: number } | { once: string } = { num: 7 }, token = "한번") => {
    const a = await open();
    a.arrive(null);
    const offs = [a.watchRow(() => ({ form: "bulk", line: line(7, "보냄") })), a.watchRow(() => ({ form: "bulk", line: line(8, "남음") })), a.watchRow(() => ({ form: "bulk", fresh: fresh("새것") }))];
    return { a, s: a.sendRow(token, one)!, offs };
  };
  it("답을 받기 전에 새로고침하거나 로그인이 풀려도 모두 남고, 저장된 그 항목만 버린다", async () => {
    for (const away of [false, true]) {
      box = {};
      const { s } = await table();
      if (away) s.away();
      saved = ["한번"];
      const b = await open();
      expect(b.pendingCount()).toBe(1);
      expect(await b.askPending()).toMatchObject({ saved: 1, back: 0 });
      expect(b.takeLine(7)).toBeNull();
      expect(b.takeLine(8)?.vals.remark).toBe("남음");
      expect(b.takeNews(30, false)).toEqual([fresh("새것")]);
    }
  });
  it("답이 오면 적어 둔 것을 치우고 잠금을 푼다", async () => {
    const { a, s } = await table();
    expect(a.tableLocked()).toBe(true);
    s.done();
    expect(a.tableLocked()).toBe(false);
    expect(box).toEqual({});
  });
  it("답이 끊기면 서버가 답할 때까지 잠가 두고, 다시 물어 정한다", async () => {
    const { a, s } = await table();
    saved = null;
    const how = s.outcome();
    await tick();
    expect([a.lostRow(), a.tableLocked(), a.pendingCount()]).toEqual([true, true, 1]);
    saved = ["한번"];
    a.askAgain();
    expect(await how).toBe("saved");
    expect(a.lostRow()).toBe(false);
  });
  it("등록되지 않은 것으로 확인된 새 항목은 새 표를 받는다(물으면서 앞 표가 취소됐다)", async () => {
    await table({ once: "새것" }, "새것");
    const b = await open();
    await b.askPending();
    const [k] = b.takeNews(30, false);
    expect(k.vals.t2).toBe("새것");
    expect(k.once).toMatch(/^[0-9a-f-]{36}$/);
  });
  it("하루가 지난 등록은 묻지 않고, 채우지 않고 알린다. 묻는 기한은 서버가 표를 지우는 기간보다 짧다", async () => {
    const { a } = await table({ once: "새것" }, "새것");
    vi.useFakeTimers({ now: Date.now() + a.ASK_LIMIT + 1000 });
    a.closeTable();
    a.arrive(null);
    await a.askPending();
    expect(asked).toEqual([]);
    expect(a.takeNews(30, false)).toEqual([]);
    expect(a.leftRows().news).toEqual([fresh("새것", { old: true })]);
    a.dropLeft();
    expect(a.leftRows().news).toHaveLength(1);
    a.dropLeft(true);
    expect(a.leftRows().news).toEqual([]);
    const days = Number(/created_at < DATE_SUB\(\?, INTERVAL (\d+) DAY\)/.exec(fs.readFileSync(path.join(process.cwd(), "src/lib/action.ts"), "utf8"))![1]);
    expect(a.ASK_LIMIT).toBeLessThan(days * 24 * 60 * 60 * 1000);
  });
  it("저장 공간에 적지 못하면 보내기 전에 묻고, 그만두면 보내지도 잠그지도 않는다", async () => {
    writable = goOn = false;
    const { a, s } = await table();
    expect(s).toBeNull();
    expect([warned, a.tableLocked()]).toEqual([1, false]);
    expect(a.rememberSent(bulk)).toBe(false);
    goOn = true;
    expect(a.sendRow("t", { num: 7 })).not.toBeNull();
    expect(warned).toBe(3);
  });
  it("저장 뒤 표를 새로 불러오다 화면이 바뀌어도 다른 항목에 적던 것을 지킨다", async () => {
    const { a, s, offs } = await table();
    let n = 0;
    a.onRefresh(() => n++);
    s.done();
    a.refreshTable();
    expect(n).toBe(1);
    a.closeTable(); // 불러오기에 실패해 오류 화면으로 바뀜
    offs.forEach((f) => f());
    await tick();
    expect((await open()).takeLine(8)?.vals.remark).toBe("남음");
  });
  it("randomUUID 가 없는 브라우저도 서버가 받는 모양의 표를 만든다", async () => {
    const a = await open();
    vi.stubGlobal("crypto", { getRandomValues: (b: Uint8Array) => b.fill(255) });
    expect(isOnce(a.newUuid())).toBe(true);
    expect(a.newUuid()[14]).toBe("4");
  });
});

describe("적던 항목이 표에서 사라지면(그사이 삭제·승인·검색 조건) 적던 것을 남겨 알린다", () => {
  it("표가 떠 있는데 사라졌으면 남기고, 화면을 떠났거나 등록·빼기로 없어졌으면 남기지 않는다", async () => {
    const a = await open();
    a.arrive(null);
    let gone = false;
    const off = a.watchRow(() => ({ form: "bulk", line: line(7, "x") })), off2 = a.watchRow(() => (gone ? null : { form: "bulk", fresh: fresh("등록됨") }));
    gone = true;
    off();
    off2();
    await tick();
    expect(a.leftRows()).toEqual({ lines: [line(7, "x")], news: [] });
    a.dropLeft();
    const off3 = a.watchRow(() => ({ form: "bulk", line: line(8, "y") }));
    off3();
    a.closeTable();
    await tick();
    expect(box).toEqual({});
  });
  it("답을 기다리는 사이 사라졌으면, 보낸 그 항목만 빼고 남긴다", async () => {
    const a = await open();
    a.arrive(null);
    const offs = [7, 8].map((n) => a.watchRow(() => ({ form: "bulk", line: line(n, "x") })));
    const s = a.sendRow("한번", { num: 7 })!;
    offs.forEach((f) => f());
    await tick();
    s.done();
    expect(a.leftRows().lines.map((l) => l.num)).toEqual([8]);
  });
  it("승인 뒤 업체명만 고치던 것(own)은 「일괄 저장」이 끝나도 저장된 것이 아니다", async () => {
    const a = await open();
    a.arrive(null);
    const off = a.watchRow(() => ({ form: "bulk", line: { ...line(7, ""), own: true, vals: vals({ company: "새 업체" }) } }));
    a.rememberSent(bulk);
    off();
    a.arrive("msg");
    expect(a.takeLine(7)?.vals.company).toBe("새 업체");
  });
});

describe("새 항목은 적던 때의 뜻 그대로만 되살린다", () => {
  const keep = async (...news: KeptNew[]) => {
    const a = await open();
    for (const k of news) a.watchRow(() => ({ form: "bulk", fresh: k }));
    a.markStaleRows();
    return open();
  };
  it("그사이 잠겨 조정 항목만 더할 수 있게 됐으면 보통 항목은 채우지 않고 남긴다", async () => {
    const b = await keep(fresh("보통"), fresh("조정", { adj: true }));
    expect(b.takeNews(30, true).map((k) => k.once)).toEqual(["조정"]);
    expect(b.leftRows().news.map((k) => k.once)).toEqual(["보통"]);
    expect(b.takeNews(30, false).map((k) => k.once)).toEqual(["보통"]); // 잠금이 풀리면 채운다
  });
  it("조정 항목만 더하는 화면에서 적은 것은 보통 화면에서도 조정 항목으로 채운다", async () => {
    const b = await keep(fresh("가", { adj: true, adjustOnly: true }));
    expect(b.takeNews(30, false)[0].vals.adj).toBe(true);
  });
});

describe("적던 내용은 적은 사람에게만", () => {
  const keep = async () => {
    const a = await open();
    a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.markStaleRows();
  };
  it("다른 사람이 로그인하면 보이지 않고, 어느 화면에서든 지운다", async () => {
    await keep();
    who = "11";
    page.pathname = "/projects";
    (await open()).dropOthers();
    expect(box).toEqual({});
  });
  it("로그인이 풀렸다가 같은 사람이 다시 로그인하면 되살린다", async () => {
    await keep();
    who = "";
    (await open()).dropOthers();
    who = "10";
    expect((await open()).takeLine(7)).toEqual(line(7, "x"));
  });
  it("누가 적었는지 모르는 것은 채우지 않고, 로그아웃하면 모두 지운다", async () => {
    box.p8rows = JSON.stringify({ [page.pathname]: { at: Date.now(), lines: [line(7, "x")], news: [] } });
    expect((await open()).takeLine(7)).toBeNull();
    await keep();
    (await open()).clearRows();
    expect(box).toEqual({});
  });
});

/**
 * 표가 다시 열렸을 때의 상태(앞서 보낸 저장) × 그 뒤의 일. 앞 저장을 모르는 동안에는 표를 고치거나 또 보낼 수 없다:
 * 그 사이 새로 보낸 저장의 완료 처리가, 그 저장에 들지 않은 되살린 항목까지 비웠다.
 */
describe("앞서 보낸 저장을 모르는 동안에는 표를 잠가 둔다", () => {
  type Answer = "됨" | "안 됨" | "모름" | "하루 지남";
  const before = async (n = 1) => {
    const a = await open();
    a.arrive(null);
    a.watchRow(() => ({ form: "bulk", line: line(7, "적던 것") }));
    a.rememberSent({ id: "bulk", token: "표1" });
    for (let i = 2; i <= n; i++) {
      // 같은 화면에서 앞의 것이 정해지지 않은 채 하나 더 남은 자료
      const all = JSON.parse(box.p8rows);
      all["/projects/1/lines"].sent.push({ ...all["/projects/1/lines"].sent[0], id: `더${i}`, token: `표${i}`, lines: [line(7 + i, "둘째")] });
      box.p8rows = JSON.stringify(all);
    }
  };
  /** 새로고침한 화면. filled: 화면의 줄이 되살린 것을 채운 때 표가 잠겨 있었나 */
  const reopen = async () => {
    const b = await open();
    const filled: boolean[] = [];
    b.watchLeft(() => { if (b.takeLine(7)) filled.push(b.tableLocked()); });
    b.arrive(null);
    return { b, filled };
  };
  const cases: [Answer, { locked: boolean; back: number; left: number }][] = [
    ["됨", { locked: false, back: 0, left: 0 }],
    ["안 됨", { locked: false, back: 1, left: 0 }],
    ["모름", { locked: true, back: 0, left: 1 }],
    ["하루 지남", { locked: false, back: 1, left: 0 }],
  ];
  it.each(cases)("답이 「%s」", async (answer, want) => {
    await before();
    if (answer === "하루 지남") {
      const all = JSON.parse(box.p8rows);
      all["/projects/1/lines"].sent[0].at -= 25 * 3600_000;
      box.p8rows = JSON.stringify(all);
    }
    saved = answer === "모름" ? null : answer === "됨" ? ["표1"] : [];
    const { b, filled } = await reopen();
    // 답이 오기 전: 일괄 저장·항목 삭제·항목 저장·등록 어느 것도 보내지 않는다
    expect([b.tableLocked(), b.tableChecking()]).toEqual([true, true]);
    expect(b.rememberSent({ id: "bulk", token: "표9" })).toBe(false);
    expect(b.rememberSent({ id: "del-7" })).toBe(false);
    expect(b.sendRow("표9", { num: 7 })).toBeNull();
    expect(b.sendRow("표9", { once: "새것" })).toBeNull();
    await b.askPending();
    expect(b.tableLocked()).toBe(want.locked);
    expect(filled).toEqual(Array(want.back).fill(true)); // 채운 뒤에 풀린다
    expect(b.pendingCount()).toBe(want.left);
    expect(b.rememberSent({ id: "bulk", token: "표9" })).toBe(!want.locked);
  });
  it("모르면 잠근 채 두고, 다시 물어 답을 들으면 되살린 뒤 푼다", async () => {
    await before();
    saved = null;
    const { b, filled } = await reopen();
    await b.askPending();
    expect(b.tableLocked()).toBe(true);
    saved = [];
    await b.askPending();
    expect([b.tableLocked(), filled]).toEqual([false, [true]]);
  });
  it("여럿이면 모두 알 때까지 잠근다", async () => {
    await before(2);
    const { b } = await reopen();
    vi.stubGlobal("fetch", async (_: string, o: { body: string }) => { if (o.body === "표2") throw new TypeError("끊김"); return Response.json({ saved: true }); });
    await b.askPending();
    expect([b.tableLocked(), b.pendingCount()]).toEqual([true, 1]);
    vi.stubGlobal("fetch", async () => Response.json({ saved: true }));
    await b.askPending();
    expect([b.tableLocked(), b.pendingCount()]).toEqual([false, 0]);
  });
  it("그 저장에 든 항목이 없으면(업체명만 적던 채로 일괄 저장·항목 삭제) 서버가 답하지 않아도 되살리고 푼다: 알릴 것 없이 표만 잠기지 않게", async () => {
    for (const form of [bulk, { id: "del-3" }]) {
      box = {};
      const a = await open();
      a.arrive(null);
      a.watchRow(() => ({ form: "bulk", line: { ...line(7, "x"), own: true } }));
      a.rememberSent(form);
      saved = null;
      const { b, filled } = await reopen();
      await b.askPending();
      expect([b.tableLocked(), filled], form.id).toEqual([false, [true]]);
    }
  });
  it("오류 안내로 돌아온 화면도 묻는 동안 잠그고, 완료 안내나 보낸 것이 없는 화면은 잠그지 않는다", async () => {
    for (const [flash, locked] of [["error", true], ["msg", false]] as const) {
      box = {};
      const a = await open();
      a.arrive(null);
      expect(a.tableLocked()).toBe(false);
      a.watchRow(() => ({ form: "bulk", line: line(7, "적던 것") }));
      a.rememberSent(bulk);
      expect(a.tableChecking()).toBe(false); // 방금 보낸 것을 기다리는 잠금
      a.arrive(flash);
      expect([a.tableLocked(), a.tableChecking()], flash).toEqual([locked, locked]);
      await a.askPending();
      expect(a.tableLocked(), flash).toBe(false);
    }
  });
  it("화면을 떠나거나 로그아웃하면 풀고, 돌아오면 다시 확인한다", async () => {
    await before();
    saved = null;
    const { b } = await reopen();
    await b.askPending();
    b.closeTable();
    expect(b.tableLocked()).toBe(false);
    b.arrive(null);
    expect(b.tableChecking()).toBe(true);
    b.clearRows();
    expect(b.tableLocked()).toBe(false);
  });
  it("예전 판이 남긴 자료(새 항목 수만 적은 p8newrows, 모르는 모양의 p8rows)는 되살리지도 잠그지도 않는다", async () => {
    box = { p8newrows: "3", p8rows: JSON.stringify({ "/projects/1/lines": { who: "10", at: Date.now(), lines: [line(7, "옛")], news: [], sent: { id: "x" } } }) };
    const b = await open();
    b.arrive(null);
    expect([b.tableLocked(), b.takeLine(7), b.takeNews(30, false)]).toEqual([false, null, []]);
    expect(box.p8newrows).toBe("3");
  });
});

describe("표를 새로 불러왔을 때", () => {
  it("「조정」을 바꿔 둔 줄이 그사이 페이먼트에 묶이면 채울 수 없다: 되살릴 때와 합칠 때가 같은 규칙을 쓴다", async () => {
    const { adjustFits } = await import("@/lib/lineMerge");
    const v = (adj: boolean) => vals({ adj });
    // [바꿀 수 있나, 고치기 전, 내가 적은 것, 지금 값]
    expect(adjustFits(true, v(false), v(true), v(false))).toBe(true);
    expect(adjustFits(false, v(false), v(true), v(false))).toBe(false);
    expect(adjustFits(false, v(true), v(false), v(true))).toBe(false);
    expect(adjustFits(false, v(false), v(true), v(true))).toBe(true);
    expect(adjustFits(false, v(false), v(false), v(true))).toBe(true);
    const s = src("components/LineCells.tsx");
    expect(s.match(/adjustFits\(props\.canAdjust/g)).toHaveLength(2);
    expect(s).toContain("keepLine(props.form, out.current)");
  });
  it("채울 수 없게 된 줄은 남겨 알리고, 바꿀 수 있게 되면 다시 채운다", async () => {
    const a = await open();
    a.arrive(null);
    let told = 0;
    a.watchLeft(() => told++);
    a.keepLine("bulk", { ...line(7, "비고"), vals: vals({ adj: true, remark: "비고" }) });
    expect(told).toBe(1);
    expect(a.takeLine(7, () => false)).toBeNull();
    expect(a.leftRows().lines).toHaveLength(1);
    expect(a.takeLine(7)?.vals).toMatchObject({ adj: true, remark: "비고" });
  });
  it("떠날까요 물음은 줄에 적던 것이 생기고 없어질 때마다 다시 센다(처음 되살린 때만이 아니다)", () => {
    const keep = src("components/LineCells.tsx");
    expect(keep).toMatch(/new CustomEvent\(ROWS, \{ detail: form \}\)\);\s+\}, \[idle, form\]\)/);
    expect(keep).not.toContain("REFILLED");
    const guard = src("components/InputGuard.tsx");
    expect(guard).toContain("if (unsavedRows(form)) dirty.add(form);");
    expect(guard).toContain("&& !unsavedRows(form)) dirty.delete(form);");
  });
  it("아래 알림은 바꾼 대분류와 직접 적은 이름을 알리고, 초점은 새 항목이 먼저다", () => {
    expect(src("components/LineCells.tsx")).toContain("{ cate: cateText(v) }");
    expect(src("components/KeptRowsNote.tsx")).toContain("대분류·소분류 ${cate ||");
    expect(src("components/NewLineRows.tsx")).toMatch(/querySelector<HTMLElement>\("tr\.new-row select"\) \?\? document/);
  });
});

describe("표의 칸을 되살리는 곳은 rowKeep 하나다", () => {
  const page = src("app/(app)/projects/[id]/lines/page.tsx");
  it("FormKeeper 는 표의 칸을 적지도 채우지도 않는다: 폼 칸을 읽는 곳이 하나이고, 표의 고치는 줄에는 모두 표시가 있다", () => {
    const fk = src("components/FormKeeper.tsx");
    expect(fk).toMatch(/if \(el\.closest\("\[data-keep-own\]"\)\) continue;/);
    expect(fk.match(/form\.elements\)/g)).toHaveLength(2); // each 와 marks(겹침 확인 숨은 칸)
    expect(fk).not.toMatch(/\bform\.id\b(?! 로)/); // 이름이 id 인 칸이 있으면 form.id 는 그 칸이다
    expect(page).toMatch(/<tr key=\{l\.num\}[^>]*data-keep-own=\{inline \|\| fill \? "" : undefined\}>/);
    const news = src("components/NewLineRows.tsx");
    expect(news.match(/<tr /g)).toHaveLength(1);
    expect(news).toMatch(/<tr [^>]*data-keep-own="">/);
    expect(news).not.toMatch(/sessionStorage/); // 새 항목 수도 적어 둔 항목이 정한다
  });
  it("승인 상태가 바뀌면 새 항목 칸을 새로 그려, 적던 때의 뜻과 맞는 것만 다시 채운다. 「조정」 칸은 저장 폼에 속한다", () => {
    expect(page).toMatch(/<NewLineRows key=\{adjustOnly \? /);
    expect(src("components/LineCells.tsx")).toMatch(/<input type="checkbox" form=\{props\.form\}/);
  });
  it("되살린 항목은 고치기 전 내용(base)에서 합친다: 적은 값에서 합치면 고친 것이 없는 것으로 보고 버린다", () => {
    expect(src("components/LineCells.tsx")).toMatch(/const rebase = \(from: Pick<KeptLine, "ver" \| "base">[\s\S]*mergeRow\(from\.base, mine, now, before\)/);
  });
  it("표의 폼(「일괄 저장」)에 보이는 칸은 표 안에만 있다: 여기 칸을 더하면 되살릴 곳이 없다", () => {
    const form = page.slice(page.indexOf('<ActionForm id="bulk"'), page.indexOf("</ActionForm>", page.indexOf('<ActionForm id="bulk"')));
    expect([...form.matchAll(/<(input|select|textarea)\b[^>]*>/g)].filter((m) => !m[0].includes('type="hidden"'))).toEqual([]);
  });
  it("어떤 폼이든 보낼 때마다 보낸 표와 함께 적고, 오류 화면이 저장됐는지 확인한다", () => {
    expect(src("components/InputGuard.tsx")).toMatch(/if \(!isGet\(form\)\) \{[^}]*rememberSent\(\{ id: [^\n]*token: /);
    const e = src("components/OopsBody.tsx");
    expect(e).toMatch(/sentFailed\(notRun\)/);
    expect(e).toMatch(/notRun \? <p[^>]*>\{STALE_DO\} 방금 누른 저장은 되지 않았습니다/); // 확실할 때만 「저장은 되지 않았다」고 한다
  });
  it("수량·일·조정만 바꾼 새 항목도 적어 두고, 자리를 못 찾은 것은 표 뒤에서 알린다", () => {
    expect(src("components/NewLineRows.tsx")).toMatch(/const touched = itemTouched\(v, adjustOnly\);[\s\S]*useRowKeep\(f, \(\) => \(touched && !isGone\(\) \?[\s\S]*data-unsaved=\{touched \? f : undefined\}/);
    expect(src("app/(app)/projects/lineActions.ts")).toMatch(/if \(itemTouched\(newVals\(raw\), locked\)\) fresh\.push/); // 화면과 서버가 같은 규칙
    expect(page.indexOf("<KeptRowsNote")).toBeGreaterThan(page.indexOf("<NewLineRows"));
  });
  it("로그인한 화면은 누구인지 적고, 로그아웃한 로그인 화면은 적어 둔 것을 지운다", () => {
    expect(src("app/(app)/layout.tsx")).toMatch(/data-who=\{me\.neo_no\}/);
    expect(src("components/FormKeeper.tsx")).toMatch(/if \(!query\) \{\s*store\(KEY, null\);\s*clearRows\(\);/);
    expect(src("app/login/actions.ts")).toMatch(/endSession\(\);\s*redirect\("\/login"\);/); // 안내·돌아갈 곳을 붙이면 지우지 않게 된다
  });
});

describe("새 버전 탓에 끊긴 폼은 겹침 확인 지문도 보낸 때의 것으로 되돌린다", () => {
  /** 겹침 확인이 아닌 숨은 칸. 새 숨은 칸을 만들면 여기나 FormKeeper MARK 가운데 한쪽에 넣는다 */
  const OTHER = new Set(["_once"]);
  it("화면의 「_…」·was 숨은 칸은 모두 갈래가 정해져 있다", () => {
    const dir = path.join(process.cwd(), "src");
    const files = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith(".tsx"));
    const names = files.flatMap((f) => [...fs.readFileSync(path.join(dir, f), "utf8").matchAll(/type="hidden"[^>]*?\bname=(?:"((?:_|was)[^"]*)"|\{`((?:_|was)[^`]*)`\})/g)].map((m) => (m[1] ?? m[2]).replace(/\$\{[^}]+\}/, "1")));
    expect(names.length).toBeGreaterThan(15);
    expect(names).toContain("was_1");
    for (const n of names) expect(MARK.test(n) !== OTHER.has(n), n).toBe(true);
  });
  it("오류로 되돌아온 화면(?error)에서는 되돌리지 않는다: 새 지문이어야 겹침 안내 뒤 다시 저장할 수 있다", () => {
    const fk = fs.readFileSync(path.join(process.cwd(), "src/components/FormKeeper.tsx"), "utf8");
    expect(fk).toMatch(/if \(rec\.stale\)\s*for \(const \{ el, index \} of marks\(form\)\)/);
    expect(fk.match(/stale: true/g)).toHaveLength(1);
  });
});
