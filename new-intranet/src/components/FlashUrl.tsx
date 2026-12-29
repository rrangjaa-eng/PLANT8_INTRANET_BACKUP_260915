"use client";
import { useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { withoutFlash } from "@/lib/flashParams";
import { handsOver } from "./Pop";

/**
 * 완료·오류 안내가 화면에 그려진 뒤 주소창에서 msg·error 를 뗀다. 새로고침·뒤로가기 때 같은 안내가 다시 뜨지 않게 한다.
 * 안내(Flash)와 함께 그려지므로, 저장 뒤 화면 이동이 끝나 안내가 실제로 보인 다음에 돈다(예전에는 80ms·600ms 뒤 두 번 뗐다).
 * 같은 안내가 연달아 와도(주소가 다시 msg 를 가지면) 다시 돈다.
 * 기록 상태를 null 로 넘겨 Next 라우터도 바뀐 주소를 알게 한다. 그래야 라우터가 옛 주소(안내 포함)를 다시 적지 않는다.
 * 화면의 안내 글은 그대로 남는다(서버에 다시 묻지 않는다). 안내만 뗀 주소는 같은 화면으로 보므로(lib/flashParams.ts),
 * 떠날까요 보호(InputGuard)가 적던 내용 표시를 지우지 않는다.
 */
export function FlashUrl() {
  const query = useSearchParams().toString();
  useEffect(() => {
    const s = withoutFlash(query);
    if (s === query || handsOver(location.pathname)) return;
    window.history.replaceState(null, "", location.pathname + (s ? `?${s}` : "") + location.hash);
  }, [query]);
  return null;
}
