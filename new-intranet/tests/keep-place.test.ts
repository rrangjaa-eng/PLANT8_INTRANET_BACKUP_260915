/** 저장한 뒤: 보던 자리, 이어서 할 일, 틀린 칸 */
import { describe, expect, it, vi } from "vitest";
import { placeY, samePlace, type Place } from "@/lib/keepPlace";
import { afterSave, nextOf } from "@/lib/afterSave";
import { FormError, formErrors, qs, readBad, sp, withMsg, writeBad } from "@/lib/form";
import { reply, run } from "@/lib/action";
import { REQUEST_OFF_NOTE } from "@/lib/rules";
import { readFileSync } from "node:fs";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }));

const read = (url: string) => sp(Object.fromEntries(new URL(url, "http://in.app").searchParams));

describe("보던 자리", () => {
  const was = { path: "/partners", query: "q=가&page=2&edit=5" };
  it("같은 화면: 안내가 붙거나 열려 있던 양식만 닫혔다", () => {
    for (const query of ["q=가&page=2&edit=5&error=x&bad=y&sig=z", "q=가&page=2&msg=x&next=account-5", ""]) expect(samePlace(was, { path: "/partners", query, hash: "" })).toBe(true);
  });
  it("다른 화면: 경로나 조건이 다르거나 새 조건이 생겼거나 주소가 자리를 가리킨다", () => {
    expect(samePlace(was, { path: "/clients", query: was.query, hash: "" })).toBe(false);
    expect(samePlace(was, { path: "/partners", query: "q=나&page=2", hash: "" })).toBe(false);
    expect(samePlace(was, { path: "/partners", query: "q=가&page=2&new=1", hash: "" })).toBe(false);
    expect(samePlace(was, { path: "/partners", query: was.query, hash: "#line-3" })).toBe(false);
  });
  it("등록 양식을 닫고 나오면 방금 등록한 것이 있는 맨 위를 본다", () => {
    expect(samePlace({ path: "/partners", query: "q=가&new=1" }, { path: "/partners", query: "q=가&msg=x", hash: "" })).toBe(false);
    expect(samePlace({ path: "/partners", query: "q=가&new=1" }, { path: "/partners", query: "q=가&new=1&error=x", hash: "" })).toBe(true);
  });
  it("누른 줄을 누를 때의 높이로 되돌리고, 그 줄이 지워졌으면 옆 줄로, 다 없으면 적어 둔 만큼 내린다", () => {
    const p: Place = { path: "/p", query: "", y: 1500, spots: [{ key: "a", top: 300 }, { key: "b", top: 340 }] };
    // 맨 위(0)로 올라간 화면에서 그 줄이 1820 에 있다: 1520 내리면 300 높이에 온다
    expect(placeY(p, 0, (k) => (k === "a" ? 1820 : 1860))).toBe(1520);
    expect(placeY(p, 0, (k) => (k === "b" ? 1800 : null))).toBe(1460);
    expect(placeY(p, 0, () => null)).toBe(1500);
    expect(placeY(p, 0, () => 100)).toBe(0);
  });
});

describe("이어서 할 일", () => {
  it("주소에는 종류와 번호만 싣고 단추는 정해 둔 표에서 찾는다", () => {
    const q = read(afterSave("/partners?q=가", "등록했습니다.", { kind: "account", id: 12 }));
    expect(q).toEqual({ q: "가", msg: "등록했습니다.", next: "account-12" });
    expect(nextOf(q.next)).toEqual({ label: "계좌 입력", href: "/partners?edit=12&at=bank" });
    expect(afterSave("/partners", "등록했습니다.")).not.toContain("next=");
  });
  it("모르는 종류나 번호가 아닌 것은 단추가 없다", () => {
    for (const v of [undefined, "", "account", "account-0", "account-1x", "toString-1", "constructor-1", "https://x-1", "account-1234567890"]) expect(nextOf(v)).toBeNull();
  });
});

