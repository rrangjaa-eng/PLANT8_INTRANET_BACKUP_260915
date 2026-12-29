/** 증빙 칸의 브라우저 쪽 규칙: 답을 못 받은 것 가르기·읽지 못하는 파일·한도 안내·떠날까요 물음 */
import { webcrypto } from "node:crypto";
import { newOnceToken as uuid } from "@/lib/onceToken";
import { afterEach, describe, expect, it, vi } from "vitest";
import { askAdd, bigMsg, callFiles, cancelFile, CANCELLED, failedJob, fullMsg, PREPARE_MS, roomMsg, sendFile, SLOW_FILE, UNREADABLE } from "@/lib/fileClient";
import { BAD_TYPE, FILE_NAME_HEADER, FILE_TOKEN, HEIC_TYPE, MAX_FILE_BYTES, TOO_BIG } from "@/lib/fileKinds";
import { cancelling, cancelUpload, cancelsFlying, forgetCancel, retryCancels } from "@/lib/cancels";
import { LOOK_AGAIN, viewed } from "@/lib/viewed";
import { filesHold, holdLabel } from "@/lib/filesHold";
import { delAsk } from "@/components/PayDelButton";
import { holdLeave, leaveAsk, leaveHeld, pageHeld, passLeave } from "@/lib/unsaved";

const bytes = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const HEIC = bytes("\0\0\0\x18ftypheic");
const answer = (r: Response | (() => never)) => {
  const f = vi.fn(async (_u: string, _i?: RequestInit) => (typeof r === "function" ? r() : r));
  vi.stubGlobal("fetch", f);
  return f;
};
/** 끝나지 않는 연결: 멈추라고 할 때만 끝난다 */
const hang = () => vi.stubGlobal("fetch", (_u: string, i: RequestInit) => new Promise((_, no) => i.signal!.addEventListener("abort", () => no(new Error("abort")))));
afterEach(() => void (vi.unstubAllGlobals(), vi.useRealTimers(), passLeave()));

describe("callFiles: 됐는지 모르는 것과 안 된 것", () => {
  it("서버가 JSON 으로 거절하면 안 된 것이고, 다시 올려도 같다", async () => {
    answer(Response.json({ ok: false, msg: "형식" }, { status: 400 }));
    expect(await callFiles("/files")).toEqual({ ok: false, msg: "형식" });
  });
  it("서버가 바쁘거나 DB가 끊겼으면 다시 해 볼 만하고, 됐는지는 모른다", async () => {
    answer(Response.json({ ok: false, msg: "바쁨" }, { status: 503 }));
    expect(await callFiles("/files")).toEqual({ ok: false, msg: "바쁨", unknown: true, again: true });
  });
  it.each([
    ["연결 끊김", () => { throw new TypeError("net"); }],
    ["JSON 아닌 502", new Response("<html>", { status: 502, headers: { "content-type": "text/html" } })],
    ["잘린 JSON", new Response("{", { headers: { "content-type": "application/json" } })],
  ] as [string, Response | (() => never)][])("%s: 모름", async (_n, r) => {
    answer(r);
    expect(await callFiles("/files")).toMatchObject({ ok: false, unknown: true, again: true });
  });
  /** 다른 주소로 넘어가 화면(HTML)을 받은 답 */
  const moved = (url: string) => Object.defineProperties(new Response("<html>"), { redirected: { value: true }, url: { value: url } });
  it("로그인 화면으로 넘어갔으면 안 된 것이 확실하고 다시 할 수 있다", async () => {
    answer(moved("http://x/login?next=%2Ffiles"));
    const got = await callFiles("/files");
    expect(got).toMatchObject({ ok: false, again: true });
    expect(got.msg).toContain("로그인");
    expect(got.unknown).toBeUndefined();
  });
  it("볼 수 없는 자료라 다른 화면으로 넘어갔으면 로그인하라고 하지 않는다", async () => {
    answer(moved("http://x/projects?err=1"));
    const got = await callFiles("/files");
    expect(got.ok).toBe(false);
    expect(got.msg).not.toContain("로그인");
    expect(got.again).toBeFalsy();
  });
  it("시간을 넘기면 멈추고 모름", async () => {
    vi.useFakeTimers();
    hang();
    const p = callFiles("/files", undefined, 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await p).toMatchObject({ unknown: true, msg: expect.stringContaining("너무 늦어") });
  });
});

