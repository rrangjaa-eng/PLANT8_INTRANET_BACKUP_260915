/** 전환을 기다리는 화면이 스스로 다시 묻는 답(lib/cutoverWatch): 기다릴 때만 묻고, 상태가 바뀌면 값이 달라져 화면을 다시 그린다 */
import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { type Cutover, cutoverSeen, syncPaceOf } from "@/lib/cutover";
import { CUTOVER_DONE, watchOf } from "@/lib/cutoverWatch";
import { nowKst } from "@/lib/dates";

const cut = (status: Cutover["status"], over: Partial<Cutover> = {}) =>
  ({ status, requested_at: "2027-01-30 18:00:00", started_at: null, finished_at: null, base_ref: "", ...over }) as Cutover;
const at = (c: Cutover | null) => watchOf(syncPaceOf(c, { checked_at: nowKst(), imported_ref: null }, { checked: null, failed: null }), cutoverSeen(c));

describe("전환을 기다리는 화면", () => {
  it("예약됨·진행 중·끊긴 것으로 보임만 기다린다", () => {
    const wait = {
      none: at(null), canceled: at(cut("canceled")), failed: at(cut("failed")), broken: at(cut("broken")), done: at(cut("done")),
      requested: at(cut("requested")), running: at(cut("running", { started_at: nowKst() })), overrun: at(cut("running", { started_at: "2027-01-01 00:00:00" })),
    };
    expect(Object.entries(wait).filter(([, w]) => w.wait).map(([k]) => k)).toEqual(["requested", "running", "overrun"]);
    expect(wait.done.status).toBe("완료");
  });
  it("상태가 바뀔 때마다 값이 달라지고, 그대로면 같다", () => {
    const run = cut("running", { started_at: nowKst() });
    const seen = [cut("requested"), run, cut("running", { started_at: "2027-01-01 00:00:00" }), cut("done", { finished_at: nowKst() }), cut("failed", { finished_at: nowKst() })].map((c) => at(c).seen);
    expect(new Set(seen).size).toBe(seen.length);
    expect(at(run).seen).toBe(at(run).seen);
  });
  it("끝난 뒤 안내의 글자와 주소가 그 화면에 있다", () => {
    const page = fs.readFileSync("src/app/(app)/settings/sync/page.tsx", "utf8");
    expect(page).toContain("전환 대조표");
    expect(page).toContain(CUTOVER_DONE.link.label);
    expect(fs.existsSync(`src/app/(app)${CUTOVER_DONE.link.href}/page.tsx`)).toBe(true);
  });
});
