"use client";
import { useEffect } from "react";
import { withEpoch } from "@/lib/dataEpochHeader";
import { forgetKept } from "./FormKeeper";

/** 이 탭이 마지막으로 본 자료 판(sessionStorage). 로그인 화면을 거쳐 문서가 새로 열려도 앞서 적어 둔 입력이 어느 판의 것인지 안다 */
const SEEN = "p8:epoch";

/** 이 문서(탭)를 연 때의 자료 판. 메뉴로 화면을 옮겨도 바꾸지 않는다: 앞서 받아 둔 화면이 브라우저에 남아 있을 수 있다 */
let opened: string | null = null;

/** 연 때의 자료 판을 요청마다 붙인다. 서버가 다른 판을 주면(전환·되살리기가 끝남) 남은 옛 화면이 없게 문서를 새로 연다. 까닭은 lib/dataEpoch.ts */
export function DataEpoch({ value }: { value: string }) {
  if (typeof window !== "undefined" && opened === null) {
    opened = value;
    window.fetch = withEpoch(window.fetch.bind(window), value, location.origin);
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
