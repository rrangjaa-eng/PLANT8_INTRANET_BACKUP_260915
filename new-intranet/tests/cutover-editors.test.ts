/**
 * 전환 예약을 누른 순간 「최근 저장한 사람」을 다시 본다(settings/sync/actions.ts).
 * 화면을 연 뒤 저장을 시작한 사람이 있으면 예약하지 않고, 새 명단을 보인 뒤 다시 누르면 예약한다.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ editors: [] as { id: string; name: string }[], request: vi.fn(async (_by: string, _ref: string, _seen: string, check: () => Promise<string | null>) => check()), audit: vi.fn(async () => {}) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ requireAdminTeam: async () => ({ neo_id: "a", neo_name: "관리" }) }));
vi.mock("@/lib/action", () => ({ run: (_: FormData, f: () => unknown) => f() }));
vi.mock("@/lib/audit", () => ({ audit: h.audit, recentEditors: async () => h.editors }));
vi.mock("@/lib/cutover", () => ({ CUTOVER_KEEP: "", CUTOVER_QUIET_MIN: 20, requestCutover: h.request, cancelCutover: vi.fn(), ackOldInput: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: (to: string) => { throw new Error(decodeURIComponent(to.replaceAll("+", " "))); } }));
import { requestCutoverAction } from "@/app/(app)/settings/sync/actions";

const press = async (seen: string[]) => {
  const fd = new FormData();
  fd.set("confirm", "전환");
  fd.set("dump_ref", "sync/20261228T100000Z.sql.gz");
  for (const id of seen) fd.append("editor", id);
  return requestCutoverAction(fd).then(() => "", (e: Error) => e.message);
};

describe("전환 예약을 누를 때 최근 저장한 사람 다시 보기", () => {
  beforeEach(() => { h.editors = []; h.request.mockClear(); });
  it("화면에 없던 사람이 저장했으면 이름을 보이고 예약하지 않는다", async () => {
    h.editors = [{ id: "u1", name: "홍길동" }, { id: "u2", name: "김새로" }];
    const to = await press(["u1"]);
    expect(to).toContain("김새로");
    expect(to).not.toContain("홍길동");
    expect(to).not.toContain("전환을 예약했습니다");
  });
  it("화면에서 본 사람뿐이거나 줄었으면 예약한다", async () => {
    h.editors = [{ id: "u1", name: "홍길동" }];
    expect(await press(["u1", "u2"])).toContain("전환을 예약했습니다");
    expect(h.request).toHaveBeenCalledTimes(1);
  });
});
