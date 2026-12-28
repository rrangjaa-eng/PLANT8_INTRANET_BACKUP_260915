/**
 * 증빙 칸(PayFiles)이 결재 단추(PaymentButtons)에 알리는 말. 둘은 다른 양식이라 브라우저의 양식 확인만으로는 이어지지 않는다.
 * 비어 있지 않으면 승인할 수 없다: 증빙을 올리는 중이거나, 화면을 연 뒤 증빙이 바뀌어 결재 지문이 옛것이다.
 */
let msg = "";
const subs = new Set<() => void>();
export const filesHold = {
  set(m: string) {
    if (m === msg) return;
    msg = m;
    subs.forEach((f) => f());
  },
  get: () => msg,
  on(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
};
/** 막는 칸의 이름: 까닭의 첫 문장(화면 읽기가 읽는다) */
export const holdLabel = (m: string) => m.split(".")[0];
