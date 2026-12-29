/** 법인카드 수정: 날짜로 읽을 수 없는 옛 사용일은 빈칸으로만 두지 않고 저장된 글을 그대로 알린다(재-27) */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => "/cards", useSearchParams: () => new URLSearchParams() }));
vi.mock("@/lib/repo/masters", async (real) => ({ ...(await real<object>()), pickableCards: async () => [], pickableCates: async () => ({ c1: [], c2: [] }) }));
vi.mock("@/lib/repo/members", async (real) => ({ ...(await real<object>()), activeSubteams: async () => [] }));
vi.mock("@/lib/repo/projects", async (real) => ({ ...(await real<object>()), openProjectsFor: async () => [] }));
vi.mock("@/lib/repo/cards", async (real) => ({ ...(await real<object>()), cardUserNames: async () => ["가"], getCardReturn: async () => undefined }));
vi.mock("@/lib/settings", async () => ({ getSettings: async () => (await import("@/lib/settingsRules")).DEFAULTS }));

import { CardForm } from "@/app/(app)/cards/CardForm";
import { CardItems } from "@/app/(app)/cards/CardItems";

type Node = { type?: unknown; props?: Record<string, unknown> };
const find = (tree: unknown, type: unknown): Record<string, unknown> | undefined => {
  if (Array.isArray(tree)) return tree.map((x) => find(x, type)).find(Boolean);
  const n = tree as Node | null;
  return n?.props ? (n.type === type ? n.props : find(n.props.children, type)) : undefined;
};
const shown = async (used_date: string) => {
  const me = { neo_id: "x", neo_name: "가", neo_team: "기획실", neo_subteam: "가팀", neo_manager: "" } as never;
  const c = { num: 1, used_name: "가", used_date, used_money: "1000", neo_subteam: "가팀", card_gbn: "" } as never;
  return renderToStaticMarkup(createElement(CardItems, find(await CardForm({ me, c, back: "/cards" }), CardItems) as never));
};

describe("법인카드 수정 화면의 사용일", () => {
  it("읽을 수 없으면 저장된 글을 보이고 날짜를 고르게 한다", async () => {
    expect(await shown("4월말쯤")).toContain("저장된 사용일: 「4월말쯤」. 날짜를 선택해 주세요.");
  });
  it("읽을 수 있거나 비어 있으면 알리지 않는다", async () => {
    for (const d of ["2026.04.01", " "]) expect(await shown(d)).not.toContain("저장된 사용일");
  });
});
