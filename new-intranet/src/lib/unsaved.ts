/**
 * 「저장하지 않은 고침이 있다」 한 가지 표시.
 *
 * 화면에 저장 전 값이 있으면 인쇄하지 않는다: 인쇄본은 저장된 값으로 만들므로 화면과 종이가 달라진다
 * (예: 대조표에서 회계 원장 매출을 고치고 저장 전에 「출력」하면 옛 값이 찍혔다).
 * 저장 전 값은 두 가지다.
 *   - 사람이 칸을 고침: InputGuard 가 세는 「적던 폼」(떠날까요 물음과 같은 것)
 *   - 서버가 새 값으로 다시 채워 보낸 화면: 페이지가 <UnsavedPage when> 를 둔다(holdPage)
 *     (예: 페이먼트 줄 실행가·업체가 바뀌어 금액·입금 계좌를 다시 채움)
 * InputGuard 가 둘을 합쳐 <html> 에 UNSAVED_ATTR 를 달고 UNSAVED_EVENT 를 알린다. 인쇄 단추(PrintButton)는 「저장 뒤 인쇄」로 막히고,
 * 브라우저 인쇄(Ctrl+P)도 globals.css 가 인쇄 문서 대신 PRINT_BLOCKED 안내(PrintUnsaved)를 찍는다.
 */
export const UNSAVED_ATTR = "data-unsaved";
export const UNSAVED_EVENT = "p8:unsaved";
/** 「다시 채운 화면」 수가 바뀜 → InputGuard 가 표시를 다시 맞춘다 */
export const UNSAVED_RECHECK = "p8:unsaved-recheck";
export const PRINT_BLOCKED = "저장하지 않은 고침이 있습니다. 저장한 뒤 인쇄해 주세요.";

let held = 0;
/** 서버가 다시 채워 보낸 화면이 떠 있는 동안 잡는다. 돌려준 함수로 놓는다 */
export function holdPage(): () => void {
  held++;
  window.dispatchEvent(new Event(UNSAVED_RECHECK));
  return () => {
    held--;
    window.dispatchEvent(new Event(UNSAVED_RECHECK));
  };
}
export const pageHeld = () => held > 0;

/**
 * 「지금 떠나면 잃는 일이 있다」는 등록(예: 증빙을 올리는 중). InputGuard 가 적던 폼과 함께 링크·뒤로 가기·창 닫기에서 묻는다.
 * 저장된 값과 화면이 다른 것은 아니어서 인쇄 막기(UNSAVED_ATTR)에는 넣지 않는다.
 */
const leaves = new Map<symbol, string>();
/** why: 떠나면 무엇을 잃는지 한 문장. 돌려준 함수로 푼다 */
export function holdLeave(why: string): () => void {
  const k = Symbol();
  leaves.set(k, why);
  return () => void leaves.delete(k);
}
export const leaveHeld = () => [...new Set(leaves.values())].join("\n");
/** 떠나겠다고 답했다: 이어지는 beforeunload 가 한 번 더 묻지 않게 비운다. 화면에 남아 상태가 바뀌면 다시 등록된다 */
export const passLeave = () => leaves.clear();

const LEAVE = "저장하지 않은 입력이 있습니다. 이 화면을 떠나면 적은 내용이 사라집니다.";
/** 떠나기 전에 물을 말. 물을 것이 없으면 "" */
export const leaveAsk = (dirty: boolean, held: string) => {
  const why = [held, dirty ? LEAVE : ""].filter(Boolean).join("\n");
  return why && `${why} 떠날까요?`;
};
