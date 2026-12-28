/**
 * 지급예정일을 두 사람이 함께 다룰 때의 규칙 (1차 검토 6, 결정 2026-12-28 동시-12 와 같은 규칙. 시험: tests/pay-due.test.ts).
 * 예전엔 화면의 날짜 칸을 그대로 저장해, 다른 사람이 그사이 저장한 날짜를 옛 화면에서 「승인」만 눌러도 되돌렸다.
 */
import { FormError } from "./form";
import { showDate } from "./dates";

export type DueAsk = {
  /** 칸에서 보낸 날짜("2026-12-10", 빈 값이면 지움) */ iso: string;
  /** 화면을 그릴 때 저장돼 있던 날짜(없었으면 빈 값) */ seen: string;
  /** 화면이 칸에 미리 넣어 준 날짜(저장된 날짜 또는 지급희망일) */ shown: string;
};

/** 칸에 처음 넣을 날짜: 저장된 날짜, 없으면 지급희망일. 목록·결재 대기·요청서가 모두 이것을 쓴다(예전엔 승인 뒤 요청서만 빈칸이었다, 5차 검토 74) */
export const dueStart = (saved: string, wish: string) => saved || wish;

/**
 * 화면이 본 날짜(_due_seen·_due_shown)를 보내지 않는 옛 화면(배포 전에 열어 둔 것). 「저장된 날짜가 없었다」와 다르다:
 * 빈 값으로 읽으면 그사이 다른 사람이 지운 날짜를 되살린다(5차 검토 59).
 */
export const DUE_OLD_SCREEN = "프로그램이 새로 바뀌기 전에 열어 둔 화면이라 저장하지 않았습니다. 화면을 새로 불러왔으니 지급예정일을 확인하고 다시 눌러 주세요.";

/** 다른 사람이 바꾼 날짜를 그대로 두었다는 말(decideDue 의 kept) */
export const dueKeptText = (now: string) => `그사이 다른 사람이 지급예정일을 ${now ? `${showDate(now)}(으)로 저장해` : "지워"} 그대로 두었습니다.`;

/** 결재가 먼저 끝나 함께 보낸 날짜를 저장하지 못했을 때의 말. 날짜를 고치지 않았거나 저장된 날짜와 같으면 알릴 것이 없다(빈 글) */
export const dueLateText = (now: string, ask: DueAsk) =>
  ask.iso === ask.shown || ask.iso === now ? "" : `이미 처리된 결재라 내가 고른 지급예정일(${showDate(ask.iso) || "빈칸"})은 저장하지 않았습니다. 지금 저장된 지급예정일은 ${showDate(now) || "빈칸"}입니다.`;

/**
 * 잠근 뒤 읽은 지금 날짜(now)에 이 요청을 적용한 결과. 다른 사람이 그사이 바꿨을 때
 *  - 내가 칸을 고치지 않았으면 새 날짜를 그대로 둔다(kept)
 *  - 내가 다른 날짜로 고쳤으면 저장하지 않고 두 날짜를 알린다
 */
export function decideDue(now: string, ask: DueAsk): { iso: string; kept: boolean } {
  if (now === ask.seen || now === ask.iso) return { iso: ask.iso, kept: false };
  if (ask.iso === ask.shown) return { iso: now, kept: true };
  throw new FormError(
    `그사이 다른 사람이 지급예정일을 ${now ? `${showDate(now)}(으)로 바꿨습니다` : "지웠습니다"}. 내가 고른 날짜는 ${ask.iso ? showDate(ask.iso) : "빈칸"}입니다. 화면을 새로 불러왔으니 날짜를 확인하고 다시 눌러 주세요.`,
  );
}
