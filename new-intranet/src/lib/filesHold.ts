/**
 * 증빙 칸(PayFiles)이 결재 단추(PaymentButtons)에 알리는 말. 둘은 다른 양식이라 브라우저의 양식 확인만으로는 이어지지 않는다.
 * 비어 있지 않으면 승인할 수 없다: 증빙을 올리는 중이거나, 화면을 연 뒤 증빙이 바뀌어 결재 지문이 옛것이다.
 * lose: 지금 화면이 다시 그려지면 올리던 파일을 잃는다. 이때는 반려·요청 취소·삭제·지급예정일 저장도 막는다(저장이 끝나면 화면이 다시 그려진다).
 */
let msg = "", lose = false, moved = false, seen: string | undefined;
const subs = new Set<() => void>();
export const filesHold = {
  set(m: string, l = false) {
    if (m === msg && l === lose) return;
    msg = m;
    lose = l;
    subs.forEach((f) => f());
  },
  get: () => msg,
  /** 화면을 그린 뒤 이 화면에서 증빙이 바뀌었는가(FilesMoved 가 그 전에 그린 표 옆에 알린다) */
  setMoved(on: boolean) {
    if (on === moved) return;
    moved = on;
    subs.forEach((f) => f());
  },
  moved: () => moved,
  /** 증빙이 바뀐 것만으로는 막지 않는 동작(반려·요청 취소·삭제·지급예정일 저장)이 볼 말 */
  getLose: () => (lose ? msg : ""),
  /** 증빙 칸에 지금 보이는 증빙의 지문(fileKinds.filesSeen, 「개수:…」. 증빙 칸이 없는 화면은 undefined). 페이먼트 삭제가 화면을 연 때가 아니라 지금 보이는 증빙으로 묻고 보내게 */
  setSeen: (s?: string) => void (seen = s),
  seen: () => seen,
  on(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
};
/** 막는 칸의 이름: 까닭의 첫 문장(화면 읽기가 읽는다) */
export const holdLabel = (m: string) => m.split(".")[0];
