/** 「이관」 화면이 실제로 그리는 것: 어느 항목을 이관하는지, 저장에 실리는 지문, 칸의 기본값, 다른 항목 고르기. 저장 쪽은 tests/reserve-stage2.test.ts */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ after: true, list: [] as unknown[], clients: [] as unknown[], projects: [] as unknown[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ redirect: () => undefined, unstable_rethrow: () => undefined, useRouter: () => ({}), usePathname: () => "", useSearchParams: () => new URLSearchParams() }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/db", async (orig) => ({ ...(await orig<typeof import("@/lib/db")>()), snapshot: (f: () => unknown) => f() })); // 자료는 모두 아래에서 정한다: DB 가 없어도 돈다
vi.mock("@/lib/session", () => ({ requireAdminTeam: async () => ({ neo_id: "a" }), requireUser: async () => ({ neo_id: "a", neo_manager: "admin", neo_subteam: "관리팀" }) }));
vi.mock("@/lib/settings", async (orig) => ({ ...(await orig<typeof import("@/lib/settings")>()), getSettings: async () => ({ ...(await import("@/lib/settingsRules")).DEFAULTS, reserveOn: true }) }));
vi.mock("@/lib/cutover", async (orig) => ({ ...(await orig<typeof import("@/lib/cutover")>()), cutoverDone: async () => h.after }));
vi.mock("@/lib/repo/reserve", async (orig) => ({
  ...(await orig<typeof import("@/lib/repo/reserve")>()), clientChoices: async () => h.clients, projectChoices: async () => h.projects, sameBillList: async () => [], manualReserveLines: async () => h.list,
  orphanCounts: async () => ({ bills: 0, fromGone: 0, usesGone: 0 }), ledgerTotals: async () => ({ left: 0, leftCount: 0, planned: 0, plannedCount: 0 }),
}));

import { readInvoices } from "@/lib/invoices";
import { leadingAmount } from "@/lib/money";
import { moveGroups, moveLeft, needsFix } from "@/lib/repo/reserve";

const project = (pro_num: number, rows: [string, string][], moved_n = 0) => {
  const inv = readInvoices({ invoice_money: JSON.stringify(rows.map((r) => r[0])), invoice_date: JSON.stringify(rows.map((r) => r[1])) });
  return { pro_num, project_name: `[2600${pro_num}] 리저브${pro_num}`, subteam: null, common_project: null, gone: 0, client: "", items: inv.items.map((i) => ({ ...i, amount: leadingAmount(i.money) })), moved: 0, moved_n, groups: moveGroups(inv), left: moveLeft(inv), fix: needsFix(inv) };
};
const draw = async (page: "new" | "list", q: Record<string, string>) => {
  const Page = (page === "new" ? await import("@/app/(app)/reserve/new/page") : await import("@/app/(app)/reserve/page")).default as (p: object) => Promise<React.ReactElement>;
  return Page({ searchParams: Promise.resolve(q) });
};
const html = async (q: Record<string, string>) => renderToStaticMarkup(await draw("new", q));
const value = (s: string, name: string) => /value="([^"]*)"/.exec(new RegExp(`<input[^>]*name="${name}"[^>]*>`).exec(s)?.[0] ?? "")?.[1];
const three = project(3, [["1,000", "2026.11.20"], ["2,000", "2026.11.20"], ["5,000", "2026.12.01"], ["7,000", ""]]);
beforeEach(() => { h.after = true; h.list = [three, project(4, [])]; h.clients = []; h.projects = []; });

