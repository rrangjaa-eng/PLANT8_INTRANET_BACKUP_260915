import { SignJWT } from "jose";
import { describe, expect, it } from "vitest";
import { sessionEnd, sessionEndText } from "@/lib/sessionEnd";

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
