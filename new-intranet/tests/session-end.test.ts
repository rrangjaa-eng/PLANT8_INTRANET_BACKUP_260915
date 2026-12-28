import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { sessionEnd, sessionEndText, sessionValid } from "@/lib/sessionEnd";

const key = new TextEncoder().encode("k".repeat(32));
const token = (iat: number, exp: number, k = key) =>
  new SignJWT({ no: 1 }).setProtectedHeader({ alg: "HS256" }).setIssuedAt(iat).setExpirationTime(exp).sign(k);
const now = Math.floor(Date.now() / 1000);

describe("로그인이 풀린 까닭 안내", () => {
  it("유지 시간이 지났으면 로그인할 때의 시간을 말한다", async () => {
    const t = await token(now - 25 * 3600, now - 3600);
    expect(await sessionEnd(t, key)).toBe("24");
    expect(sessionEndText("24")).toBe("로그인한 지 24시간이 지나 다시 로그인해 주세요.");
  });
  it("시간이 남았는데 풀린 것(비밀번호 변경·차단)과 서명이 다른 것은 시간이 지났다고 말하지 않는다", async () => {
    expect(await sessionEnd(await token(now, now + 3600), key)).toBe("cut");
    expect(await sessionEnd(await token(now - 25 * 3600, now - 3600, new TextEncoder().encode("x".repeat(32))), key)).toBe("cut");
    expect(await sessionEnd("아무 글자", key)).toBe("cut");
  });
  it("주소에 적힌 모르는 값은 화면에 나오지 않는다", () => {
    for (const v of [undefined, "", "1a", "<b>", "99999"]) expect(sessionEndText(v)).toBe("");
  });
});

describe("로그인 끊기 판 번호", () => {
  it("로그인할 때의 번호와 지금 번호가 같을 때만 통한다(시각은 보지 않는다)", () => {
    expect(sessionValid({ iat: 100, cut: 0 }, 0)).toBe(true);
    expect(sessionValid({ iat: 100, cut: 100 }, 100)).toBe(true);
    expect(sessionValid({ iat: 100, cut: 0 }, 100)).toBe(false); // 끊은 그 1초 안에 먼저 한 로그인
    expect(sessionValid({ iat: 100, cut: 100 }, 101)).toBe(false);
  });
  it("번호가 없는 쿠키(배포 전 로그인)는 받은 시각으로 견주어 그대로 통한다", () => {
    expect(sessionValid({ iat: 100 }, 0)).toBe(true);
    expect(sessionValid({ iat: 101 }, 100)).toBe(true);
    expect(sessionValid({ iat: 100 }, 100)).toBe(false); // 끊은 그 1초 안에 받은 것은 앞뒤를 알 수 없다
    expect(sessionValid({ iat: 99 }, 100)).toBe(false);
    expect(sessionValid({}, 100)).toBe(false);
  });
});
