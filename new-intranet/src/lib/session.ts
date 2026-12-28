import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { cache } from "react";
import { getSessionMember } from "./repo/members";
import type { Member } from "./roles";
import { isAdminTeam, isMgmt } from "./roles";
import { qs, safePath, stripMsg } from "./form";
import { getSettings } from "./settings";
import { logError } from "./log";

const COOKIE = "p8_session";

function secret(): Uint8Array {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET 환경변수(32자 이상)가 필요합니다.");
  return new TextEncoder().encode(s);
}

/** since: 이 로그인의 기준 시각(초). 로그인은 verifyLogin, 비밀번호를 바꾼 기기를 이어 줄 때는 그 저장이 돌려준 값(repo/members.sessionBase·cutSessions) */
export async function startSession(neoNo: number, since: number) {
  // 로그인 유지 시간: 시스템 설정 (기본 24시간, 옛 인트라넷과 같게)
  const MAX_AGE = (await getSettings()).sessionHours * 3600;
  const token = await new SignJWT({ no: neoNo })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt(since)
    .setExpirationTime(new Date(Date.now() + MAX_AGE * 1000))
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
  });
}

/**
 * 비밀번호를 바꾼 저장이 끝난 뒤 이 기기의 로그인을 이어 준다. 저장은 이미 끝났으므로 여기서 실패해도 저장 실패로 알리지 않는다(5차 검토 56과 같은 뿌리).
 * 돌려주는 값: 저장 안내 뒤에 붙일 말(이어 주었으면 빈 글)
 */
export async function resumeSession(neoNo: number, since: number): Promise<string> {
  try {
    await startSession(neoNo, since);
    return "";
  } catch (e) {
    logError("login", "비밀번호를 바꾼 기기의 로그인을 이어 주지 못함", e);
    return " 이 기기는 새 비밀번호로 다시 로그인해 주세요.";
  }
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}

/**
 * 쿠키에는 직원 번호만 두고, 역할은 매 요청 DB에서 다시 읽는다(권한 변경·차단이 바로 반영되도록).
 * 한 요청(화면 하나) 안에서는 한 번만 읽는다(cache): 틀(layout)과 화면(page)이 따로 불러 같은 질의가 두 번 돌던 것을 없앤다.
 */
export const currentUser = cache(async (): Promise<Member | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  let no: number;
  let iat: number;
  try {
    const { payload } = await jwtVerify(token, secret());
    no = Number(payload.no);
    iat = Number(payload.iat) || 0;
  } catch {
    return null; // 만료·위조
  }
  if (!Number.isFinite(no)) return null;
  // DB가 잠깐 끊긴 것은 로그아웃이 아니다: 오류로 올려 "잠시 뒤 다시" 안내가 보이게 한다
  const r = await getSessionMember(no);
  if (!r || Number(r.neo_auth) === 0) return null;
  // 비밀번호를 바꿨거나 로그인이 막혔던 계정: 그보다 먼저 받은 로그인은 통하지 않는다
  if (r.cut_at != null && iat < Number(r.cut_at)) return null;
  const { cut_at: _cut, ...m } = r;
  return m as Member;
});

/** 로그인이 필요하면 로그인 화면으로 보내되, 하던 화면 주소를 같이 넘겨 로그인 뒤 돌아오게 한다. */
export async function requireUser(): Promise<Member> {
  const m = await currentUser();
  if (!m) {
    const had = !!(await cookies()).get(COOKIE)?.value;
    const here = safePath(stripMsg((await headers()).get("x-p8-path") ?? ""), "");
    redirect("/login" + qs({ next: here === "/projects" ? "" : here, expired: had ? "1" : "" }));
  }
  return m;
}

export async function requireMgmt(): Promise<Member> {
  const m = await requireUser();
  if (!isMgmt(m)) redirect("/denied?to=mgmt");
  return m;
}

/** 시스템 설정·변경 기록: 관리팀 계정만 (대표 포함 다른 사람은 볼 수 없다) */
export async function requireAdminTeam(): Promise<Member> {
  const m = await requireUser();
  if (!isAdminTeam(m)) redirect("/denied?to=admin");
  return m;
}
