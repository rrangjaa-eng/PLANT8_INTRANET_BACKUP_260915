"use client";
import { useState } from "react";
import { usePathname } from "next/navigation";

/**
 * 닫거나 다른 화면으로 갈 때까지 남는 안내 한 줄. 꼭 알아야 할 결과(팀장 승인이 풀림)가 다음 칸을 적거나 줄 하나를 저장하면 사라지던 것을 막는다.
 * 화면을 새로 받으면 주소의 안내는 빠지지만 여기 남긴 것은 그대로다.
 */
export function StayNote({ text }: { text: string }) {
  const path = usePathname();
  const [seen, setSeen] = useState({ path, text });
  const [kept, setKept] = useState(text);
  if (seen.path !== path || seen.text !== text) {
    setSeen({ path, text });
    if (text || seen.path !== path) setKept(text);
  }
  if (!kept) return null;
  return (
    <div className="flash warn flash-stick" role="status">
      {kept} <button type="button" className="btn small" onClick={() => setKept("")} aria-label="안내 닫기">닫기</button>
    </div>
  );
}
