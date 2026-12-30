import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { cache } from "react";
import { getSessionMember } from "./repo/members";
import type { Member } from "./roles";
import { canLogin, isAdminTeam, isMgmt } from "./roles";
import { qs, safePath, stripMsg } from "./form";
import { HOME } from "./home";
import { getSettings } from "./settings";
import { logError } from "./log";
import { noteActing } from "./once";
import { SESSION_COOKIE_EXTRA, sessionEnd, sessionValid } from "./sessionEnd";

const COOKIE = "p8_session";

function secret(): Uint8Array {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET 환경변수(32자 이상)가 필요합니다.");
  return new TextEncoder().encode(s);
}

/** cut: 비밀번호를 확인하기 전에 읽은 로그인 끊기 판(members.sessionCut). 그 뒤 비밀번호가 바뀌었거나 로그인이 막혔으면 이 로그인은 처음부터 통하지 않는다. 비밀번호를 바꾼 저장은 그 트랜잭션에서 읽은 값을 넘긴다 */
export async function startSession(neoNo: number, cut: number) {
  // 로그인 유지 시간: 시스템 설정 (기본 24시간, 옛 인트라넷과 같게)
  const MAX_AGE = (await getSettings()).sessionHours * 3600;
  const token = await new SignJWT({ no: neoNo, cut })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(new Date(Date.now() + MAX_AGE * 1000))
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    // 쿠키는 로그인 유지 시간보다 오래 둔다. 로그인이 통하는 기간은 토큰의 만료(위 setExpirationTime)가 서버에서 정한다.
    // 둘이 같으면 시간이 지난 순간 브라우저가 쿠키를 먼저 지워, 「시간이 지나 다시 로그인」을 알려 줄 근거가 없었다(2026-12-28)
    maxAge: MAX_AGE + SESSION_COOKIE_EXTRA,
  });
}

/**
 * 비밀번호를 바꾼 저장이 끝난 뒤 이 기기의 로그인을 이어 준다. 저장은 이미 끝났으므로 여기서 실패해도 저장 실패로 알리지 않는다(5차 검토 56과 같은 뿌리).
 * 돌려주는 값: 저장 안내 뒤에 붙일 말(이어 주었으면 빈 글)
 */
export async function resumeSession(neoNo: number, cut: number): Promise<string> {
  try {
    await startSession(neoNo, cut);
    return "";
  } catch (e) {
    logError("login", "비밀번호를 바꾼 기기의 로그인을 이어 주지 못함", e);
    return " 이 기기는 새 비밀번호로 다시 로그인해 주세요.";
  }
}

/** 이 기기의 로그인이 통하지 않게 된 까닭(sessionEnd). 로그인한 적이 없으면 빈 글 */
export async function endedBy(): Promise<string> {
  const token = (await cookies()).get(COOKIE)?.value;
  return token ? sessionEnd(token, secret()) : "";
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
  let mine: { iat?: number; cut?: unknown };
  try {
    const { payload } = await jwtVerify(token, secret());
    no = Number(payload.no);
    mine = payload;
  } catch {
    return null; // 만료·위조
  }
  if (!Number.isFinite(no)) return null;
  // DB가 잠깐 끊긴 것은 로그아웃이 아니다: 오류로 올려 "잠시 뒤 다시" 안내가 보이게 한다
  const r = await getSessionMember(no);
  if (!r || !canLogin(r)) return null;
  // 비밀번호를 바꿨거나 로그인이 막혔던 계정: 그보다 먼저 비밀번호를 확인한 로그인은 통하지 않는다
  if (!sessionValid(mine, r.cut_at)) return null;
  const { cut_at: _cut, ...m } = r;
  return m as Member;
});

/** 로그인이 필요하면 로그인 화면으로 보내되, 하던 화면 주소를 같이 넘겨 로그인 뒤 돌아오게 한다. */
export async function requireUser(): Promise<Member> {
  const m = await currentUser();
  if (!m) {
    const here = safePath(stripMsg((await headers()).get("x-p8-path") ?? ""), "");
    const ended = await endedBy();
    // 새로 들어온 사람의 첫 화면(HOME)은 주소에 적지 않는다: 돌아갈 곳이 아니라 로그인 뒤 어차피 가는 곳이다
    redirect("/login" + qs({ next: here === HOME && !ended ? "" : here, expired: ended }));
  }
  noteActing(m); // 저장이면, 저장하는 순간의 자격을 db.tx 가 다시 본다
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
