import { notFound } from "next/navigation";
import { requireUser } from "@/lib/session";

/** 없는 주소도 메뉴가 있는 틀 안에서 안내한다(균형-23: 예전엔 메뉴 줄 없이 안내 상자만 떠서 돌아갈 곳이 없었다). 로그인 전이면 다른 화면처럼 로그인으로 */
export default async function Missing() {
  await requireUser();
  notFound();
}
