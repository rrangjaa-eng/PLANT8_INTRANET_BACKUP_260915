/** 표의 줄 하나를 저장하다 거절되면 그 줄의 틀린 칸에 표시한다. 폼으로 보내는 저장만 표시하고 줄 저장은 안내 글에서 칸을 찾아야 했다 */
import { afterEach, expect, it, vi } from "vitest";

const at = vi.hoisted(() => ({ mark: vi.fn(), refresh: vi.fn() }));
vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
vi.mock("next/navigation", () => ({ useRouter: () => at }));
vi.mock("@/components/fieldNote", () => ({ markBad: at.mark, clearBad: () => {} }));
vi.mock("@/components/FormKeeper", () => ({ asking: (act: () => unknown) => act(), movedAway: () => false, staleNotice: () => "" }));

import { useRowAct } from "@/components/RowToasts";
import { endTransitions, mount } from "./runHooks";

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
const rest = () => new Promise((r) => setTimeout(r, 5));

it("틀린 칸은 줄의 잠금이 풀린 다음 그 줄에서만 찾아 표시하고, 사람이 다른 줄에 적고 있으면 초점은 옮기지 않는다", async () => {
  vi.stubGlobal("window", new EventTarget());
  const cells = ["칸"], other = {};
  const tr = { querySelectorAll: () => cells, contains: (x: unknown) => x === tr };
  const bad = [{ name: "l_price", i: 0, why: "단가를 입력해 주세요." }];
  let act!: ReturnType<typeof useRowAct>;
  const on = mount(() => { act = useRowAct(); return null; }, {});
  const send = async (focus: unknown, reply: object) => {
    vi.stubGlobal("document", { body: {}, activeElement: focus });
    act.run(async () => reply as never, { job: "line:1", row: () => tr as never });
    await rest();
    expect(at.mark).not.toHaveBeenCalled(); // 아직 잠겨 있다
    endTransitions();
    on.update({});
    await rest();
    return at.mark.mock.calls.splice(0);
  };
  expect(await send(tr, { ok: false, msg: "", bad })).toEqual([[cells, bad, true]]);
  expect(await send(other, { ok: false, msg: "", bad })).toEqual([[cells, bad, false]]);
  expect(await send(tr, { ok: true, msg: "" })).toEqual([]);
});
