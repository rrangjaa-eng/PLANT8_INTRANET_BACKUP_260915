/** 저장됐는지 묻는 주소(submit-check): 로그인한 사람에게만, 표 모양일 때만 DB 에 묻고 있다·없다만 답한다 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const st = vi.hoisted(() => ({ user: null as object | null, saved: new Set<string>(), asked: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ currentUser: async () => st.user }));
vi.mock("@/lib/db", async (orig) => ({ ...(await orig<object>()), one: async (_: string, [t]: string[]) => (st.asked++, st.saved.has(t) ? { 1: 1 } : undefined) }));
import { GET } from "@/app/(app)/submit-check/route";

const T = "0f0e0d0c-1111-2222-3333-444455556666";
const ask = (t: string) => GET(new Request(`https://x/submit-check?token=${encodeURIComponent(t)}`));

describe("저장됐는지 묻는 주소", () => {
  beforeEach(() => Object.assign(st, { user: { neo_num: 1 }, saved: new Set([T]), asked: 0 }));
  it("그 표로 저장이 끝났으면 true, 아니면 false. 브라우저에 남기지 않는다", async () => {
    const r = await ask(T);
    expect(await r.json()).toEqual({ saved: true });
    expect(r.headers.get("cache-control")).toBe("no-store");
    expect(await (await ask(T.replace("0f", "1f"))).json()).toEqual({ saved: false });
  });
  it("표 모양이 아니면 DB 에 묻지 않고, 로그인하지 않았으면 답하지 않는다", async () => {
    expect(await (await ask("' OR 1=1")).json()).toEqual({ saved: false });
    st.user = null;
    const r = await ask(T);
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({});
    expect(st.asked).toBe(0);
  });
});
