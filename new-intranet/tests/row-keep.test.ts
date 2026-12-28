/**
 * 페이먼트 표의 줄에 적던 내용을 새로고침 너머로 넘기기(src/lib/rowKeep.ts, 2026-12-28 사용자 결정 「새 버전 안내 + 입력 유지」).
 * 새로고침은 모듈을 새로 불러오는 것으로 흉내 낸다(브라우저 저장 공간만 남는다).
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Vals } from "@/lib/rowKeep";
import { MARK } from "@/components/FormKeeper";

let box: Record<string, string> = {};
const page = { pathname: "/projects/1/lines" };
beforeEach(() => {
  box = {};
  page.pathname = "/projects/1/lines";
  vi.stubGlobal("location", page);
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => box[k] ?? null, setItem: (k: string, v: string) => void (box[k] = v), removeItem: (k: string) => void delete box[k] });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
const open = async () => {
  vi.resetModules();
  return import("@/lib/rowKeep");
};
const vals = (over: Partial<Vals> = {}): Vals => ({ c1: 1, t1: "", t2: "무대", price: "1,000", qty: "1", days: "1", exe: "", company: "", remark: "", adj: false, ...over });
const line = (num: number, remark: string) => ({ num, ver: `v${num}`, base: vals(), vals: vals({ remark }) });

describe("새 버전이 나와 저장이 안 됐을 때 줄에 적던 내용", () => {
  it("저장을 누른 줄뿐 아니라 함께 적던 줄·새 항목, 안내 뒤에 더 적은 것까지 새로고침 뒤 한 번씩 돌려준다", async () => {
    const a = await open();
    let memo = "처음";
    a.watchRow(() => ({ form: "bulk", line: line(7, memo) }));
    a.watchRow(() => null); // 고치지 않은 줄
    a.watchRow(() => ({ form: "bulk", fresh: { vals: vals({ t2: "새것" }), once: "표1" } }));
    a.markStaleRows();
    memo = "더 적음";
    a.keepOnLeave();
    const b = await open();
    expect(b.takeLine(8)).toBeNull();
    expect(b.takeLine(7)).toEqual(line(7, "더 적음")); // 고치기 전 내용·지문도 함께(그사이 남이 고쳤으면 겹침으로 알린다)
    expect(b.takeLine(7)).toBeNull();
    expect(b.takeNews(30)).toEqual([{ vals: vals({ t2: "새것" }), once: "표1" }]);
    expect(b.takeNews(30)).toEqual([]);
    expect((await open()).takeLine(7)).toBeNull(); // 다시 새로고침하면 되살리지 않는다
  });
  it("새 버전 탓이 아닌 때(연결 끊김 등)에는 적어 두지 않는다: 이미 등록된 항목이 되살아나 두 번 등록되지 않게", async () => {
    const a = await open();
    a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.keepOnLeave();
    a.rememberSent();
    expect(a.rowsKept("bulk")).toBe(false);
    expect(box).toEqual({});
  });
  it("FormKeeper 는 폼 이름(id)으로 그 폼만 채우고, 표의 줄 칸을 가진 폼의 것만 버린다(승인 끝난 항목의 업체명 「저장」은 채운다)", () => {
    const src = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");
    const fk = src("src/components/FormKeeper.tsx");
    expect(fk).toContain("rec.id ? forms.find((f) => idOf(f) === rec.id)");
    expect(fk).not.toMatch(/\bform\.id\b(?! 로)/); // 이름이 id 인 칸이 있으면 form.id 는 그 칸이다
    expect(fk).toMatch(/isRows = [^\n]*\/\^\[ln\]_\/\.test\(name\)/);
    expect(fk).toMatch(/dropKept\(\) \{[^}]*isRows\(rec\)\) store\(KEY, null\);/);
    expect(src("src/app/(app)/projects/[id]/lines/page.tsx")).toMatch(/action=\{fixCompany\} hidden>/);
    // 일괄 저장 폼의 줄 칸은 모두 l_·n_ 로 시작한다
    for (const [f, re] of [["src/components/LineCells.tsx", /^l_/], ["src/components/NewLineRows.tsx", /^n_/]] as const) {
      const names = [...src(f).matchAll(/\bname="([^"]+)"/g)].map((m) => m[1]);
      expect(names.length).toBeGreaterThan(3);
      for (const n of names) expect(n).toMatch(re);
    }
  });
  it("「일괄 저장」은 표가 오류 화면으로 바뀐 뒤 새 버전 탓으로 알려지면 보낸 때의 줄을 되살린다", async () => {
    const a = await open();
    const off = a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.rememberSent();
    off(); // 오류 화면: 표가 사라짐
    expect(a.confirmSent()).toBe(true); // FormKeeper 가 적어 둔 표 전체는 버린다(고치지 않은 줄을 옛 값으로 채우지 않게)
    a.keepOnLeave();
    expect((await open()).takeLine(7)).toEqual(line(7, "x"));
  });
  it("고친 줄이 없어도 표가 있던 화면이면 true, 표가 없던 화면이면 false(그 폼은 FormKeeper 가 채운다)", async () => {
    const a = await open();
    a.rememberSent();
    expect(a.confirmSent()).toBe(false);
    a.watchRow(() => null);
    a.rememberSent();
    expect(a.confirmSent()).toBe(true);
    expect((await open()).takeLine(7)).toBeNull();
  });
  it("앞서 잘 저장된 「일괄 저장」의 내용은 뒤에 다른 폼이 새 버전 탓에 안 됐을 때 되살아나지 않는다", async () => {
    const a = await open();
    let row: ReturnType<typeof line> | null = line(7, "저장됨");
    a.watchRow(() => row && { form: "bulk", line: row });
    a.rememberSent(); // 저장됨
    row = null;
    a.rememberSent(); // 이어서 누른 삭제
    a.confirmSent();
    expect((await open()).takeLine(7)).toBeNull();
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
    for (const t of ["가", "나", "다"]) a.watchRow(() => ({ form: "bulk", fresh: { vals: vals({ t2: t }), once: t, sent: t } }));
    a.markStaleRows();
    const b = await open();
    expect(b.takeNews(2).map((n) => n.sent)).toEqual(["가", "나"]); // 앞서 보낸 값도 넘겨, 고쳐 다시 보내면 새 표를 쓴다
    expect(b.leftRows().news.map((n) => n.once)).toEqual(["다"]);
  });
  it("저장이 끝난 것을 확인했으면(forgetSent) 되살리지 않는다", async () => {
    const a = await open();
    a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.rememberSent();
    a.forgetSent();
    expect(a.confirmSent()).toBe(false);
    expect((await open()).takeLine(7)).toBeNull();
  });
  it("오류 화면에서 새로고침하지 않고 돌아와도 되살린다", async () => {
    const a = await open();
    expect(a.takeLine(7)).toBeNull();
    const off = a.watchRow(() => ({ form: "bulk", line: line(7, "x") }));
    a.rememberSent();
    off();
    a.confirmSent();
    expect(a.takeLine(7)).toEqual(line(7, "x"));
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

describe("오류 화면에서 표의 칸을 되살리는 곳은 하나다", () => {
  const src = (f: string) => fs.readFileSync(path.join(process.cwd(), "src", f), "utf8");
  it("새 버전 탓이면 rowKeep 만 채우고, 어떤 폼이든 보낼 때마다 적어 둔다", () => {
    expect(src("app/error.tsx")).toMatch(/confirmSent\(\) && dropKept\(\)/);
    expect(src("components/InputGuard.tsx")).toMatch(/if \(!isGet\(form\)\) rememberSent\(\);/);
  });
  it("표의 폼(「일괄 저장」)에 보이는 칸은 줄 칸(l_·n_)뿐이다: 통째로 버려도 잃는 칸이 없다", () => {
    const page = src("app/(app)/projects/[id]/lines/page.tsx");
    const form = page.slice(page.indexOf('<ActionForm id="bulk"'), page.indexOf("</ActionForm>", page.indexOf('<ActionForm id="bulk"')));
    expect([...form.matchAll(/<(input|select|textarea)\b[^>]*>/g)].filter((m) => !m[0].includes('type="hidden"'))).toEqual([]);
  });
  it("화면 조각을 못 받은 「일괄 저장」은 저장됐는지 서버에 묻고, 저장됐으면 되살리지 않는다", () => {
    const e = src("app/error.tsx");
    expect(e).toMatch(/const token = notRun \? undefined : rowsToken\(\);/);
    expect(e).toMatch(/if \(!d\.saved\) return restore\(\);\s*forgetSent\(\);\s*dropKept\(\);/);
    expect(e).toMatch(/notRun \? "저장은 되지 않았으니/); // 확실할 때만 「저장은 되지 않았다」고 한다
  });
  it("수량·일·조정만 바꾼 새 항목도 적어 두고, 자리를 못 찾은 것은 표 뒤에서 알린다", () => {
    expect(src("components/NewLineRows.tsx")).toMatch(/useRowKeep\(f, \(\) => \(changedOf\(v\) \?/);
    const page = src("app/(app)/projects/[id]/lines/page.tsx");
    expect(page.indexOf("<KeptRowsNote")).toBeGreaterThan(page.indexOf("<NewLineRows"));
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
