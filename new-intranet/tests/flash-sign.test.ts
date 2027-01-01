/** 주소의 안내 글(msg·error)은 서버가 만든 것만 보인다: 누가 /login?error=아무 글 을 보내도 우리 화면에 그 글이 나오지 않는다(E-04) */
import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FIXED_FLASH } from "@/lib/flashSign";
import { withoutFlash } from "@/lib/flashParams";
import { qs, sp, stripMsg, withMsg } from "@/lib/form";

const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk("src").filter((f) => /\.tsx?$/.test(f));
const code = (f: string) => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
/** 화면이 주소를 읽는 길 그대로: 주소 → searchParams → sp */
const read = (url: string) => sp(Object.fromEntries(new URL(url, "http://in.app").searchParams));
afterEach(() => vi.unstubAllEnvs());

describe("안내 글의 서명", () => {
  it("손으로 적은 글은 지우고, 다른 조건은 그대로 둔다", () => {
    for (const k of ["msg", "error"]) {
      expect(read(`/login?next=%2Fcards&${k}=계좌를 바꿔 주세요`)).toEqual({ next: "/cards" });
      expect(read(`/cards?${k}=가&sig=`)).toEqual({});
      expect(read(`/cards?${k}=가&sig=${"A".repeat(22)}`)).toEqual({});
    }
    expect(sp({ error: ["가", "나"] })).toEqual({});
  });
  it("서버가 만든 글은 그대로 보인다 (빈칸·쉼표·따옴표·줄바꿈·긴 글)", () => {
    for (const t of ["저장했습니다.", " 앞뒤 빈칸 ", "1,000원 + 50% & 「가」 \"나\" #3", "첫 줄\n둘째 줄", "가".repeat(900)])
      for (const k of ["msg", "error"] as const) expect(read(withMsg("/cards?year=2026", t, k))).toEqual({ year: "2026", [k]: t.trim() });
  });
  it("서명된 주소의 글이나 종류를 바꾸면 보이지 않는다", () => {
    const url = withMsg("/cards", "저장했습니다.");
    expect(read(url.replace("msg=", "error="))).toEqual({});
    expect(read(url.replace("msg=", "msg=x"))).toEqual({});
    expect(read(url + "&error=" + encodeURIComponent("다시 로그인해 주세요"))).toEqual({});
  });
  it("로그인 화면(qs)과 목록의 쪽 넘침(읽은 것을 qs 로 다시 실음)에서도 이어진다", () => {
    expect(read("/login" + qs({ next: "/cards", error: "비밀번호가 맞지 않습니다." }))).toEqual({ next: "/cards", error: "비밀번호가 맞지 않습니다." });
    const q = read(withMsg("/projects?page=9", "삭제했습니다."));
    expect(read("/projects" + qs({ page: 1, msg: q.msg, error: q.error }))).toEqual({ page: "1", msg: "삭제했습니다." });
    expect(qs({ page: 1, msg: undefined, error: "" })).toBe("?page=1"); // 안내가 없으면 서명도 없다
  });
  it("안내를 떼면 서명도 함께 떨어지고, 안내 뒤에 붙는 칸(free·sec)은 서명과 상관없다", () => {
    const url = withMsg("/settings?year=2026", "저장했습니다.");
    expect(stripMsg(url)).toBe("/settings?year=2026");
    expect(withoutFlash(url.split("?")[1])).toBe("year=2026");
    expect(withMsg(url, "둘째")).toBe(withMsg("/settings?year=2026", "둘째"));
    expect(read(url + "&free=1&sec=mail")).toEqual({ year: "2026", msg: "저장했습니다.", free: "1", sec: "mail" });
  });
  it("열쇠를 바꾸는 동안에는 예전 열쇠로 만든 안내도 보이고, 다른 열쇠로 만든 것은 안 보인다", () => {
    const old = "old-key-old-key-old-key-old-key-0000", now = process.env.SESSION_SECRET!;
    vi.stubEnv("SESSION_SECRET", old);
    const url = withMsg("/cards", "저장했습니다.");
    vi.stubEnv("SESSION_SECRET", now);
    expect(read(url)).toEqual({});
    vi.stubEnv("SESSION_SECRET_PREV", old);
    expect(read(url)).toEqual({ msg: "저장했습니다." });
    // 같은 열쇠를 쓰는 다른 서명(보낸 내용의 지문 등)을 안내 서명으로 쓸 수 없다
    const other = createHmac("sha256", now).update(JSON.stringify(["가", ""])).digest("base64url").slice(0, 22);
    expect(sp({ msg: "가", sig: other })).toEqual({});
  });
  it("열쇠가 없으면 안내를 믿지 않는다", () => {
    vi.stubEnv("SESSION_SECRET", "");
    expect(read(withMsg("/cards", "가"))).toEqual({});
  });
});

describe("안내 글이 다니는 길은 한 곳뿐이다", () => {
  it("msg·error 를 주소에 손으로 잇지 않는다: 서명이 빠져 안내가 말없이 사라진다", () => {
    expect(files.filter((f) => /[?&](msg|error)=|searchParams\.set\("(msg|error)"/.test(code(f)))).toEqual([]);
  });
  it("화면은 주소를 sp 로 읽는다: 그대로 읽으면 아무 글이나 보인다", () => {
    const bad = files.filter((f) => /searchParams/.test(code(f)) && /\.(msg|error)\b/.test(code(f)) && /page\.tsx$/.test(f) && !/\bsp\(await (props\.)?searchParams\)/.test(code(f)));
    // 페이먼트 등록 화면은 화면 작업에서 sp 로 바꾼다. 바꾸면 아래 줄을 []로 고친다. 새로 생기는 것은 여기서 멈춘다
    expect(bad).toEqual(["src/app/(app)/payments/request/page.tsx"].filter((f) => /first\(raw\.msg\)/.test(code(f))));
  });
  it("브라우저에서 만드는 안내는 정해 둔 글뿐이다: 브라우저에는 열쇠가 없다", () => {
    const made = files.filter((f) => /^\s*["']use client["']/.test(code(f)) && /\bwithMsg\(/.test(code(f)));
    expect(made).toEqual(["src/components/DataEpoch.tsx"]);
    const said = code(made[0]).match(/CHANGED =\s*"([^"]+)"/)![1];
    expect(FIXED_FLASH).toEqual([said]);
    expect(sp({ error: said })).toEqual({ error: said });
    expect(sp({ error: said + " 가" })).toEqual({});
  });
});
