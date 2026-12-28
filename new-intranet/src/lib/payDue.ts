/**
 * 지급예정일을 두 사람이 함께 다룰 때의 규칙 (1차 검토 6, 결정 2026-12-28 동시-12 와 같은 규칙. 시험: tests/pay-due.test.ts).
 * 예전엔 화면의 날짜 칸을 그대로 저장해, 다른 사람이 그사이 저장한 날짜를 옛 화면에서 「승인」만 눌러도 되돌렸다.
 */
import { FormError } from "./form";
import { showDate } from "./dates";

export type DueAsk = {
  /** 칸에서 보낸 날짜("2026-12-10", 빈 값이면 지움) */ iso: string;
  /** 화면을 그릴 때 저장돼 있던 날짜(없었으면 빈 값) */ seen: string;
  /** 화면이 칸에 미리 넣어 준 날짜(저장된 날짜 또는 지급희망일). 모르면 undefined: 고친 것으로 본다 */ shown?: string;
};

/**
 * 잠근 뒤 읽은 지금 날짜(now)에 이 요청을 적용한 결과. 다른 사람이 그사이 바꿨을 때
 *  - 내가 칸을 고치지 않았으면 새 날짜를 그대로 둔다(kept)
 *  - 내가 다른 날짜로 고쳤으면 저장하지 않고 두 날짜를 알린다
 */
export function decideDue(now: string, ask: DueAsk): { iso: string; kept: boolean } {
  if (now === ask.seen || now === ask.iso) return { iso: ask.iso, kept: false };
  if (ask.shown !== undefined && ask.iso === ask.shown) return { iso: now, kept: true };
  throw new FormError(
    `그사이 다른 사람이 지급예정일을 ${now ? `${showDate(now)}(으)로 바꿨습니다` : "지웠습니다"}. 내가 고른 날짜는 ${ask.iso ? showDate(ask.iso) : "빈칸"}입니다. 화면을 새로 불러왔으니 날짜를 확인하고 다시 눌러 주세요.`,
  );
}
