/** 직원의 브라우저에서 깨진 화면의 기록(E-05): 오류 종류만 한 줄, 값·검색어·누구인지는 없고, 넘치지 않고, 경보 메일이 늘지 않는다 */
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browserErrorBody, clearBrowserErrors, takeBrowserError } from "@/lib/browserError";

const out: string[] = [];
beforeEach(() => {
  out.length = 0;
  clearBrowserErrors();
  vi.spyOn(process.stderr, "write").mockImplementation((s) => (out.push(String(s)), true));
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
const post = (body: string, me: { neo_no: number } | null = { neo_no: 1 }) =>
  takeBrowserError(new Request("http://in.app/browser-error", { method: "POST", body }), me);
const say = (e: unknown, path = "/cards") => browserErrorBody(e, path)!;

describe("브라우저가 보내는 것", () => {
  it("오류 이름·React 번호·오류 번호·화면 주소만 담는다: 메시지와 주소의 ? 뒤는 보내지 않는다", () => {
    const e = Object.assign(new TypeError("Cannot read '110-123-456789 홍길동'"), { digest: "123456@E12" });
    expect(JSON.parse(say(e, "/partners?q=홍길동#a"))).toEqual({ kind: "TypeError", digest: "123456", path: "/partners" });
    expect(JSON.parse(say(new Error("Minified React error #418; visit https://react.dev/errors/418?args[]=홍길동")))).toEqual({ kind: "Error", react: "418", path: "/cards" });
    expect(JSON.parse(say("글로 던진 것"))).toEqual({ kind: "Error", path: "/cards" });
  });
  it("배포 뒤 옛 화면(새로고침하면 되는 일)은 보내지 않는다", () => {
    expect(browserErrorBody(Object.assign(new Error("x"), { name: "ChunkLoadError" }), "/cards")).toBeNull();
  });
});

describe("서버가 적는 것", () => {
  it("한 줄. 경보가 보는 심각도(ERROR)와 글자(「[sync] 경고:」)가 아니고, 누구인지 적지 않는다", async () => {
    vi.stubEnv("K_REVISION", "web-00042-abc");
    expect((await post(say(new TypeError("x"), "/projects/12/lines?q=가"), { neo_no: 777 })).status).toBe(204);
    vi.unstubAllEnvs();
    expect(out).toHaveLength(1);
    expect(JSON.parse(out[0])).toEqual({ severity: "INFO", message: "[browser] 화면이 깨짐: TypeError", path: "/projects/12/lines", version: "web-00042-abc" });
    expect(fs.readFileSync("deploy/alerts/server-errors.json", "utf8")).toContain('severity>=ERROR');
  });
  it("로그인하지 않았으면 401, 적지 않는다", async () => {
    expect((await post(say(new Error("x")), null)).status).toBe(401);
    expect(out).toEqual([]);
  });
  it("모양이 다른 값은 적지 않는다: 오류 이름·번호·주소 자리에 글을 넣어도 기록에 남지 않는다", async () => {
    for (const b of ["", "x", "[]", "null", '{"kind":"홍길동"}', '{"kind":"Type Error 110-123"}', `{"kind":"${"A".repeat(41)}"}`, '{"kind":5}'])
      expect((await post(b)).status, b).toBe(400);
    expect(out).toEqual([]);
    await post(JSON.stringify({ kind: "Error", react: "110-123", digest: "홍길동", path: "/cards/홍길동", more: "비밀" }));
    expect(JSON.parse(out[0])).toEqual({ severity: "INFO", message: "[browser] 화면이 깨짐: Error" });
  });
  it("긴 본문은 끝까지 받지 않는다", async () => {
    let sent = 0;
    const body = new ReadableStream({ pull(c) { sent++; c.enqueue(new Uint8Array(600)); } }); // 끝이 없는 본문
    const r = await takeBrowserError(new Request("http://in.app/browser-error", { method: "POST", body, duplex: "half" } as RequestInit), { neo_no: 1 });
    expect([r.status, sent < 10, out]).toEqual([413, true, []]);
  });
  it("넘치지 않는다: 같은 것은 한 번, 한 사람 5건, 모두 합쳐 60건. 10분 뒤에 다시 받는다", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T00:00:00Z") });
    for (let i = 0; i < 3; i++) await post(say(new Error("x"), "/cards"));
    expect(out).toHaveLength(1);
    for (let i = 0; i < 20; i++) expect((await post(say(new Error("x"), `/projects/${i}/lines`))).status).toBe(204);
    expect(out).toHaveLength(5);
    for (let u = 2; u < 40; u++) for (let i = 0; i < 5; i++) await post(say(new Error("x"), `/projects/${i}/lines`), { neo_no: u });
    expect(out).toHaveLength(60);
    vi.setSystemTime(new Date("2027-01-01T00:10:01Z"));
    await post(say(new Error("x"), "/cards"));
    expect(out).toHaveLength(61);
  });
});
