/** 「전환 뒤 바뀐 것」 엑셀: 비교를 마치지 못했으면 화면처럼 파일에도 그 사실이 있는가 (DB 를 쓰지 않는다) */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  cut: { status: "done", closed_at: null } as Record<string, unknown> | null,
  state: null as Record<string, unknown> | null,
  health: null as Record<string, unknown> | null,
}));
vi.mock("@/lib/session", () => ({ requireAdminTeam: async () => undefined }));
vi.mock("@/lib/afterCutover", async (real) => ({ ...(await real<object>()), afterCutoverDiff: async () => ({ diff: [{ table: "fone_client", label: "클라이언트", added: 1, changed: 0, deleted: 0, rows: [], columns: [] }] }) }));
vi.mock("@/lib/cutover", async (real) => ({ ...(await real<object>()), getCutover: async () => h.cut, getSyncState: async () => h.state, syncHealth: async () => h.health }));

import { GET } from "@/app/(app)/settings/sync/after-cutover/csv/route";

const OK = { checked: { id: 1, run_at: "2026-12-29 10:05:00" }, failed: null };
const get = async (part: string) => {
  const r = await GET(new Request(`http://x/settings/sync/after-cutover/csv?part=${part}`));
  return { name: decodeURIComponent(r.headers.get("Content-Disposition")!.split("UTF-8''")[1]), first: (await r.text()).replace("\uFEFF", "").split("\r\n")[0] };
};
beforeEach(() => {
  h.cut = { status: "done", closed_at: null };
  h.state = { pending_ref: null, old_watched_ref: "a" };
  h.health = OK;
});

describe("비교를 마치지 못한 때 받은 엑셀", () => {
  it("새로 온 자료를 아직 견주지 못했으면 첫 줄과 파일 이름에 「확인 중」", async () => {
    h.state = { pending_ref: "b", old_watched_ref: "a" };
    const r = await get("old");
    expect(r.name).toContain("_확인 중");
    expect(r.first).toMatch(/^"?확인 중: 이 내용은 마지막으로 비교를 마친 자료의 것/);
  });
  it("마지막 비교가 실패했으면 「비교 실패」", async () => {
    h.health = { ...OK, failed: { id: 2, run_at: "2026-12-29 10:20:00" } };
    const r = await get("old");
    expect(r.name).toContain("_비교 실패");
    expect(r.first).toContain("비교 실패: ");
  });
  it("비교를 마쳤거나, 한 달 정리를 마쳤거나, 이 시스템 쪽 파일이면 적지 않는다", async () => {
    expect((await get("old")).first).toMatch(/^"?클라이언트/);
    h.state = { pending_ref: "b", old_watched_ref: "a" };
    expect((await get("live")).first).toMatch(/^"?클라이언트/);
    h.cut = { status: "done", closed_at: "2027-02-01 00:00:00" };
    expect(await get("old")).toEqual({ name: expect.not.stringContaining("확인 중"), first: expect.stringMatching(/^"?클라이언트/) });
  });
});
