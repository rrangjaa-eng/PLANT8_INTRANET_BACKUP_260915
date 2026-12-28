"use client";
import { useLinkStatus } from "next/link";

/**
 * 누른 메뉴·쪽 번호 옆에 바로 도는 「불러오는 중」 표시(불편-55). <Link> 안에 넣는다.
 * 화면이 넘어가기 전까지만 보인다. 아주 빨리 열리면 깜박이지 않게 CSS 가 잠깐(0.12초) 뒤에 보인다.
 * loading.tsx 는 쓰지 않는다: 보던 표를 지우고 빈 화면을 먼저 보이기 때문이다.
 */
export function LinkWait() {
  const { pending } = useLinkStatus();
  return pending ? <span className="link-wait" role="status" aria-label="불러오는 중" /> : null;
}
