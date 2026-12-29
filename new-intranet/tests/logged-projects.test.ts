/** 전환 화면의 가져오기 기록: 지금 있는 프로젝트만 링크를 건다. 전환이 프로젝트 표를 갈아 끼우는 중이면 표를 읽지 않아 화면이 뜬다 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ rows: vi.fn(async (_sql: string, _p?: unknown[]) => [{ pro_num: 12 }]) }));
vi.mock("@/lib/db", async (orig) => ({ ...(await orig<object>()), rows: h.rows }));
import { loggedProjects } from "@/lib/cutover";

const log = [{ tbl: "fone_project", pk: "12" }, { tbl: "fone_project", pk: "13" }, { tbl: "fone_project", pk: "12" }, { tbl: "fone_partners", pk: "14" }];

describe("가져오기 기록의 프로젝트 링크", () => {
  beforeEach(() => h.rows.mockClear());
  it("기록의 프로젝트 번호만 한 번에 물어, 있는 것만 돌려준다", async () => {
    expect([...(await loggedProjects(log, undefined))]).toEqual(["12"]);
    expect(h.rows.mock.calls.map((c) => c[1])).toEqual([[[12, 13]]]);
    expect([...(await loggedProjects(log, { status: "done", from_broken: 0 }))]).toEqual(["12"]);
  });
  it("전환 진행 중·멈춤·멈춤에서 다시 예약했을 때와 프로젝트 기록이 없을 때는 표를 읽지 않는다", async () => {
    for (const cut of [{ status: "running", from_broken: 0 }, { status: "broken", from_broken: 0 }, { status: "requested", from_broken: 1 }] as const)
      expect((await loggedProjects(log, cut)).size).toBe(0);
    expect((await loggedProjects([{ tbl: "fone_partners", pk: "14" }], undefined)).size).toBe(0);
    expect(h.rows).not.toHaveBeenCalled();
  });
});
