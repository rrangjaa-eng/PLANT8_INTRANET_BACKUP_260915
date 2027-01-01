/**
 * 전환을 예약한 뒤 「자료 가져오기·전환」 화면이 스스로 다시 묻는 것. 화면을 새로고침하라고 시키지 않는다.
 * 화면 부품이 함께 쓰므로 DB 를 읽지 않는다(읽는 곳은 cutover.cutoverWatchNow).
 */
import type { SyncPace } from "./siteNotesText";

/** 다시 묻는 간격 */
export const CUTOVER_WATCH_MS = 30_000;
/** wait: 계속 물어야 하는가 · seen: 처음 그린 것과 다르면 화면을 다시 그린다 · status: 상태 줄의 글 */
export type CutoverWatch = { wait: boolean; seen: string; status: string };

/** 예약됨·진행 중·끊긴 것으로 보임일 때만 기다린다. 「멈춤」·「실패」는 사람이 할 일이 있어 기다리지 않는다 */
export const watchOf = (pace: Pick<SyncPace, "phase" | "status">, seen: string): CutoverWatch => ({
  wait: pace.phase === "requested" || pace.phase === "running" || pace.phase === "overrun",
  seen: `${pace.phase} ${seen}`,
  status: pace.status,
});

/** 전환이 끝난 화면의 맨 위에 둘 다음 할 일 */
export const CUTOVER_DONE = {
  text: "전환이 끝났습니다. 아래 「전환 대조표」를 확인한 뒤 입력을 시작하세요.",
  link: { href: "/settings/sync/after-cutover", label: "전환 뒤 바뀐 것 보기·엑셀" },
};
