/** 화면을 떠날 때 묻는 한 곳(dirtyForms.leaveOk): 올리는 중인 증빙도 적던 것처럼 묻고, 남겠다고 하면 버리지 않는다. 로그아웃도 이것을 쓴다 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as unsaved from "@/lib/unsaved";
import { DROPPED, leaveOk } from "@/components/dirtyForms";
import { leaveThen, logoutClick } from "@/components/LogoutButton";
import { cancelUpload } from "@/lib/cancels";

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
  it("로그아웃: 보낸 취소를 기다리고, 그사이 새로 적거나 고른 것이 있으면 다시 묻는다", async () => {
    let reply!: (r: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>((ok) => (reply = ok)));
    const go = vi.fn();
    void cancelUpload("t1", "가.pdf");
    const first = leaveThen(go);
    await leaveThen(go); // 기다리는 동안 또 눌러도 한 번만 간다
    expect(go).not.toHaveBeenCalled();
    const off = unsaved.holdLeave("새로 고른 증빙을 올리는 중입니다.");
    confirm.mockReturnValue(false);
    reply(Response.json({ ok: true, files: [] }));
    await first;
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(go).not.toHaveBeenCalled();
    off();
    await leaveThen(go);
    expect(go).toHaveBeenCalledTimes(1);
  });
  it.each([true, false])("로그아웃 단추: 떠난다고 하면 한 번 보낸다(requestSubmit 이 있는 브라우저 %s)", async (modern) => {
    let sentForm = 0, held = 0;
    const form = modern ? { requestSubmit: () => press() } : {};
    const button = { form, click: () => press() } as unknown as HTMLButtonElement;
    /** 브라우저가 단추를 누른 것처럼: 막지 않으면 양식을 보낸다 */
    const press = () => {
      let stopped = false;
      if (!modern || !held) logoutClick({ currentTarget: button, preventDefault: () => (stopped = true) });
      if (stopped) held++;
      else sentForm++;
    };
    const off = unsaved.holdLeave("증빙을 올리는 중입니다.");
    confirm.mockReturnValue(true);
    press();
    await vi.waitFor(() => expect(sentForm).toBe(1));
    expect([held, confirm.mock.calls.length]).toEqual([1, 1]);
    off?.();
  });
});
