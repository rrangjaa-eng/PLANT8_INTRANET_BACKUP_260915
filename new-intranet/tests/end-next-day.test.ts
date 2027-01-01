/** 일정 창의 종료일 채우기(1-1 점검 37번): 밤을 넘기면 다음 날로 채워 보이고, 직접 입력한 종료일은 건드리지 않는다 (브라우저 없이) */
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
import { EndNextDay } from "@/app/(app)/inbox/EndNextDay";
import { REFILLED } from "@/components/ActionForm";
import { groupsOf, keptOf } from "@/components/keepGroup";
import { mount } from "./runHooks";

beforeEach(() => { vi.stubGlobal("window", new EventTarget()); });

function page(v: Partial<Record<string, string>> = {}) {
  const form = new EventTarget() as any, heard: string[] = [], cells: Record<string, any> = {};
  const send = (k: string, type: string) => { const e = new Event(type); Object.defineProperty(e, "target", { value: cells[k] }); form.dispatchEvent(e); };
  for (const k of ["kind", "start_date", "end_date", "start_time", "end_time"]) cells[k] = { value: v[k] ?? "", dispatchEvent: () => { heard.push(cells[k].value); send(k, "input"); } };
  form.elements = { namedItem: (k: string) => cells[k] };
  mount(EndNextDay, {}, { closest: () => form });
  const refill = (o: Record<string, string>) => { for (const [k, x] of Object.entries(o)) cells[k].value = x; window.dispatchEvent(new CustomEvent(REFILLED, { detail: form })); };
  return { form, heard, refill, end: () => cells.end_date.value, type: (k: string, x: string) => { cells[k].value = x; send(k, "input"); }, leave: (k: string) => send(k, "focusout") };
}
const night = { kind: "일정", start_date: "2027-01-20", start_time: "22:00" };

it("종료 시간이 더 이르면 다음 날로 채우고, 채운 것은 시작일과 시간을 따라 바뀌거나 비워진다", () => {
  const p = page(night);
  p.type("end_time", "02:00");
  expect([p.end(), p.heard]).toEqual(["2027-01-21", ["2027-01-21"]]);
  p.type("start_date", "2027-01-31");
  expect(p.end()).toBe("2027-02-01");
  p.type("end_time", "23:00");
  expect(p.end()).toBe("");
});
it("직접 입력한 종료일은 그대로 두고, 지우는 동안에는 채우지 않다가 칸을 떠날 때 채운다", () => {
  const p = page({ ...night, end_date: "2027-01-20" });
  p.type("end_time", "02:00");
  expect(p.end()).toBe("2027-01-20");
  p.type("end_date", "");
  expect(p.end()).toBe("");
  p.leave("end_date");
  expect(p.end()).toBe("2027-01-21");
  p.type("end_date", "2027-01-25");
  p.type("end_time", "23:00");
  expect(p.end()).toBe("2027-01-25");
});
it("휴일은 시간을 쓰지 않아 채우지 않고, 휴일로 바꾸면 채운 것을 비운다", () => {
  const p = page({ ...night, end_time: "02:00" });
  p.type("start_time", "22:30");
  expect(p.end()).toBe("2027-01-21");
  p.type("kind", "휴일");
  expect(p.end()).toBe("");
});
it("저장해 둔 밤샘 일정도 시작일을 옮기면 종료일이 따라온다. 여러 날 일정은 그대로다", () => {
  const p = page({ ...night, end_time: "02:00", end_date: "2027-01-21" });
  p.type("start_date", "2027-01-25");
  expect(p.end()).toBe("2027-01-26");
  const q = page({ ...night, end_time: "02:00", end_date: "2027-01-23" });
  q.type("start_date", "2027-01-19");
  expect(q.end()).toBe("2027-01-23");
});
it("저장이 거절돼 되채운 뒤에도 채웠던 종료일은 따라온다", () => {
  const p = page({ kind: "일정" });
  p.refill({ ...night, end_time: "02:00", end_date: "2027-01-21" });
  p.type("start_date", "2027-01-10");
  expect(p.end()).toBe("2027-01-11");
});
it("시작일을 지우고 다시 입력해도 저장해 둔 밤샘의 종료일이 따라온다", () => {
  const p = page({ ...night, start_date: "2027-01-31", end_time: "02:00", end_date: "2027-02-01" });
  p.type("start_date", "");
  expect(p.end()).toBe("2027-02-01");
  p.type("start_date", "2027-01-10");
  expect(p.end()).toBe("2027-01-11");
  p.type("end_time", ""); p.type("end_time", "03:00"); p.type("start_date", "2027-01-15");
  expect(p.end()).toBe("2027-01-16");
});
it("이 화면이 채운 종료일은 저장이 거절돼 창이 새로 서도, 밤을 넘기지 않게 되면 비워진다", () => {
  const p = page(night);
  p.type("end_time", "02:00");
  const kept = keptOf(groupsOf(p.form)[0].it)!, q = page({ kind: "일정" });
  expect([kept.mine, kept.text]).toEqual(["2027-01-21", ""]);
  groupsOf(q.form)[0].g.put(kept.orig, kept.mine);
  q.refill({ ...night, end_time: "02:00", end_date: "2027-01-21" });
  q.type("end_time", "23:00");
  expect(q.end()).toBe("");
});
it("1박 2일의 종료일은 시간만 고쳐 밤을 넘기지 않게 되어도 지우지 않는다(저장해 둔 것, 직접 입력한 것 모두)", () => {
  const trip = { kind: "일정", start_date: "2027-01-20", end_date: "2027-01-21", start_time: "14:00", end_time: "12:00" }, p = page(trip);
  p.type("end_time", "15:00");
  expect(p.end()).toBe("2027-01-21");
  const q = page({ ...trip, end_date: "", end_time: "" });
  q.type("end_date", "2027-01-21"); q.type("end_time", "12:00"); q.type("end_time", "15:00");
  expect(q.end()).toBe("2027-01-21");
  // 저장된 것을 시작일을 따라 옮긴 뒤에도 마찬가지다
  const r = page(trip);
  r.type("start_date", "2027-01-25"); r.type("end_time", "15:00");
  expect(r.end()).toBe("2027-01-26");
});
