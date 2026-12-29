import { describe, expect, it } from "vitest";
import { mailUnsure } from "@/lib/mail";

const err = (code: string, message: string, responseCode?: number) => Object.assign(new Error(message), { code, responseCode });

describe("반려 메일: 안 간 것과 갔는지 모르는 것", () => {
  it("보내던 연결이 끊기거나 답이 늦으면 모름", () => {
    for (const e of [err("ETIMEDOUT", "Timeout"), err("ECONNECTION", "Connection closed unexpectedly"), err("ESOCKET", "read ECONNRESET")]) expect(mailUnsure(e)).toBe(true);
  });
  it("서버가 거절했거나 연결하지 못했으면 실패", () => {
    for (const e of [err("EAUTH", "Invalid login", 535), err("EENVELOPE", "No recipients", 550), err("ESOCKET", "connect ECONNREFUSED 1.2.3.4:587"), err("EDNS", "getaddrinfo ENOTFOUND x"),
      err("ETIMEDOUT", "Connection timeout"), err("ETIMEDOUT", "Greeting never received"), new Error("SMTP 설정 없음"), null]) expect(mailUnsure(e)).toBe(false);
  });
});
