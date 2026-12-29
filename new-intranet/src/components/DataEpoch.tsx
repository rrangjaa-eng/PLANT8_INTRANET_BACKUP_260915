"use client";
import { useEffect, useLayoutEffect } from "react";
import { withEpoch } from "@/lib/dataEpochHeader";
import { dropDirty } from "./dirtyForms";
import { withMsg } from "@/lib/form";
import { forgetKept } from "./FormKeeper";
import { ownerBegan, ownerNow, setOwner } from "./tabStore";

/** 이 탭이 마지막으로 본 자료 판(sessionStorage). 로그인 화면을 거쳐 문서가 새로 열려도 앞서 적어 둔 입력이 어느 판의 것인지 안다 */
const SEEN = "p8:epoch";

/** 이 문서(탭)를 연 때의 자료 판. 메뉴로 화면을 옮겨도 바꾸지 않는다: 앞서 받아 둔 화면이 브라우저에 남아 있을 수 있다 */
let opened: string | null = null;

/** 새로 연 화면에 보일 말(안내 칸 error 로 싣는다) */
const CHANGED = "로그인한 직원이 바뀌어 화면을 새로 열었습니다. 앞 직원이 적거나 체크하고 저장하지 않은 것은 지웠습니다.";
/** 이 브라우저에 마지막으로 로그인한 직원(localStorage). 로그인은 탭끼리 함께 쓰므로, 한 탭이 새 직원의 화면을 받으면 다른 탭도 바로 안다(storage 알림) */
const NOW = "p8:who";
type Now = { who: string; at: number };
const nowIn = (): Now | null => {
  try {
    return JSON.parse(localStorage.getItem(NOW) ?? "null") as Now | null;
  } catch {
    return null;
  }
};
/** 앞 직원의 화면이라 떠나는 중이면 새 화면에 보일 말 */
let leaving = "";
/**
 * 지금 로그인한 직원(who)이 이 문서를 연 직원과 다르면 내용을 바로 가리고(globals.css 의 html[data-other]: 인쇄해도 안내만 나온다),
 * 앞 직원이 체크하고 적고 안내받은 것을 모두 버리고 프로젝트 목록으로 문서를 새로 연다. 기능마다 따로 가리지 않고 여기 한 곳에서 한다.
 * 같은 주소로 열지 않는다: 주소에도 앞 직원이 고른 것이 있다(그룹페이먼트의 line). 저장이 거절됐을 때 가는 곳과 같다(action.run).
 * 문서의 주인은 바꾸지 않는다: 새로 여는 것이 멈추거나 이 알림이 닿지 않아도 서버가 저장을 받지 않는다(WHO_HEADER, action.ownScreen).
 */
export function leaveIfOther(who: string) {
  const was = ownerNow();
  // 떠나던 화면으로 되돌아왔으면(뒤로 가기) 그사이 같은 직원이 되었어도 가려져 있으니 다시 연다
  if (!leaving && (!was || was === who)) return;
  leaving = new URLSearchParams(location.search).get("error") || leaving || CHANGED; // 방금 저장이 거절된 안내가 있으면 그것
  document.documentElement.setAttribute("data-other", "");
  forgetKept();
  dropDirty(); // 「떠날까요?」를 묻지 않는다
  location.replace(withMsg("/projects", leaving, "error"));
}
/** 화면에 그려지기 전에 한다(useLayoutEffect): 그 뒤에 도는 되채우기(FormKeeper)가 앞 직원 것을 쓰지 않게 */
export function useOwner(who: string) {
  useLayoutEffect(() => {
    if (!ownerNow()) setOwner(who);
    if (ownerNow() !== who) return leaveIfOther(who); // 알리는 것은 새로 연 문서가 한다
    const last = nowIn();
    // 이 문서를 부른 뒤에 다른 탭이 새 직원의 화면을 받았으면 늦게 뜬 앞 직원의 화면이다: 다른 탭에 알리지 않고 이 화면만 새로 연다(앞으로 간 시계는 믿지 않는다)
    if (last && last.who !== who && last.at > ownerBegan() && last.at <= Date.now()) return leaveIfOther(last.who);
    try {
      localStorage.setItem(NOW, JSON.stringify({ who, at: Date.now() } satisfies Now));
    } catch {
      return; // 저장소를 못 쓰는 브라우저: 적힌 번호를 믿을 수 없으니 틀을 새로 받은 때만 안다
    }
    const look = () => leaveIfOther(nowIn()?.who ?? who);
    // 다른 탭이 알린 때. 잠든 탭·뒤로 가기로 되살아난 화면은 알림을 못 받았을 수 있어 돌아온 때도 본다
    window.addEventListener("storage", look);
    window.addEventListener("focus", look);
    window.addEventListener("pageshow", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("storage", look);
      window.removeEventListener("focus", look);
      window.removeEventListener("pageshow", look);
      document.removeEventListener("visibilitychange", look);
    };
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
