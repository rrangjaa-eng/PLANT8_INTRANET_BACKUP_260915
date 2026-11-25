import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { getMemberByNo } from "./repo/members";
import type { Member } from "./roles";
import { isMgmt } from "./roles";
import { qs, safePath, stripMsg } from "./form";

const COOKIE = "p8_session";
const MAX_AGE = 60 * 60 * 24; // 24시간 (옛 인트라넷과 같게)

function secret(): Uint8Array {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET 환경변수(32자 이상)가 필요합니다.");
  return new TextEncoder().encode(s);
}

export async function startSession(neoNo: number) {
  const token = await new SignJWT({ no: neoNo })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function endSession() {
  (await cookies()).delete(COOKIE);
}

/** 쿠키에는 직원 번호만 두고, 역할은 매 요청 DB에서 다시 읽는다(권한 변경·차단이 바로 반영되도록). */
export async function currentUser(): Promise<Member | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  let no: number;
  try {
    const { payload } = await jwtVerify(token, secret());
    no = Number(payload.no);
  } catch {
    return null; // 만료·위조
  }
  if (!Number.isFinite(no)) return null;
  // DB가 잠깐 끊긴 것은 로그아웃이 아니다: 오류로 올려 "잠시 뒤 다시" 안내가 보이게 한다
  const m = await getMemberByNo(no);
  if (!m || Number(m.neo_auth) === 0) return null;
  return m;
}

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
  if (!isMgmt(m)) redirect("/projects?error=" + encodeURIComponent("경영관리만 쓸 수 있는 메뉴입니다."));
  return m;
}
