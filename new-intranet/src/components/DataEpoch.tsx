"use client";
import { useEffect, useLayoutEffect } from "react";
import { withEpoch } from "@/lib/dataEpochHeader";
import { dropDirty } from "./dirtyForms";
import { withMsg } from "@/lib/form";
import { forgetKept } from "./FormKeeper";
import { ownerNow, setOwner } from "./tabStore";

/** 이 탭이 마지막으로 본 자료 판(sessionStorage). 로그인 화면을 거쳐 문서가 새로 열려도 앞서 적어 둔 입력이 어느 판의 것인지 안다 */
const SEEN = "p8:epoch";

/** 이 문서(탭)를 연 때의 자료 판. 메뉴로 화면을 옮겨도 바꾸지 않는다: 앞서 받아 둔 화면이 브라우저에 남아 있을 수 있다 */
let opened: string | null = null;

/** 새로 연 화면에 보일 말(안내 칸 error 로 싣는다) */
const CHANGED = "로그인한 직원이 바뀌어 화면을 새로 열었습니다. 앞 직원이 적거나 체크하고 저장하지 않은 것은 지웠습니다.";
let why = CHANGED;
/**
 * who(서버가 지금 확인한 직원)가 이 문서를 연 직원과 다르면 앞 직원이 체크하고 적고 안내받은 것을 모두 버리고 문서를 새로 연다.
 * 새로 읽기만 하면 바뀌지 않은 칸은 그대로 남아, 앞 직원이 체크한 건이 새 직원의 여러 건 저장에 들어갔다. 기능마다 따로 가리지 않고 여기 한 곳에서 한다.
 * 문서의 주인은 바꾸지 않는다: 새로 여는 것을 멈추거나 그 전에 저장을 누르면 서버가 받지 않는다(WHO_HEADER, action.ownScreen).
 * 부르는 곳은 둘이다: 화면 틀을 새로 받은 때(useOwner), 그리고 메뉴로 옮기거나 탭으로 돌아온 때(SiteNotes. 메뉴로 옮기면 틀은 다시 오지 않는다)
 */
export function leaveIfOther(who: string) {
  const was = ownerNow();
  if (!was || was === who) return;
  forgetKept();
  dropDirty(); // 「떠날까요?」를 묻지 않는다
  // 방금 저장이 거절된 안내가 주소에 있으면 그것을 보인다. 새로 열리기 전에 다시 불려도(두 곳이 부른다) 그 안내를 덮지 않는다
  why = new URLSearchParams(location.search).get("error") ?? why;
  location.replace(withMsg(location.pathname + location.search, why, "error"));
}
/** 화면에 그려지기 전에 한다(useLayoutEffect): 그 뒤에 도는 되채우기(FormKeeper)가 앞 직원 것을 쓰지 않게 */
export function useOwner(who: string) {
  useLayoutEffect(() => {
    if (!ownerNow()) setOwner(who);
    leaveIfOther(who);
  }, [who]);
}

/** 연 때의 자료 판을 요청마다 붙인다. 서버가 다른 판을 주면(전환·되살리기가 끝남) 남은 옛 화면이 없게 문서를 새로 연다. 까닭은 lib/dataEpoch.ts */
export function DataEpoch({ value, who }: { value: string; who: string }) {
  useOwner(who);
  if (typeof window !== "undefined" && opened === null) {
    opened = value;
    window.fetch = withEpoch(window.fetch.bind(window), value, location.origin, ownerNow);
  }
  useEffect(() => {
    // FormKeeper 가 되살리기 전에 버린다(안쪽 부품의 효과가 먼저 돈다): 같은 번호의 다른 자료에 채우지 않게
    try {
      const seen = sessionStorage.getItem(SEEN);
      if (seen !== null && seen !== value) forgetKept();
      sessionStorage.setItem(SEEN, value);
    } catch {
      /* 저장소를 못 쓰는 브라우저면 적어 둔 입력도 없다 */
    }
    if (opened !== value) location.reload();
  }, [value]);
  return null;
}
