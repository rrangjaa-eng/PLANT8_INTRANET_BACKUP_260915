import { errors, jwtVerify } from "jose";

/** 로그인 유지 시간이 지난 뒤에도 쿠키를 남겨 두는 기간(초): 그 사이 다시 오면 왜 로그인이 풀렸는지 알려 준다 */
export const SESSION_COOKIE_EXTRA = 30 * 24 * 3600;

/**
 * 이 로그인이 끊기지 않았는가. cutAt: 지금 로그인 끊기 판 번호(members.cutSql), 끊은 적이 없으면 0.
 * 로그인할 때의 번호와 지금 번호가 같아야 통한다. 번호가 없는 쿠키는 판 번호를 쓰기 전에 받은 것이라 받은 시각으로 견준다(배포했다고 모두 풀리지 않게). 끊은 그 1초 안에 받은 것은 앞뒤를 알 수 없어 받지 않는다
 */
export function sessionValid(t: { iat?: number; cut?: unknown }, cutAt: number): boolean {
  const now = Number(cutAt);
  return t.cut === undefined ? (Number(t.iat) || 0) > now : Number(t.cut) === now;
}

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

/** expired 값이 유지 시간이 지난 것인가 */
export const timedOut = (expired: string | undefined) => /^\d{1,4}$/.test(expired ?? "");
/** 로그아웃했지만 다른 기기의 로그인은 끊지 못했다(login/actions.logoutAction). 스스로 나간 것이라 적던 것은 지운다(FormKeeper) */
export const ONLY_HERE = "here";

/** 로그인 화면의 안내 글. 모르는 값이면 안내하지 않는다 */
export function sessionEndText(expired: string | undefined): string {
  if (timedOut(expired)) return `로그인한 지 ${Number(expired)}시간이 지나 다시 로그인해 주세요.`;
  if (expired === ONLY_HERE) return "이 기기만 로그아웃되었습니다. 다른 기기도 로그아웃하려면 잠시 뒤 다시 로그인해 로그아웃해 주세요.";
  return expired === "cut" ? "로그아웃되었습니다. 다시 로그인해 주세요." : "";
}
