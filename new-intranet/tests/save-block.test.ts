/** 열어 둔 화면의 「저장할 수 없습니다」 띠: 묻는 주소(save-block)가 저장을 막는 규칙(savesBlocked)과 같은 답을 주고, 틀은 그 띠를 쓴다 */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const user = vi.hoisted(() => ({ now: null as object | null }));
const state = vi.hoisted(() => ({ blocked: null as string | null }));
vi.mock("@/lib/session", () => ({ currentUser: async () => user.now }));
const old = vi.hoisted(() => ({ is: false }));
vi.mock("@/lib/dataEpoch", () => ({ fromOldData: async () => old.is, OLD_DATA: "자료가 바뀜" }));
vi.mock("@/lib/cutover", () => ({ savesBlocked: async () => state.blocked }));
import { GET } from "@/app/(app)/save-block/route";

const src = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");

describe("저장 막힘 띠", () => {
  beforeEach(() => { user.now = { neo_num: 1 }; state.blocked = null; old.is = false; });
  it("로그인한 사람에게 지금 막힌 까닭을 그대로 주고, 풀리면 null. 브라우저에 남기지 않는다", async () => {
    state.blocked = "전환이 예약되어 있어 저장할 수 없습니다.";
    const r = await GET();
    expect(await r.json()).toEqual({ blocked: state.blocked });
    expect(r.headers.get("cache-control")).toBe("no-store");
    state.blocked = null;
    expect(await (await GET()).json()).toEqual({ blocked: null });
  });
  it("자료가 통째로 바뀌기 전에 연 화면이면 그 까닭을 준다", async () => {
    old.is = true;
    expect(await (await GET()).json()).toEqual({ blocked: "자료가 바뀜" });
  });
  it("로그인하지 않았으면 까닭을 주지 않는다", async () => {
    user.now = null;
    state.blocked = "막힘";
    const r = await GET();
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({});
  });
  it("틀은 처음 값만 그리지 않고 다시 묻는 띠를 쓴다", () => {
    expect(src("src/app/(app)/layout.tsx")).toContain("<SaveBlock initial={blocked} />");
    expect(src("src/components/SaveBlock.tsx")).toMatch(/fetch\("\/save-block"/);
    // 서버가 새 값을 준 뒤에 도착한 앞 물음의 답은 버린다
    expect(src("src/components/SaveBlock.tsx")).toMatch(/useEffect\(\(\) => void turn\.current\+\+, \[initial\]\)/);
  });
});