it("전환 뒤: 주소가 가리킨 항목의 발행일·합계가 채워지고, 저장에는 그 항목의 지문과 원본 프로젝트가 실린다. 원본은 바꿀 수 없다", async () => {
  const g = three.groups;
  for (const [k, date, sum] of [[0, "2026-11-20", "3,000"], [1, "2026-12-01", "5,000"]] as const) {
    const s = await html({ moved: "3", line: g[k].mark });
    expect([value(s, "move"), value(s, "moved_from"), value(s, "total"), value(s, "amount")]).toEqual([g[k].mark, "3", sum, sum]);
    expect(s).toContain(date);
    expect(s).not.toContain('<select name="moved_from"');
    // 나머지 항목은 저마다의 주소로 고른다
    expect([...s.matchAll(/href="\/reserve\/new\?moved=3&amp;line=(\w+)"/g)].map((m) => m[1])).toEqual(g.filter((_, i) => i !== k).map((x) => x.mark));
    expect(s.match(/선택됨/g)?.length).toBe(1);
  }
  expect(value(await html({ moved: "3", line: g[2].mark }), "total")).toBe("7,000");
});
it("항목마다 적던 값을 따로 보관한다(다른 항목 화면에 채워지지 않게)", async () => {
  const keep = async (line: string) => /data-keep="([^"]*)"/.exec(await html({ moved: "3", line }))?.[1];
  expect(await keep(three.groups[0].mark)).not.toBe(await keep(three.groups[1].mark));
});
it("가리킨 항목이 이미 이관되었거나 바뀌었으면 등록 칸을 내지 않고 남은 항목을 고르게 한다", async () => {
  const s = await html({ moved: "3", line: "0123456789abcdef" });
  expect(s).toContain("그사이 바뀌었거나 이미 이관");
  expect(s).not.toContain('name="total"');
  expect(s.match(/&amp;line=/g)?.length).toBe(3);
  h.list = [];
  expect(await html({ moved: "3", line: "0123456789abcdef" })).toContain("이관할 항목이 없습니다");
});
it("화면을 연 뒤 취소 계산서가 입력되었으면 「이관할 항목이 없습니다」가 아니라 「계산서 수정」으로 보낸다", async () => {
  h.list = [project(3, [["10,000", "2026.11.20"], ["-3,000", "2026.12.01"]])];
  for (const q of [{ moved: "3" }, { moved: "3", line: three.groups[0].mark }] as Record<string, string>[]) {
    const s = await html(q);
    expect(s).toMatch(/취소 계산서가 있거나.*href="\/projects\/3\/edit"/);
    expect([s.includes("이관할 항목이 없습니다"), s.includes('name="total"')]).toEqual([false, false]);
  }
});
it("「계산서 등록」: 전환 뒤에는 계산서 항목이 없는 프로젝트만 이관 원본으로 고를 수 있고, 전환 전에는 모두 고른다", async () => {
  const picks = async (q = {}) => [...(/<select name="moved_from".*?<\/select>/.exec(await html(q))![0]).matchAll(/value="(\d+)"/g)].map((m) => m[1]);
  expect(await picks()).toEqual(["4"]);
  h.after = false;
  expect(await picks()).toEqual(["3", "4"]);
  const s = await html({ moved: "3" });
  expect([value(s, "move"), value(s, "total"), s.includes("이관할 계산서 항목")]).toEqual([undefined, "15,000", false]);
  expect(s).toMatch(/<option value="3" selected/);
});
it("「기존 수기 입력분」 표: 남은 항목이 있으면 첫 항목의 「이관」, 취소 계산서가 따로 있으면 「계산서 수정」만, 없으면 단추가 없다", async () => {
  h.list = [three, project(4, []), project(5, []  , 1), project(6, [["1,000", "2026.11.20"]], 1), project(7, [["9,000", "2026.11.20"], ["-1,000", "2026.12.01"]], 1)];
  /** 표는 async 부품 안에 있어 먼저 푼다 */
  const open = async (n: unknown): Promise<unknown> => {
    if (Array.isArray(n)) return Promise.all(n.map(open));
    if (!n || typeof n !== "object" || !("props" in n)) return n;
    const el = n as React.ReactElement<{ children?: unknown }>;
    if (typeof el.type === "function" && el.type.constructor.name === "AsyncFunction") return open(await (el.type as (p: object) => Promise<unknown>)(el.props));
    return { ...el, props: { ...el.props, children: await open(el.props.children) } };
  };
  const rows = async () => [...renderToStaticMarkup((await open(await draw("list", { tab: "manual" }))) as React.ReactElement).matchAll(/<tr>(?!<th).*?<\/tr>/g)].map((m) => m[0]);
  const all = await rows();
  expect(all.map((r) => /계산서 수정 필요|미이관|일부 미이관|이관 완료|이관할 항목 없음/.exec(r)?.[0])).toEqual(["미이관", "이관할 항목 없음", "이관 완료", "일부 미이관", "계산서 수정 필요"]);
  expect(all.map((r) => /<a class="btn mini" href="([^"]*)">([^<]*)/.exec(r)?.slice(1))).toEqual([[`/reserve/new?moved=3&amp;line=${three.groups[0].mark}`, "이관"], undefined, undefined, [expect.stringContaining("moved=6&amp;line="), "이관"], ["/projects/7/edit", "계산서 수정"]]);
  // 이미 이관한 계산서가 나중에 취소된 프로젝트가 있을 때만 리저브를 줄이도록 안내한다
  const hint = async () => renderToStaticMarkup((await open(await draw("list", { tab: "manual" }))) as React.ReactElement).includes("이미 이관한 계산서가 취소되었으면");
  expect(await hint()).toBe(true);
  h.list = h.list.slice(0, 4);
  expect(await hint()).toBe(false);
  h.list = [...h.list, project(7, [], 1)];
  h.after = false;
  expect((await rows()).map((r) => /<a class="btn mini" href="([^"]*)"/.exec(r)?.[1])).toEqual(["/reserve/new?moved=3", "/reserve/new?moved=4", undefined, undefined, undefined]);
});
it("「이관」은 그 프로젝트의 클라이언트를 미리 선택해 연다. 모르는 클라이언트면 비워 둔다 (44번)", async () => {
  const A = { code: "EXE", name: "예시전자" }, B = { code: "SMP", name: "샘플제약" };
  h.clients = [{ num: 10, name: "예시전자", client: A }, { num: 20, name: "샘플제약", client: B }];
  const open = async () => /<option value="(\d*)"[^>]* selected/.exec(/<select name="client_num".*?<\/select>/.exec(await html({ moved: "3", line: three.groups[0].mark }))![0])?.[1];
  h.projects = [{ value: "4", label: "4", client: A }, { value: "3", label: "3", client: { code: "smp", name: "샘플제약(주)" } }];
  expect(await open()).toBe("20");
  h.projects = [{ value: "3", label: "3", client: { code: "XX", name: "없는곳" } }];
  expect(await open()).toBe("");
});
