/** 화면을 떠날 때 묻는 한 곳(dirtyForms.leaveOk): 올리는 중인 증빙도 적던 것처럼 묻고, 남겠다고 하면 버리지 않는다. 로그아웃도 이것을 쓴다 */
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as unsaved from "@/lib/unsaved";
import { DROPPED, leaveOk } from "@/components/dirtyForms";

describe("떠날까요", () => {
  const confirm = vi.fn(), sent: string[] = [];
  beforeEach(() => {
    sent.length = 0;
    vi.stubGlobal("window", { confirm, dispatchEvent: (e: Event) => sent.push(e.type) });
    vi.stubGlobal("document", { documentElement: { hasAttribute: () => false, toggleAttribute: () => undefined } });
  });
  afterEach(() => { vi.unstubAllGlobals(); confirm.mockReset(); });

  it("잃을 것이 없으면 묻지 않고, 있으면 묻고, 남겠다고 하면 버리지 않는다", () => {
    expect(leaveOk()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    const off = unsaved.holdLeave("증빙을 올리는 중입니다.");
    confirm.mockReturnValue(false);
    expect(leaveOk()).toBe(false);
    expect(sent).not.toContain(DROPPED);
    confirm.mockReturnValue(true);
    expect(leaveOk()).toBe(true);
    expect(sent).toContain(DROPPED);
    off?.();
  });
  it("로그아웃 단추도 이것으로 묻는다", () => {
    expect(fs.readFileSync("src/components/LogoutButton.tsx", "utf8")).toContain("leaveOk()");
  });
});
