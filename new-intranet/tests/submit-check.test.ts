/** 저장됐는지 묻는 주소(submit-check): 로그인한 사람에게만, 표 모양일 때만 정한다. 끝나지 않은 저장은 취소해 답이 바뀌지 않게 한다 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ user: null as object | null, rows: new Map<string, number>() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ currentUser: async () => st.user }));
vi.mock("@/lib/db", async (orig) => ({
  ...(await orig<object>()),
  exec: async (_: string, [t]: string[]) => void (st.rows.has(t) || st.rows.set(t, 1)), // INSERT IGNORE … voided = 1
  one: async (_: string, [t]: string[]) => (st.rows.has(t) ? { made_url: null, voided: st.rows.get(t) } : undefined),
}));
import { POST } from "@/app/(app)/submit-check/route";

const T = "0f0e0d0c-1111-2222-3333-444455556666";
const U = T.replace("0f", "1f");
const ask = (t: string) => POST(new Request("https://x/submit-check", { method: "POST", body: t }));

describe("저장됐는지 묻는 주소", () => {
  beforeEach(() => Object.assign(st, { user: { neo_num: 1 }, rows: new Map([[T, 0]]) }));
  it("끝난 저장은 끝났다고, 아니면 취소하고 안 됐다고 답한다. 다시 물어도 같다", async () => {
    expect(await (await ask(T)).json()).toEqual({ saved: true });
    for (let i = 0; i < 2; i++) expect(await (await ask(U)).json()).toEqual({ saved: false });
    expect(st.rows.get(U)).toBe(1);
    expect(st.rows.get(T)).toBe(0);
  });
  it("표 모양이 아니면 DB 에 묻지 않고, 로그인하지 않았으면 답하지 않는다", async () => {
    expect(await (await ask("' OR 1=1")).json()).toEqual({ saved: false });
    st.user = null;
    const r = await ask(U);
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({});
    expect(st.rows.size).toBe(1);
  });
});
