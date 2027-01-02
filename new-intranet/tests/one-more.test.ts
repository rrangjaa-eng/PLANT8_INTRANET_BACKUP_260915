/**
 * 답이 끊긴 등록이 실은 저장됐는데 고쳐서 다시 보냈을 때: 「처음 것은 등록되었습니다. 이것을 따로 하나 더 등록할까요?」
 * 「확인」일 때만 새 표로 보낸다. 서버 쪽은 tests/once-token.test.ts 가 본다.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (real) => ({ ...(await real<typeof import("react")>()), ...(await import("./runHooks")).hooks }));
const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { useAsk } from "@/components/useAsk";
import type { Reply } from "@/lib/action";
import { mount } from "./runHooks";

let box: Record<string, string>;
let say: boolean[];
const confirm = vi.fn((_: string) => say.shift()!);
beforeEach(() => {
  box = {};
  say = [];
  confirm.mockClear();
  refresh.mockClear();
  vi.stubGlobal("window", { confirm, addEventListener: () => {}, dispatchEvent: () => true });
  vi.stubGlobal("location", { pathname: "/projects" });
  vi.stubGlobal("document", { querySelector: () => ({ dataset: { who: "10" } }), forms: [] });
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => box[k] ?? null, setItem: (k: string, v: string) => void (box[k] = v), removeItem: (k: string) => void delete box[k] });
});

/** 처음 표(first)로는 이미 다른 내용이 저장된 서버 */
function server() {
  const used = new Map<string, string>(), sent: string[] = [];
  return {
    used, sent,
    action: async (fd: FormData): Promise<Reply> => {
      const t = String(fd.get("_once")), v = String(fd.get("name"));
      sent.push(t);
      const was = used.get(t);
      if (was === undefined) used.set(t, v);
      return was !== undefined && was !== v ? { ok: false, changed: true, settled: true, msg: "처음 것과 달라" } : { ok: true, settled: true, msg: "등록" };
    },
  };
}
function open(s: ReturnType<typeof server>, cut: { on: boolean }) {
  const done = vi.fn();
  let ask!: ReturnType<typeof useAsk<Reply>>;
  mount(() => {
    ask = useAsk<Reply>("add", async (fd) => {
      const r = await s.action(fd);
      if (cut.on) throw new Error("Failed to fetch");
      return r;
    }, done);
    return null;
  }, {});
  return { done, press: async (name: string) => { ask.send({ name }); await new Promise((r) => setTimeout(r, 5)); (await import("./runHooks")).endTransitions(); }, error: () => ask.error };
}

describe("작은 창(useAsk)", () => {
  it("「취소」면 등록하지 않고, 다시 누르면 또 묻는다. 「확인」이면 새 표로 하나 더 등록한다", async () => {
    const s = server(), cut = { on: true }, a = open(s, cut);
    await a.press("가");
    cut.on = false;
    say = [false, true];
    await a.press("나");
    expect(confirm.mock.calls[0][0]).toMatch(/처음 것은 등록되었습니다\.\s*이것을 따로 하나 더 등록할까요\?/);
    expect([...s.used.values()]).toEqual(["가"]);
    expect([a.error(), a.done.mock.calls.length]).toEqual(["처음 것과 달라", 0]);
    await a.press("나");
    expect(confirm).toHaveBeenCalledTimes(2);
    expect([...s.used.values()]).toEqual(["가", "나"]);
    expect(a.done).toHaveBeenCalledTimes(1);
    expect(box.p8once).toBeUndefined(); // 끝난 일의 표는 남기지 않는다
  });
  it("고치지 않고 다시 누르면 묻지 않고 처음 것으로 끝난다", async () => {
    const s = server(), cut = { on: true }, a = open(s, cut);
    await a.press("가");
    cut.on = false;
    await a.press("가");
    expect(confirm).not.toHaveBeenCalled();
    expect(s.used.size).toBe(1);
    expect(a.done).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
  });
  it("다른 직원으로 바뀌어 거절되면(stale) 안내하고 화면 틀을 다시 받는다", async () => {
    const s = server(), a = open({ ...s, action: async () => ({ ok: false, stale: true, msg: "직원이 바뀜" }) }, { on: false });
    await a.press("가");
    expect([a.error(), refresh.mock.calls.length, a.done.mock.calls.length]).toEqual(["직원이 바뀜", 1, 0]);
  });
});

describe("폼(FormKeeper)", () => {
  it("적던 것이 빠짐없이 다시 채워진 뒤에 묻고, 「확인」일 때만 새 표로 바꿔 누른 단추로 다시 보낸다", () => {
    const fk = readFileSync("src/components/FormKeeper.tsx", "utf8");
    expect(fk).toMatch(/if \(left\.length \|\| !full\) return;/);
    expect(fk).toMatch(/r === p\.main && q\.has\("again"\) \? \(\) => void oneMore\(r\) : undefined/);
    expect(fk).toMatch(/\|\| !\(await askOneMore\(\)\) \|\| !form\.isConnected\) return;\s*giveOnce\(form, newOnceToken\(\)\);[\s\S]{0,300}submitForm\(form, /);
  });
});
