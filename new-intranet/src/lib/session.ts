import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { getMemberByNo } from "./repo/members";
import type { Member } from "./roles";
import { isMgmt } from "./roles";

const COOKIE = "p8_session";
const MAX_AGE = 60 * 60 * 12; // 12시간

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
  try {
    const { payload } = await jwtVerify(token, secret());
    const no = Number(payload.no);
    if (!Number.isFinite(no)) return null;
    const m = await getMemberByNo(no);
    if (!m || Number(m.neo_auth) === 0) return null;
    return m;
  } catch {
    return null;
  }
}

export async function requireUser(): Promise<Member> {
  const m = await currentUser();
  if (!m) redirect("/login");
  return m;
}

export async function requireMgmt(): Promise<Member> {
  const m = await requireUser();
  if (!isMgmt(m)) redirect("/projects?error=" + encodeURIComponent("경영관리만 쓸 수 있는 메뉴입니다."));
  return m;
}
