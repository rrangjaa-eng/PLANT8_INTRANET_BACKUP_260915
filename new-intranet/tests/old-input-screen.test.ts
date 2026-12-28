/** 「자료 가져오기·전환」·「전환 뒤 바뀐 것」 화면: 전환 뒤 예전 인트라넷 비교를 마쳤을 때만 「입력 없음」이라고 한다 */
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

type Log = { id: number; run_at: string; kind: string; tbl: string; pk: string; detail: string };
const s = vi.hoisted(() => ({ state: {} as Record<string, unknown>, health: {} as { checked: unknown; failed: unknown } }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ requireAdminTeam: async () => ({ neo_id: "adm" }) }));
vi.mock("@/app/(app)/settings/sync/actions", () => ({ ackOldInputAction: "/ack", cancelCutoverAction: "/x", requestCutoverAction: "/x" }));
vi.mock("@/components/ActionForm", () => ({ ActionForm: ({ children }: { children: ReactNode }) => createElement("form", null, children) }));
vi.mock("@/components/Flash", () => ({ Flash: () => null }));
vi.mock("@/lib/cutover", async (orig) => ({
  ...(await orig<typeof import("@/lib/cutover")>()),
  getCutover: async () => ({ status: "done", finished_at: "2026-12-20 10:00:00", closed_at: null, report: null }),
  getSyncState: async () => s.state,
  syncHealth: async () => s.health,
  recentSyncLog: async () => [],
}));
vi.mock("@/lib/afterCutover", async (orig) => ({ ...(await orig<typeof import("@/lib/afterCutover")>()), afterCutoverDiff: async () => ({ diff: [] }) }));
import SyncPage from "@/app/(app)/settings/sync/page";

const log = (id: number, run_at: string, detail: string): Log => ({ id, run_at, kind: "", tbl: "", pk: "", detail });
const html = async () => renderToStaticMarkup((await SyncPage({ searchParams: Promise.resolve({}) })) as ReactElement);
const NONE = "예전 인트라넷 입력 없음";
const F = "a".repeat(64);

describe("전환 뒤 예전 인트라넷 비교 표시", () => {
  beforeEach(() => {
    s.state = { imported_ref: "sync/20261220T000000Z.fp.txt", pending_ref: null, checked_at: "2026-12-28 11:50:00", old_input_ref: null, old_input_note: null, old_input_sig: null, old_watched_ref: null, old_input_ack_at: null, old_input_ack_note: null };
    s.health = { checked: log(5, "2026-12-28 10:20:00", "확인"), failed: null };
  });
  it("비교를 마쳤으면 「입력 없음」과 마친 때(버킷을 본 때가 아니라)를 보인다", async () => {
    const h = await html();
    expect(h).toContain(NONE);
    expect(h).toContain("마지막으로 비교를 마친 때 2026.12.28 10:20");
    expect(h).not.toContain("2026.12.28 11:50");
  });
  it("마지막 회차가 실패했으면 「비교 실패」와 내용, 새 자료를 못 봤거나 한 번도 안 봤으면 「확인 중」. 「입력 없음」은 없다", async () => {
    s.health.failed = log(6, "2026-12-28 10:35:00", "받지 못함 이유");
    let h = await html();
    expect(h).toContain("비교 실패");
    expect(h).toContain("받지 못함 이유");
    expect(h).not.toContain(NONE);
    s.health.failed = null;
    s.state.pending_ref = "sync/20261228T010000Z.fp.txt";
    h = await html();
    expect(h).toContain("확인 중");
    expect(h).toContain("2026.12.28 10:00");
    expect(h).not.toContain(NONE);
    s.state.pending_ref = null;
    s.health.checked = null;
    h = await html();
    expect(h).toContain("확인 중");
    expect(h).not.toContain(NONE);
  });
  it("「확인함」은 화면이 보인 경고(덤프)를 보내고 내용 지문은 화면에 없다. 비교를 마치지 못했으면 단추 대신 안내한다", async () => {
    Object.assign(s.state, { old_input_ref: "sync/20261228T000000Z.fp.txt", old_watched_ref: "sync/20261228T000000Z.fp.txt", old_input_note: "페이먼트 수정 2", old_input_sig: F });
    const shown = await html();
    expect(shown).toContain('name="ref" value="sync/20261228T000000Z.fp.txt"');
    expect(shown).not.toContain(F);
    // 새 자료를 아직 비교하지 못했거나 마지막 회차가 실패했으면 단추 대신 안내
    s.state.pending_ref = "sync/20261228T010000Z.fp.txt";
    expect(await html()).not.toContain('name="ref"');
    s.state.pending_ref = null;
    s.health.failed = log(6, "2026-12-28 10:35:00", "이유");
    const f = await html();
    expect(f).not.toContain('name="ref"');
    expect(f).toContain("비교를 마친 뒤에 「확인함」 단추가 보입니다");
    s.health.failed = null;
    // 지문이 아직 없는(sql/098 전에 적힌) 경고도 화면이 보인 그 경고로 확인할 수 있다
    s.state.old_input_sig = null;
    const h = await html();
    expect(h).toContain("예전 인트라넷 입력 있음");
    expect(h).toContain('name="ref"');
  });
  it("「전환 뒤 바뀐 것」도 비교를 마치지 못했으면 예전 쪽을 「없습니다」라고 하지 않는다", async () => {
    const page = (await import("@/app/(app)/settings/sync/after-cutover/page")).default;
    // 안쪽 부품이 비동기라 결과를 풀어 그린다
    const parts = async () => {
      const root = (await page()) as ReactElement<{ children: ReactNode[] }>;
      const old = root.props.children.at(-1) as ReactElement<object> & { type: (p: object) => Promise<ReactElement> };
      return renderToStaticMarkup(await old.type(old.props));
    };
    expect(await parts()).toContain("없습니다.");
    s.state.pending_ref = "sync/20261228T010000Z.fp.txt";
    const h = await parts();
    expect(h).toContain("확인 중");
    expect(h).not.toContain("없습니다.");
  });
});
