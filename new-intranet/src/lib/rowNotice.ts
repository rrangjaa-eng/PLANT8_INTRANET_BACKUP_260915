/**
 * 페이먼트 표의 안내 한 자리(TableLock 이 화면 아래 가운데에 띄운다). 항목마다 따로 띄우면 앞선 오류·저장 중·새 결과가 같은 곳에 겹치고,
 * 등록돼 사라진 항목의 완료 안내는 보일 곳이 없다. 새 안내는 앞 안내를 갈아 치운다. name: 어느 항목인가
 */
export type RowNotice = { ok: boolean; msg: string; name?: string };
let now: RowNotice | null = null;
const watchers = new Set<() => void>();
export const rowNotice = () => now;
export function notify(n: RowNotice | null) {
  now = n;
  watchers.forEach((f) => f());
}
/** 그 안내가 아직 떠 있으면 치운다 */
export const unnotify = (msg: string) => void (now?.msg === msg && notify(null));
export function watchNotice(f: () => void): () => void {
  watchers.add(f);
  return () => void watchers.delete(f);
}
