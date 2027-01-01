/** 일정 창의 종료일 채우기(1-1 점검 37번): 밤을 넘기면 다음 날로 채워 보이고, 직접 입력한 종료일은 건드리지 않는다. 프로젝트의 행사일과 같은 부품이다(EventDates) */
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
vi.mock("@/app/(app)/clients/actions", () => ({ registerClient: async () => ({}) }));
import { REFILLED } from "@/components/ActionForm";
import { ClashNote } from "@/components/ClashNote";
import { EDITED, groupsOf, keptOf } from "@/components/keepGroup";
import { EventDates } from "@/components/ProjectPairs";
import { atOnce, mount } from "./runHooks";

class Field { constructor(public form: unknown) {} }
beforeAll(() => { vi.stubGlobal("HTMLInputElement", Field); });
beforeEach(() => { vi.stubGlobal("window", new EventTarget()); });

type V = { kind?: string; start?: string; end?: string; startTime?: string; endTime?: string };
/** 일정 창을 연다. kind 는 이 부품 밖의 칸이다 */
function page({ kind = "일정", start = "", end = "", startTime = "", endTime = "" }: V = {}, cal = true) {
  const cell = { name: "kind", value: kind }, form = Object.assign(new EventTarget(), { elements: { namedItem: () => cell } }) as any;
  const on = mount(EventDates, { cal, start, end, startTime, endTime }, new Field(form));
  const g = () => groupsOf(form)[0];
  return {
    ...on, form,
    now: () => ["start_date", "end_date", "start_time", "end_time"].map((n) => on.field(n).props.value),
    end: () => on.field("end_date").props.value as string,
    leave: () => on.field("end_date").props.onBlur(),
    /** 사람이 누르지 않고 종류가 바뀐다(되채우기·「그 값으로」) */
    set: (k: string) => { cell.value = k; },
    turn: (k: string) => { cell.value = k; const e = new Event("change"); Object.defineProperty(e, "target", { value: cell }); form.dispatchEvent(e); },
    kept: () => JSON.parse(JSON.stringify(keptOf(g().it))) as NonNullable<ReturnType<typeof keptOf>>,
    refill: (k: NonNullable<ReturnType<typeof keptOf>>) => g().g.put(k.orig, k.mine, k.open),
    clash: () => on.part(ClashNote)?.props as { other: string; onTake: () => void } | undefined,
  };
}
const night = { start: "2027-01-20", startTime: "22:00" };

