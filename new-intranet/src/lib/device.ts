import "server-only";
import { headers } from "next/headers";
import { awaitingCount } from "./repo/awaiting";
import type { Member } from "./roles";

/**
 * 휴대폰에서 온 요청인가. 화면 모양은 CSS가 화면 폭(760px 이하)으로 정하고,
 * 이 값은 로그인 뒤 처음 보여 줄 화면을 고를 때, 로그인 폼이 화면 폭을 알려 주지 못한 경우에만 쓴다(태블릿·PC는 false).
 */
export async function isPhone(): Promise<boolean> {
  const ua = (await headers()).get("user-agent") ?? "";
  return /iPhone|iPod|Android.+Mobile|Mobile.+Firefox|Windows Phone/i.test(ua);
}

/**
 * 로그인 뒤 처음 보이는 화면: 휴대폰은 늘 결재 대기, PC는 지금 결재할 것이 있을 때만 결재 대기이고 아니면 프로젝트 목록.
 * narrow: 로그인 폼이 알려 준 화면 폭("1" 휴대폰 폭, "0" 넓음). 없으면 기기 종류로 정한다
 */
export async function homePath(me: Member, narrow = ""): Promise<string> {
  const phone = narrow === "1" || (narrow !== "0" && (await isPhone()));
  return phone || (await awaitingCount(me)) > 0 ? "/inbox" : "/projects";
}
