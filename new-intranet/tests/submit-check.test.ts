/** 저장됐는지 묻는 주소(submit-check): 로그인한 사람에게만, 표 모양일 때만 DB 에 묻고 저장이 끝난 표만 답한다 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ user: null as object | null, saved: new Set<string>(), asked: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ currentUser: async () => st.user }));
vi.mock("@/lib/db", async (orig) => ({ ...(await orig<object>()), rows: async (_: string, ts: string[]) => (st.asked++, ts.filter((t) => st.saved.has(t)).map((token) => ({ token }))) }));
import { GET } from "@/app/(app)/submit-check/route";

const T = "0f0e0d0c-1111-2222-3333-444455556666";
const U = T.replace("0f", "1f");
const ask = (...ts: string[]) => GET(new Request(`https://x/submit-check?${new URLSearchParams(ts.map((t) => ["token", t]))}`));

describe("저장됐는지 묻는 주소", () => {
  beforeEach(() => Object.assign(st, { user: { neo_num: 1 }, saved: new Set([T]), asked: 0 }));
  it("물은 표 가운데 저장이 끝난 것만 돌려준다. 한 번에 묻는다. 브라우저에 남기지 않는다", async () => {
    const r = await ask(U, T);
    expect(await r.json()).toEqual({ saved: [T] });
    expect(st.asked).toBe(1);
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await (await ask(U)).json()).toEqual({ saved: [] });
  });
  it("표 모양이 아니면 DB 에 묻지 않고, 로그인하지 않았으면 답하지 않는다", async () => {
    expect(await (await ask("' OR 1=1")).json()).toEqual({ saved: [] });
    st.user = null;
    const r = await ask(T);
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({});
    expect(st.asked).toBe(0);
  });
});
