/**
 * 저장 결과 안내가 주소에 붙는 칸(msg·error, 긴 화면에서 안내를 보일 묶음 sec, 안내가 가리키는 항목 showline, 고쳐서 다시 보낸 등록을 하나 더 할지 물을 것 again, 이 폼의 한 번용 표로 저장된 것이 없음을 서버가 확인함 free, 이 저장으로 내가 고른 것이 실제로 바뀜 own(formMatch.OwnOf)). 안내는 방금 한 일의 결과일 뿐 화면(어느 목록·어느 조건)이 아니다.
 * 그래서 「같은 화면인가」를 볼 때(떠날까요 보호, 보던 목록 기억)와 주소에서 안내를 뗄 때 모두 이 한 곳의 규칙을 쓴다.
 */
export const FLASH_KEYS = ["msg", "error", "sec", "showline", "again", "free", "own"] as const;

/** 주소의 검색 부분에서 안내 칸을 뺀 것 */
export function withoutFlash(query: string): string {
  const q = new URLSearchParams(query);
  for (const k of FLASH_KEYS) q.delete(k);
  return q.toString();
}

/** 주소에서 목록의 조건만(페이지·정렬·안내를 뺀 것). 빈 칸은 조건이 아니고 차례도 상관없다: 검색 폼은 빈 칸도 보내고(company=&cate1=), 저장하고 돌아갈 주소(form.qs)는 뺀다. 다르면 검색 칸의 값도 달라야 한다 */
export function listCond(query: string): string {
  const q = new URLSearchParams(withoutFlash(query));
  for (const k of ["page", "sort", "dir"]) q.delete(k);
  return new URLSearchParams([...q].filter(([, v]) => v).sort()).toString();
}