describe("틀린 칸", () => {
  const at = [{ name: "used_date", i: 1, why: "사용일을 선택해 주세요." }, { name: "used_money", i: 0 }];
  it("칸마다 담아 차례대로 한 번에 던지고, 글은 첫 잘못과 모두 몇 곳인지다", () => {
    const bad = formErrors();
    bad.add("가가 비었습니다.", { name: "a" });
    expect(bad.take({ name: "b", i: 2 }, () => { throw new FormError("나가 틀렸습니다."); }, 7)).toBe(7);
    expect(() => bad.take({ name: "c" }, () => { throw new TypeError("다른 오류"); }, 0)).toThrow(TypeError);
    let e: unknown;
    try { bad.end(); } catch (x) { e = x; }
    expect((e as FormError).message).toBe("가가 비었습니다. (모두 2곳)");
    expect((e as FormError).at).toEqual([{ name: "a", why: "가가 비었습니다." }, { name: "b", i: 2, why: "나가 틀렸습니다." }]);
    expect(() => formErrors().end()).not.toThrow();
  });
  it("주소로 갔다가 그대로 읽히고, 망가진 것은 표시하지 않는다", () => {
    expect(readBad(read(withMsg("/cards/new", "틀렸습니다.", "error", at)).bad)).toEqual(at);
    for (const v of [undefined, "", "{", "3", "[1]", "[[3]]"]) expect(readBad(v)).toEqual([]);
  });
  it("까닭이 길면 앞의 것부터 담고 나머지는 칸만 표시한다", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ name: "used_money", i, why: "가".repeat(100) }));
    const got = readBad(writeBad(many));
    expect([got.length, got.filter((b) => b.why).length, got[49].i]).toEqual([50, 3, 49]);
  });
  it("손으로 적거나 바꾼 칸 표시는 안내와 함께 사라진다", () => {
    const forged = encodeURIComponent(JSON.stringify([["id", 0, "비밀번호를 메일로 보내 주세요."]]));
    expect(read(`/login?bad=${forged}`)).toEqual({});
    expect(read(withMsg("/login", "틀렸습니다.", "error") + `&bad=${forged}`)).toEqual({});
    expect(read(withMsg("/login", "틀렸습니다.", "error", at).replace(/bad=[^&]+/, `bad=${forged}`))).toEqual({});
    expect(read(withMsg("/login", "저장했습니다.") + `&bad=${forged}`)).toEqual({});
  });
  it("목록의 쪽 넘침처럼 qs 로 다시 실어도 이어진다", () => {
    const q = read(withMsg("/cards?page=9", "틀렸습니다.", "error", at));
    expect(readBad(read("/cards" + qs({ page: 1, error: q.error, bad: q.bad })).bad)).toEqual(at);
  });
  it("저장 동작이 화면으로 넘긴다: 옮겨 가는 저장은 주소에, 그 자리에서 답하는 저장은 답에", async () => {
    const no = async () => { throw new FormError("틀렸습니다.", at[0]); };
    const digest = await run(null, no, "/cards").then(() => "", (e: { digest: string }) => e.digest);
    expect(readBad(read(digest.split(";").slice(2, -2).join(";")).bad)).toEqual([at[0]]);
    expect(await reply([], no)).toMatchObject({ ok: false, msg: "틀렸습니다.", bad: [at[0]] });
    expect(await reply([], async () => { throw new FormError("틀렸습니다."); })).not.toHaveProperty("bad");
  });
});

it("승인요청이 취소됐다는 말은 저장이 적는 글과 같다: 다르면 닫기 전에 사라진다", () => {
  expect(readFileSync("src/lib/repo/projects.ts", "utf8")).toMatch(new RegExp(`${REQUEST_OFF_NOTE.replace(/[.]/g, "\\.")}|REQUEST_OFF_NOTE`));
});
