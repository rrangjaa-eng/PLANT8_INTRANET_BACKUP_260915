/**
 * 인쇄 막기와 인쇄 「열람」 기록이 실제로 하는 일. 부품을 움직이고(runHooks) 기록은 시험 DB 에 남은 줄로 본다.
 * 예전엔 원본 글자에 그 말이 있는지로만 봐, 말은 그대로인데 하는 일이 달라져도 몰랐다.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const at = vi.hoisted(() => {
  const g = globalThis as Record<string, unknown>;
  const html = new Map<string, string>();
  // 부품 파일이 읽힐 때 이미 창이 있어야 한다: 뒤로·앞으로 가기를 그때부터 듣는다(PrintButton)
  g.window = Object.assign(new EventTarget(), { print: () => undefined, setTimeout: (f: () => void) => setTimeout(f), clearTimeout: (n: number) => clearTimeout(n) });
  g.document = {
    documentElement: {
      hasAttribute: (a: string) => html.has(a),
      getAttribute: (a: string) => html.get(a) ?? null,
      setAttribute: (a: string, v: string) => void html.set(a, v),
      removeAttribute: (a: string) => void html.delete(a),
      toggleAttribute: (a: string, on: boolean) => void (on ? html.set(a, "") : html.delete(a)),
    },
  };
  g.location = { pathname: "/payments/request" };
  return { html, refresh: vi.fn(), me: null as unknown };
});
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
vi.mock("server-only", () => ({}));
const router = { refresh: at.refresh };
vi.mock("next/navigation", () => ({ useRouter: () => router, redirect: () => undefined, unstable_rethrow: () => undefined }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/session", () => ({ requireUser: async () => at.me, currentUser: async () => at.me }));

import { notePaymentPrint } from "@/app/(app)/payments/actions";
import { markDirty, syncDirty, unmarkDirty } from "@/components/dirtyForms";
import { PrintButton, PrintUnsaved, UnsavedPage } from "@/components/PrintButton";
import { PrintSeen } from "@/components/PrintSeen";
import { VIEW_ACTION } from "@/lib/audit";
import { exec, pool, rows } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { holdEmpty, markStale, PRINT_BLOCKED, PRINT_STALE, UNSAVED_RECHECK } from "@/lib/unsaved";
import { dbUp } from "./dbUp";
import { endTransitions, mount } from "./runHooks";

const print = () => window.dispatchEvent(new Event("beforeprint"));
const form = () => ({ dataset: {}, isConnected: true, getAttribute: () => "post" }) as unknown as HTMLFormElement;
const button = (p: { label?: string; off?: string } = {}) => {
  const on = mount(PrintButton, p);
  const el = () => on.all().find((e) => e.type === "button")!.props;
  return { ...on, now: () => [el().disabled, el().children], wait: () => el()["data-wait"], press: () => el().onClick() };
};
const made: { unmount: () => void }[] = [];
const keep = <T extends { unmount: () => void }>(x: T): T => (made.push(x), x);

beforeAll(() => window.addEventListener(UNSAVED_RECHECK, syncDirty)); // 화면에서는 InputGuard 가 듣는다
beforeEach(() => at.refresh.mockClear());
afterEach(() => {
  for (const x of made.splice(0)) x.unmount();
  unmarkDirty();
  endTransitions();
  expect([...at.html.keys()]).toEqual([]); // 표시가 다음 화면에 남지 않는다
});

describe("인쇄를 막는다", () => {
  it("적던 폼이 있으면 막고, 저장하면 풀린다", () => {
    const b = keep(button({ label: "출력" })), said = keep(mount(PrintUnsaved, {}));
    expect(b.now()).toEqual([false, "출력"]);
    const f = form();
    markDirty(f);
    expect(b.now()).toEqual([true, "저장 뒤 인쇄"]);
    expect(b.all().filter((e) => e.type !== "button" || e.props.title)).toEqual([]); // 단추 하나뿐, 옆 안내·풍선 글 없음
    expect(said.all()[0].props.children).toBe(PRINT_BLOCKED);
    unmarkDirty(f);
    expect(b.now()).toEqual([false, "출력"]);
  });
  it("서버가 다시 채워 보낸 화면은 떠 있는 동안 막는다", () => {
    const b = keep(button());
    const page = mount(UnsavedPage, { when: true });
    expect(b.now()).toEqual([true, "저장 뒤 인쇄"]);
    page.unmount();
    expect(b.now()).toEqual([false, "인쇄"]);
    keep(mount(UnsavedPage, { when: false }));
    expect(b.now()).toEqual([false, "인쇄"]);
  });
  it("찍을 것이 없는 화면은 Ctrl+P 로 찍히는 글도 그 까닭이다", () => {
    const said = keep(mount(PrintUnsaved, {})), b = keep(button({ off: "항목이 없습니다." }));
    expect(b.now()).toEqual([true, "인쇄"]);
    expect(said.all()[0].props.children).toBe("항목이 없습니다.");
  });
  it("막지 않았으면 단추가 인쇄 창을 연다", () => {
    const open = vi.spyOn(window, "print");
    keep(button()).press();
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("뒤로·앞으로 가서 되살아난 화면", () => {
  const next = () => new Promise((r) => setTimeout(r, 5));
  it("새로 받을 때까지 막고, 다 받으면 푼다", async () => {
    window.dispatchEvent(new Event("popstate"));
    const said = keep(mount(PrintUnsaved, {})), b = keep(button());
    expect(b.now()).toEqual([true, "인쇄"]);
    expect(b.wait()).toBe("새로 불러오는 중");
    expect(said.all()[0].props.children).toBe(PRINT_STALE);
    await next();
    expect(at.refresh).toHaveBeenCalledTimes(1);
    expect(b.now()[0]).toBe(true);
    endTransitions();
    expect(b.now()).toEqual([false, "인쇄"]);
  });
  it("브라우저가 문서째 되살린 화면도 새로 받는다. 처음 연 화면은 그대로 둔다", async () => {
    keep(mount(PrintUnsaved, {}));
    const show = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event("pageshow"), { persisted }));
    show(false);
    await next();
    expect(at.refresh).not.toHaveBeenCalled();
    show(true);
    await next();
    expect(at.refresh).toHaveBeenCalledTimes(1);
    endTransitions();
  });
  it("다 받기 전에 떨어졌으면 다시 붙을 때 새로 받는다", async () => {
    window.dispatchEvent(new Event("popstate"));
    mount(PrintUnsaved, {}).unmount();
    keep(mount(PrintUnsaved, {}));
    await next();
    expect(at.refresh).toHaveBeenCalledTimes(1);
    endTransitions();
  });
});

describe("인쇄했다고 알린다", () => {
  it("인쇄할 때마다 알리고, 화면을 떠나면 알리지 않는다", () => {
    const note = vi.fn(async () => undefined);
    const on = mount(PrintSeen, { note });
    expect(note).not.toHaveBeenCalled();
    print();
    print();
    expect(note).toHaveBeenCalledTimes(2);
    on.unmount();
    print();
    expect(note).toHaveBeenCalledTimes(2);
  });
  it("막혀서 안내문만 찍힐 때는 까닭이 무엇이든 알리지 않는다", () => {
    const note = vi.fn(async () => undefined);
    keep(mount(PrintSeen, { note }));
    const f = form();
    markDirty(f);
    print();
    unmarkDirty(f);
    markStale(true);
    print();
    markStale(false);
    const free = holdEmpty("항목이 없습니다.");
    print();
    free();
    expect(note).not.toHaveBeenCalled();
    print();
    expect(note).toHaveBeenCalledTimes(1);
  });
  it("알리지 못해도 인쇄는 그대로 된다", async () => {
    keep(mount(PrintSeen, { note: async () => { throw new Error("끊김"); } }));
    expect(print()).toBe(true);
    await new Promise((r) => setTimeout(r, 5)); // 놓친 오류가 있으면 시험이 실패한다
  });
});

describe("인쇄 「열람」 기록", () => {
  let PAY = 0;
  const who = (o: Partial<Member>): Member => ({ neo_no: 1, neo_id: "__t_writer", neo_name: "시험", neo_team: "기획실", neo_subteam: "__t팀", neo_manager: "", neo_auth: 1, neo_mail: null, ...o });
  const log = () => rows<{ actor_id: string; target_num: number; detail: unknown }>("SELECT actor_id, target_num, detail FROM app_audit_log WHERE kind = 'payment' AND action = ? AND target_num = ?", [VIEW_ACTION, PAY]);
  const clean = async () => {
    if (PAY) await exec("DELETE FROM app_audit_log WHERE kind = 'payment' AND target_num = ?", [PAY]);
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE pay_wirteid = '__t_writer'");
  };
  let up = false;
  beforeAll(async () => {
    up = await dbUp();
    if (!up) return;
    await clean();
    PAY = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money, pay_wirteid, com_name) VALUES (0, '1000', '__t_writer', '시험업체')")).insertId;
  });
  afterAll(async () => {
    if (up) await clean();
    await pool().end();
  });

  it("볼 수 있는 사람이 인쇄하면 한 줄 남고, 볼 수 없는 사람·없는 번호는 남지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    at.me = who({ neo_id: "__t_other" });
    await notePaymentPrint(PAY);
    expect(await log()).toHaveLength(0);
    at.me = who({});
    for (const bad of [0, -1, 1.5, NaN]) await notePaymentPrint(bad);
    await notePaymentPrint(PAY);
    await notePaymentPrint(PAY); // 곧바로 또 찍은 것은 같은 열람이다
    const got = await log();
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ actor_id: "__t_writer", target_num: PAY });
    expect(JSON.stringify(got[0].detail)).toContain("인쇄");
  });
});
