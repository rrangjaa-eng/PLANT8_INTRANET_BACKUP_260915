import { errors, jwtVerify } from "jose";

/** 로그인 유지 시간이 지난 뒤에도 쿠키를 남겨 두는 기간(초): 그 사이 다시 오면 왜 로그인이 풀렸는지 알려 준다 */
export const SESSION_COOKIE_EXTRA = 30 * 24 * 3600;

/**
 * 로그인이 통하지 않게 된 까닭. 로그인 화면의 expired 값으로 넘긴다.
 * 유지 시간이 지났으면 그 시간(시간 단위, 로그인할 때의 설정값) "24", 그 밖(비밀번호 변경·차단·위조)이면 "cut".
 * 서명이 맞는 토큰만 만료로 본다.
 */
export async function sessionEnd(token: string, secret: Uint8Array): Promise<string> {
  try {
    await jwtVerify(token, secret);
  } catch (e) {
    if (e instanceof errors.JWTExpired) {
      const hours = Math.round((Number(e.payload.exp) - Number(e.payload.iat)) / 3600);
      if (hours > 0) return String(hours);
    }
  }
  return "cut";
}

/** 로그인 화면의 안내 글. 모르는 값이면 안내하지 않는다 */
export function sessionEndText(expired: string | undefined): string {
  if (/^\d{1,4}$/.test(expired ?? "")) return `로그인한 지 ${Number(expired)}시간이 지나 다시 로그인해 주세요.`;
  return expired === "cut" ? "로그인이 풀렸습니다. 다시 로그인해 주세요." : "";
}