describe("올리기 번호", () => {
  it("randomUUID 가 없는 오래된 휴대폰에서도 서버가 받는 꼴이고 겹치지 않는다", () => {
    vi.stubGlobal("crypto", { getRandomValues: (b: Uint8Array) => webcrypto.getRandomValues(b) });
    const all = Array.from({ length: 200 }, uuid);
    for (const x of all) expect(x).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(all).size).toBe(200);
  });
});

describe("올리지 못한 파일", () => {
  it("한 번 모르게 끝났으면 다시 올리기가 「처리 중」·거절로 끝나도 모름으로 남는다", () => {
    const first = failedJob({}, { ok: false, msg: "끊김", unknown: true, again: true });
    expect(first.unknown).toBe(true);
    const busy = failedJob(first, { ok: false, msg: "처리 중", again: true });
    expect(busy).toEqual({ error: "처리 중", again: true, unknown: true });
    expect(failedJob(busy, { ok: false, msg: "거절" })).toEqual({ error: "거절", again: undefined, unknown: true });
  });
  it("승인이 나서 되물은 것은 다시 올릴 수 있고, 안다고 한 뒤에는 그 뜻을 함께 보낸다", async () => {
    expect(failedJob({}, { ok: false, msg: "승인", late: true })).toMatchObject({ again: true, late: true });
    const f = answer(Response.json({ ok: true, files: [] }));
    await sendFile("pay=1", { file: new File([bytes("%PDF-1.4")], "가.pdf", { type: "application/pdf" }), name: "가.pdf", token: "t", lateOk: true }, new AbortController().signal);
    expect(f.mock.calls[0][0]).toBe("/files?pay=1&late=1");
  });
  it("올리기 취소는 번호로 알리고 화면을 떠나도 간다", async () => {
    const f = answer(Response.json({ ok: true, files: [] }));
    expect(await cancelFile("t1")).toEqual({ ok: true, files: [] });
    expect(f.mock.calls[0][1]).toMatchObject({ method: "DELETE", keepalive: true, headers: { [FILE_TOKEN]: "t1" } });
  });
  it("이미 취소한 번호면 새 번호로 다시 올리고, 더는 모름이 아니다", () => {
    const r = failedJob({ unknown: true }, { ok: false, msg: "취소", closed: true });
    expect(r).toMatchObject({ again: true, unknown: false, token: expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(failedJob({}, { ok: false, msg: "x" })).not.toHaveProperty("token");
  });
  it("처음부터 안 된 것이 확실하면 모름이 아니다", () => {
    expect(failedJob({}, { ok: false, msg: "형식" }).unknown).toBeFalsy();
  });
});

describe("페이먼트 삭제 확인", () => {
  afterEach(() => filesHold.setSeen());
  it("증빙 칸이 있으면 지금 개수, 없으면 서버가 그린 개수로 묻는다", () => {
    expect(delAsk("페이먼트를 삭제하시겠습니까?", "2:55")).toContain("증빙 2개도");
    filesHold.setSeen("3:1-0,2-0,3-0");
    expect(delAsk("페이먼트를 삭제하시겠습니까?", "0:0")).toContain("증빙 3개도");
    filesHold.setSeen("0:");
    expect(delAsk("페이먼트를 삭제하시겠습니까?", "1:9")).toBe("페이먼트를 삭제하시겠습니까?");
  });
});

describe("sendFile", () => {
  const go = () => new AbortController();
  const pdf = (n = 10) => new File([bytes("%PDF-1.4"), new Uint8Array(n)], "가.pdf", { type: "application/pdf" });
  it("이름은 주소가 아니라 머리글에, 번호와 함께 싣는다", async () => {
    const f = answer(Response.json({ ok: true, files: [] }));
    expect(await sendFile("pay=1", { file: pdf(), name: "가 나.pdf", token: "t1" }, go().signal)).toEqual({ ok: true, files: [] });
    const [url, init] = f.mock.calls[0];
    expect(url).toBe("/files?pay=1");
    expect(init!.headers).toMatchObject({ [FILE_NAME_HEADER]: encodeURIComponent("가 나.pdf"), [FILE_TOKEN]: "t1" });
  });
  it("폴더·옮겨진 파일은 연결 문제라고 하지 않고, 보내지 않는다", async () => {
    const f = answer(Response.json({ ok: true }));
    const bad = { name: "폴더", type: "", size: 0, slice: () => ({ arrayBuffer: () => Promise.reject(new DOMException("x", "NotFoundError")) }) } as unknown as File;
    expect(await sendFile("pay=1", { file: bad, name: "폴더", token: "t" }, go().signal)).toEqual({ ok: false, msg: UNREADABLE });
    expect(f).not.toHaveBeenCalled();
  });
  it("화면이 본 업체의 지문을 함께 보낸다", async () => {
    const f = answer(Response.json({ ok: true, files: [] }));
    await sendFile("pay=1", { file: pdf(), name: "가.pdf", token: "t", party: "ab12" }, go().signal);
    expect(f.mock.calls[0][0]).toBe("/files?pay=1&party=ab12");
  });
  it("파일 읽기가 끝나지 않으면(클라우드에만 있는 파일) 멈추고 까닭을 말한다. 보내지 않았으니 모름이 아니다", async () => {
    vi.useFakeTimers();
    const f = answer(Response.json({ ok: true }));
    const stuck = { name: "가.pdf", type: "application/pdf", size: 9, slice: () => ({ arrayBuffer: () => new Promise(() => {}) }) } as unknown as File;
    const p = sendFile("pay=1", { file: stuck, name: "가.pdf", token: "t" }, go().signal);
    await vi.advanceTimersByTimeAsync(PREPARE_MS);
    expect(await p).toEqual({ ok: false, msg: SLOW_FILE, again: true });
    expect(f).not.toHaveBeenCalled();
  });
  it("한도를 넘으면 보내지 않는다", async () => {
    const f = answer(Response.json({ ok: true }));
    expect(await sendFile("pay=1", { file: pdf(MAX_FILE_BYTES), name: "가.pdf", token: "t" }, go().signal)).toEqual({ ok: false, msg: TOO_BIG });
    expect(f).not.toHaveBeenCalled();
  });
  it("보내기 전에 취소하면 안 된 것, 보내는 중에 취소하면 모름", async () => {
    hang();
    const a = go();
    a.abort();
    expect(await sendFile("pay=1", { file: pdf(), name: "가.pdf", token: "t" }, a.signal)).toEqual({ ok: false, msg: CANCELLED, again: true });
    const b = go();
    const p = callFiles("/files", { signal: b.signal });
    b.abort();
    expect(await p).toEqual({ ok: false, msg: CANCELLED, unknown: true, again: true });
  });
});

describe("올리기 취소를 확인하지 못했을 때", () => {
  const shelf = () => {
    const m = new Map<string, string>();
    vi.stubGlobal("localStorage", { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) });
    return m;
  };
  it("답을 받을 때까지 적어 두었다가 다시 보내고, 이미 첨부된 것은 이름을 알린다. 계좌번호는 가려 적는다", async () => {
    const m = shelf();
    answer(() => { throw new TypeError("net"); });
    const p = cancelUpload("t1", "국민 123456-04-123456.pdf");
    expect(cancelsFlying()).toBe(true);
    expect((await p).ok).toBe(false);
    expect(cancelsFlying()).toBe(false);
    expect([...m.values()].join()).toContain("t1");
    expect([...m.values()].join()).not.toContain("123456-04-123456");
    answer(Response.json({ ok: true, msg: "", attached: true }));
    expect(await retryCancels()).toHaveLength(1);
    expect(m.size).toBe(0);
    expect(await retryCancels()).toEqual([]);
  });
  it("같은 번호로 다시 올리기로 했으면 뒤늦게 취소하지 않는다", async () => {
    const m = shelf();
    answer(() => { throw new TypeError("net"); });
    await cancelUpload("t2", "가.pdf");
    forgetCancel("t2");
    expect(m.size).toBe(0);
  });
  it("앞 취소의 답을 기다리는 사이 거둔 취소는 보내지 않고, 가고 있는 취소는 알아본다", async () => {
    shelf();
    answer(() => { throw new TypeError("net"); });
    await cancelUpload("t5", "가.pdf");
    await cancelUpload("t6", "나.pdf");
    let open!: (r: Response) => void;
    const f = vi.fn((_u: string, _i?: RequestInit) => new Promise<Response>((ok) => (open = ok)));
    vi.stubGlobal("fetch", f);
    const all = retryCancels();
    await vi.waitFor(() => expect(f).toHaveBeenCalledTimes(1));
    expect([cancelling("t5"), cancelling("t6")]).toEqual([true, false]);
    forgetCancel("t6");
    open(Response.json({ ok: true, files: [] }));
    await all;
    expect(f).toHaveBeenCalledTimes(1);
    expect(cancelling("t5")).toBe(false);
  });
  it("하루가 지난 것은 다시 보내지 않는다", async () => {
    shelf();
    const f = answer(() => { throw new TypeError("net"); });
    vi.useFakeTimers();
    await cancelUpload("t3", "가.pdf");
    vi.setSystemTime(Date.now() + 25 * 3600_000);
    await retryCancels();
    expect(f).toHaveBeenCalledTimes(1);
  });
});

describe("바로 보기에서 본 것과 승인하려는 것", () => {
  it("본 뒤에 내용이 바뀌었으면 막고, 다시 보면 풀린다. 열어 보지 않은 건은 막지 않는다", () => {
    expect(viewed.block(7, "a")).toBe("");
    viewed.note(7, "a");
    expect(viewed.block(7, "a")).toBe("");
    expect(viewed.block(7, "b")).toBe(LOOK_AGAIN);
    expect(viewed.block(8, "b")).toBe("");
    viewed.note(7, "b");
    expect(viewed.block(7, "b")).toBe("");
  });
});

describe("안내", () => {
  it("한도를 넘은 까닭을 형식에 맞게", () => {
    expect(bigMsg(HEIC)).toBe(HEIC_TYPE);
    expect(bigMsg(bytes("%PDF-1.4"))).toBe(TOO_BIG);
    expect(bigMsg(bytes("PK\x03\x04"))).toBe(BAD_TYPE);
  });
  it("자리가 없으면 0개만 올린다고 하지 않는다. 제외할 수 없으면 제외하라고 하지 않는다", () => {
    expect(roomMsg(true, true, 2, 2)).toBe("");
    expect(roomMsg(false, true, 2, 3)).toContain("3개 가운데 2개만");
    expect(roomMsg(true, true, 0, 1)).toBe("더 첨부할 수 없습니다. 필요 없는 증빙을 제외한 뒤 첨부해 주세요.");
    expect(roomMsg(true, false, -1, 1)).toBe(fullMsg(false));
    expect(fullMsg(false)).toBe("더 첨부할 수 없습니다.");
  });
  it("승인 뒤 물음에 파일 이름과 맞는 조사", () => {
    expect(askAdd(["견적서"])).toMatch(/^「견적서」를 증빙으로/);
    expect(askAdd(["a", "통장 사본"])).toMatch(/^「a」, 「통장 사본」을 증빙으로/);
    expect(askAdd(["1", "2", "3", "4", "5", "6", "7"])).toMatch(/「5」 외 2개를 증빙으로/);
  });
  it("막는 칸의 이름은 까닭의 첫 문장", () => expect(holdLabel("증빙을 올리는 중입니다. 다 올라간 뒤")).toBe("증빙을 올리는 중입니다"));
});

describe("떠날까요 등록", () => {
  it("등록한 동안만 묻고, 인쇄 막기에는 넣지 않는다", () => {
    const a = holdLeave("올리는 중입니다."), b = holdLeave("올리는 중입니다.");
    expect(leaveHeld()).toBe("올리는 중입니다.");
    expect(pageHeld()).toBe(false);
    a();
    expect(leaveHeld()).toBe("올리는 중입니다.");
    b();
    expect(leaveHeld()).toBe("");
  });
  it("떠나겠다고 하면 다시 묻지 않고, 새 까닭은 다시 묻는다", () => {
    const a = holdLeave("가.");
    passLeave();
    expect(leaveHeld()).toBe("");
    a();
    const b = holdLeave("나.");
    expect(leaveHeld()).toBe("나.");
    b();
  });
  it("묻는 말", () => {
    expect(leaveAsk(false, "")).toBe("");
    expect(leaveAsk(true, "")).toBe("저장하지 않은 입력이 있습니다. 이 화면을 떠나면 적은 내용이 사라집니다. 떠날까요?");
    expect(leaveAsk(true, "가.")).toBe("가.\n저장하지 않은 입력이 있습니다. 이 화면을 떠나면 적은 내용이 사라집니다. 떠날까요?");
  });
});
