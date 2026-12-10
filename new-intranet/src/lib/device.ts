import "server-only";
import { headers } from "next/headers";

/**
 * 휴대폰에서 온 요청인가. 화면 모양은 CSS가 화면 폭(760px 이하)으로 정하고,
 * 이 값은 로그인 뒤 처음 보여 줄 화면을 고를 때, 로그인 폼이 화면 폭을 알려 주지 못한 경우에만 쓴다(태블릿·PC는 false).
 */
export async function isPhone(): Promise<boolean> {
  const ua = (await headers()).get("user-agent") ?? "";
  return /iPhone|iPod|Android.+Mobile|Mobile.+Firefox|Windows Phone/i.test(ua);
}

/** 로그인 뒤 처음 보이는 화면: 휴대폰은 결재 대기, 그 밖에는 프로젝트 목록 */
export const homePath = async () => ((await isPhone()) ? "/inbox" : "/projects");
