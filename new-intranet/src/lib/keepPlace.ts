import { withoutFlash } from "./flashParams";

/**
 * 저장한 뒤 보던 자리로 되돌리는 계산. 저장하면 늘 화면 맨 위로 가, 긴 표의 아래쪽을 고칠 때마다 다시 찾아 내려와야 했다.
 * 언제 적고 되돌리는지는 components/placeKeeper 가 정한다.
 */
export type Place = {
  path: string; query: string;
  /** 누를 때 화면이 내려가 있던 만큼 */ y: number;
  /** 누를 때 보이던 것들의 이름표와 화면에서의 높이. 앞의 것부터 찾는다 */ spots: { key: string; top: number }[];
};

/**
 * 저장의 답이 누르던 그 화면인가. 저장 뒤에는 열려 있던 양식의 조건(edit·new)이 빠지기도 하므로, 남은 조건이 모두 그대로면 같은 화면이다.
 * 다만 등록 양식(new)이 닫혔으면 되돌리지 않는다: 방금 등록한 것은 목록 맨 위에 있다.
 * 주소가 자리(#)를 가리키면 그 자리를 보이려는 것이니 되돌리지 않는다.
 */
export function samePlace(was: { path: string; query: string }, now: { path: string; query: string; hash: string }): boolean {
  if (was.path !== now.path || now.hash.length > 1) return false;
  const before = new URLSearchParams(withoutFlash(was.query));
  const after = new URLSearchParams(withoutFlash(now.query));
  if (before.has("new") && !after.has("new")) return false;
  return [...after].every(([k, v]) => before.get(k) === v);
}

/** 어디까지 내릴까. y: 지금 내려가 있는 만큼, topOf: 그 이름표가 지금 있는 높이(없어졌으면 null). 아무것도 못 찾으면 적어 둔 만큼 */
export function placeY(p: Place, y: number, topOf: (key: string) => number | null): number {
  for (const s of p.spots) {
    const top = topOf(s.key);
    if (top !== null) return Math.max(0, y + top - s.top);
  }
  return p.y;
}
