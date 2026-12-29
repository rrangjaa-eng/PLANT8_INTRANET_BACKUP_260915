/**
 * 남이 먼저 고쳐 저장이 거절됐을 때 칸 하나를 어떻게 다시 채울지 (사용자 결정 2026-12-28, 동시-12: 「내가 고친 칸만 채우기」).
 * 세 값을 견준다: 화면을 열 때의 값(orig), 내가 적은 값(mine), 지금 저장된 값(now, 다른 사람이 고쳤을 수 있다).
 *  - 내가 고치지 않은 칸(mine = orig): 지금 값을 둔다. 예전엔 화면의 모든 칸을 내 화면 값으로 되돌려, 그대로 저장하면 남이 고친 칸이 옛 값으로 돌아갔다.
 *  - 나만 고친 칸(now = orig) · 둘이 같게 고친 칸(now = mine): 내 값을 채운다.
 *  - 둘이 다르게 고친 칸: 내 값을 채우고 clash 에 지금 저장된 값을 돌려준다(화면이 노랗게 칠하고 그 값을 함께 보인다).
 * open: 앞서 겹쳤는데 아직 정하지 않은 칸. 다른 까닭(빠진 칸 등)으로 또 거절돼도 내 값과 저장된 값이 다른 동안은 겹친 표시를 잃지 않는다.
 * startMine·startNow: 저장된 값이 비어 있을 때 화면이 다른 값을 미리 넣어 주는 칸(지급예정일 칸의 지급희망일)에서, 연 때와 지금 칸에 넣어 준 값.
 *   「내가 고쳤나」는 넣어 준 값과, 「남이 고쳤나」는 저장된 값과 견준다. 예전엔 둘 다 넣어 준 값으로 견줘 남이 날짜를 지우거나
 *   희망일과 같은 날짜로 저장한 것을 놓치고 그 위에 덮었다(3차 검토 2). 주지 않으면 저장된 값 그대로 보인다는 뜻이다.
 * sent: 답을 못 받은 등록이다(저장됐는지 모른다). 내가 고치지 않은 칸도 보낸 값을 둔다: 그대로 다시 누르면 같은 내용이어야 서버가 알아본다.
 *   화면이 넣어 주는 값(업체 계좌·잔액·오늘 날짜·다음 순서)이 그사이 달라졌으면 말없이 옛 값을 넣지 않고 겹친 것으로 알린다.
 * 폼 되채우기(components/FormKeeper)와 표의 줄 바로 저장(components/LineCells)이 이 함수 하나를 쓴다. 시험: tests/merge-mine.test.ts
 */
export type Merged<T> = { value: T; clash?: T };

export function mergeMine<T>(orig: T, mine: T, now: T, same: (a: T, b: T) => boolean = Object.is, open = false, startMine: T = orig, startNow: T = now, sent = false): Merged<T> {
  if (sent) [orig, now] = [startMine, startNow];
  if (open) return same(mine, now) ? { value: mine } : { value: mine, clash: now };
  if (!sent && same(mine, startMine)) return { value: startNow };
  if (same(now, orig) || same(now, mine)) return { value: mine };
  return { value: mine, clash: now };
}

/**
 * 되돌아온 화면에서 이 칸의 「지금 저장된 값」. 화면에 보이는 값(shown)이 내 값과 같으면 서버 값이 아니라 내가 적은 글자가 그대로 남은 것일 수 있다
 * (React 가 쥔 칸은 다시 그려도 값을 들고 있다). 그때는 서버가 그려 준 값으로 적어 둔 것(known)을 쓴다.
 * 예전엔 내 글자를 서버 값으로 알고 「이미 겹침이 풀렸다」고 보거나, 처음 연 때의 값을 새 기준으로 적어 다음 저장에서 엉뚱하게 겹쳤다(2차 검토 1·9).
 */
export const savedNow = <T>(shown: T, mine: T, known: T | undefined): T => (known !== undefined && Object.is(shown, mine) ? known : shown);

/** 읽어 주는 프로그램용 이름(폼·표 줄 공통, 5차 검토 88). 단추 이름에는 화면에 보이는 「그 값으로」를 그대로 넣는다: 말로 누르는 사람이 보이는 글자로 부른다 */
export const takeName = (label: string) => `${label} 그 값으로`;
export const clashNoteName = (label: string) => `${label} 겹침`;
/** 칸의 값과 새로 불러온 값(저장된 값, 등록 양식이면 화면이 넣어 주는 값)이 다를 때 칸 옆에 보이는 말 (폼·표 줄 공통) */
export const clashText = (other: string) => `새로 불러온 값: ${other === "" ? "(미입력)" : other}`;