it("종료 시간이 더 이르면 다음 날로 채우고, 채운 것은 시작일과 시간을 따라 바뀌거나 비워진다", () => {
  const p = page(night);
  p.type("end_time", "02:00");
  expect(p.end()).toBe("2027-01-21");
  p.type("start_date", "2027-01-31");
  expect(p.end()).toBe("2027-02-01");
  p.type("end_time", "23:00");
  expect(p.end()).toBe("");
});
it("직접 입력한 종료일은 그대로 두고, 지우는 동안에는 채우지 않다가 칸을 떠날 때 채운다", () => {
  const p = page({ ...night, end: "2027-01-20" });
  p.type("end_time", "02:00");
  expect(p.end()).toBe("2027-01-20");
  p.type("end_date", "");
  expect(p.end()).toBe("");
  p.leave();
  expect(p.end()).toBe("2027-01-21");
  p.type("end_date", "2027-01-25");
  p.type("end_time", "23:00");
  expect(p.end()).toBe("2027-01-25");
});
it("채운 날짜를 직접 다시 입력하면 입력한 것이 되어, 시간을 고쳐도 비우지 않는다", () => {
  const p = page(night);
  p.type("end_time", "02:00");
  p.type("end_date", ""); p.type("end_date", "2027-01-21");
  p.type("end_time", "23:00");
  expect(p.end()).toBe("2027-01-21");
});
it("휴일은 시간을 쓰지 않아 채우지 않고, 휴일로 바꾸면 채운 것을 비우고 되돌리면 다시 채운다", () => {
  const p = page({ ...night, endTime: "02:00" });
  p.type("start_time", "22:30");
  expect(p.end()).toBe("2027-01-21");
  p.turn("휴일");
  expect(p.end()).toBe("");
  p.type("start_date", "2027-01-25");
  expect(p.end()).toBe("");
  p.turn("일정");
  expect(p.end()).toBe("2027-01-26");
});
it("저장해 둔 밤샘 일정도 시작일을 옮기면 종료일이 따라온다. 여러 날 일정은 그대로다", () => {
  const p = page({ ...night, endTime: "02:00", end: "2027-01-21" });
  p.type("start_date", "2027-01-25");
  expect(p.end()).toBe("2027-01-26");
  const q = page({ ...night, endTime: "02:00", end: "2027-01-23" });
  q.type("start_date", "2027-01-19");
  expect(q.end()).toBe("2027-01-23");
});
it("시작일을 지우고 다시 입력해도 저장해 둔 밤샘의 종료일이 따라온다", () => {
  const p = page({ ...night, start: "2027-01-31", endTime: "02:00", end: "2027-02-01" });
  p.type("start_date", "");
  expect(p.end()).toBe("2027-02-01");
  p.type("start_date", "2027-01-10");
  expect(p.end()).toBe("2027-01-11");
  p.type("end_time", ""); p.type("end_time", "03:00"); p.type("start_date", "2027-01-15");
  expect(p.end()).toBe("2027-01-16");
});
it("밤을 넘기지 않는 채로 시작일을 옮겼으면, 그 뒤 시간을 넣어도 남아 있던 종료일을 바꾸지 않는다", () => {
  const p = page({ ...night, endTime: "02:00", end: "2027-01-21" });
  p.type("end_time", "");
  p.type("start_date", "2027-01-18");
  expect(p.end()).toBe("2027-01-21");
  p.type("end_time", "02:00");
  expect(p.end()).toBe("2027-01-21");
});
it("저장이 거절돼 창이 새로 서면 네 칸이 한꺼번에 돌아온다: 직접 입력한 종료일이 당겨지지 않고, 채운 것은 시간을 따라 비워진다", () => {
  const p = page();
  p.type("start_date", "2027-01-20"); p.type("end_date", "2027-01-23"); p.type("start_time", "22:00"); p.type("end_time", "02:00");
  const q = page();
  q.refill(p.kept()); q.turn("일정"); // FormKeeper 는 묶음과 종류 칸을 저마다 되채운다
  expect(q.now()).toEqual(["2027-01-20", "2027-01-23", "22:00", "02:00"]);
  const r = page(night);
  r.type("end_time", "02:00");
  const s = page(night);
  s.refill(r.kept());
  expect(s.end()).toBe("2027-01-21");
  s.type("end_time", "23:00");
  expect(s.end()).toBe("");
});
it("저장해 둔 하루 일정의 종료일을 길게 고친 것도 되채운 그대로다", () => {
  const was = { ...night, endTime: "02:00", end: "2027-01-21" }, p = page(was);
  p.type("start_date", "2027-01-19"); p.type("end_date", "2027-01-22");
  const q = page(was);
  q.refill(p.kept()); q.turn("일정");
  expect(q.now()).toEqual(["2027-01-19", "2027-01-22", "22:00", "02:00"]);
});
it("다른 사람과 겹쳤으면 네 칸을 섞지 않고 알리고, 「그 값으로」 받은 종료일은 시간을 고쳐도 비우지 않는다", () => {
  const p = page(night);
  p.type("end_time", "02:00");
  const q = page({ start: "2027-01-20", end: "2027-01-21", startTime: "14:00", endTime: "12:00" });
  q.refill(p.kept());
  expect(q.now()).toEqual(["2027-01-20", "2027-01-21", "22:00", "02:00"]);
  expect(q.clash()?.other).toBe("2027.01.20 14:00 ~ 2027.01.21 12:00");
  q.clash()!.onTake();
  q.type("end_time", "15:00");
  expect(q.now()).toEqual(["2027-01-20", "2027-01-21", "14:00", "15:00"]);
});
it("1박 2일의 종료일은 시간만 고쳐 밤을 넘기지 않게 되어도 지우지 않는다(저장해 둔 것, 직접 입력한 것 모두)", () => {
  const trip = { start: "2027-01-20", end: "2027-01-21", startTime: "14:00", endTime: "12:00" }, p = page(trip);
  p.type("end_time", "15:00");
  expect(p.end()).toBe("2027-01-21");
  const q = page({ ...trip, end: "", endTime: "" });
  q.type("end_date", "2027-01-21"); q.type("end_time", "12:00"); q.type("end_time", "15:00");
  expect(q.end()).toBe("2027-01-21");
  // 저장된 것을 시작일을 따라 옮긴 뒤에도 마찬가지다
  const r = page(trip);
  r.type("start_date", "2027-01-25"); r.type("end_time", "15:00");
  expect(r.end()).toBe("2027-01-26");
});
it("사람이 정한 종료일은 시작일을 바꾸는 사이 밤을 넘긴 다음 날과 같아져도 움직이지 않는다(저장된 것·직접 입력한 것, 일정·프로젝트 모두)", () => {
  for (const cal of [true, false]) {
    const long = { ...night, endTime: "02:00", end: "2027-01-23" }, p = page(long, cal);
    for (const d of ["2027-01-22", "2027-01-20", "2027-01-22", "", "2027-01-19"]) { p.type("start_date", d); expect(p.end()).toBe("2027-01-23"); }
    const q = page({ ...night, endTime: "02:00" }, cal);
    q.type("end_date", "2027-01-23");
    for (const d of ["2027-01-22", "2027-01-20"]) { q.type("start_date", d); expect(q.end()).toBe("2027-01-23"); }
    // 시간을 바꿔 같아져도 마찬가지고, 되채운 뒤에도 이어진다
    const r = page({ ...night, start: "2027-01-22", startTime: "", endTime: "", end: "2027-01-23" }, cal);
    r.type("start_time", "22:00"); r.type("end_time", "02:00");
    const s = page({ ...night, start: "2027-01-22", startTime: "", endTime: "", end: "2027-01-23" }, cal);
    s.refill(r.kept());
    s.type("start_date", "2027-01-20");
    expect(s.end()).toBe("2027-01-23");
  }
});
const told = (p: ReturnType<typeof page>) => window.dispatchEvent(new CustomEvent(REFILLED, { detail: p.form }));
/** fn 이 적던 것으로 센 횟수 */
const edits = (fn: () => void) => { let n = 0; const add = () => { n++; }; window.addEventListener(EDITED, add); fn(); window.removeEventListener(EDITED, add); return n; };
it("종류가 누르지 않고 바뀌어도(되채우기, 「그 값으로」) 휴일이면 채운 종료일을 비우고, 고친 것이 없으면 아무것도 하지 않는다", () => {
  const p = page(night);
  p.type("end_time", "02:00");
  p.set("휴일"); told(p);
  expect(p.end()).toBe("");
  p.set("일정"); told(p);
  expect(p.end()).toBe("2027-01-21");
  const q = page({ ...night, endTime: "02:00", end: "2027-01-21" });
  expect(edits(() => { q.set("휴일"); told(q); q.leave(); })).toBe(0);
  expect(q.end()).toBe("2027-01-21");
});
it("「그 값으로」로 종류를 바꾼 뒤 처음 고친 날짜도, 같은 순간에 되채운 날짜도 옛 값으로 덮이지 않는다", () => {
  const p = page(night);
  p.type("end_time", "02:00");
  atOnce(() => { p.set("휴일"); told(p); });
  p.type("start_date", "2027-01-25");
  expect([p.now()[0], p.end()]).toEqual(["2027-01-25", ""]);
  const mine = page(night);
  mine.type("end_time", "02:00"); mine.type("start_date", "2027-01-28");
  const r = page(night);
  atOnce(() => { r.refill(mine.kept()); told(r); });
  expect([r.now()[0], r.end()]).toEqual(["2027-01-28", "2027-01-29"]);
});
it("다른 사람이 휴일로 바꾼 일정에 내 밤샘이 되채워져도 이틀 휴일이 되지 않는다", () => {
  const p = page(night);
  p.type("end_time", "02:00");
  const q = page({ ...night, kind: "휴일" });
  atOnce(() => { q.refill(p.kept()); told(q); });
  expect(q.end()).toBe("");
});
it("빈 종료일 칸을 지나가기만 하면 고친 것으로 세지 않는다", () => {
  const p = page({ start: "2027-01-20" });
  expect(edits(() => p.leave())).toBe(0);
  p.type("start_time", "10:00");
  expect(edits(() => p.leave())).toBe(0);
});
it("종료일을 지우는 동안 칸의 change 가 와도 채우지 않는다", () => {
  const p = page(night);
  p.type("end_time", "02:00"); p.type("end_date", "");
  const e = new Event("change"); Object.defineProperty(e, "target", { value: { name: "end_date" } }); p.form.dispatchEvent(e);
  expect(p.end()).toBe("");
  p.leave();
  expect(p.end()).toBe("2027-01-21");
});
it("시작일을 지웠다 같은 날짜로 넣은 것은 옮긴 것이 아니다: 밤을 넘기게 되면 종료일이 다시 따라온다", () => {
  const p = page({ ...night, endTime: "02:00", end: "2027-01-21" });
  p.type("end_time", ""); p.type("start_date", ""); p.type("start_date", "2027-01-20"); p.type("end_time", "02:00");
  p.type("start_date", "2027-01-25");
  expect(p.end()).toBe("2027-01-26");
});
