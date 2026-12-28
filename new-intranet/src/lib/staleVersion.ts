/**
 * 배포 뒤 옛 화면에서 누른 저장 알아보기 한 곳(2026-12-28 사용자 결정).
 * 새 버전이 뜨면 서버의 저장 함수 이름표(Server Action ID)와 화면 조각 파일이 바뀐다. 그 전에 열어 둔 화면에서 저장을 누르면
 * 서버가 「그런 저장 함수 없음」으로 답하고(Next.js: 404 + 머리글 x-nextjs-action-not-found + 본문 "Server action not found."),
 * 화면은 UnrecognizedActionError 를 던진다(머리글이 중간에서 빠지면 본문 글을 담은 오류).
 * 옛 화면이 새 화면 조각을 받으려다 실패하면 ChunkLoadError 가 난다. 둘 다 연결 문제가 아니라 「새로고침하면 되는」 일이라 따로 안내한다.
 * Next.js 를 올려 이름·글이 바뀌면 tests/stale-version.test.ts 가 실패한다(설치된 next 안에서 같은 것을 찾는다).
 */
export const NEXT_ACTION_NOT_FOUND = "Server action not found.";
export const NEXT_UNRECOGNIZED_ACTION = "UnrecognizedActionError";
/** 사용자에게 보이는 안내(사용자가 정한 문구). 폼 저장은 FormKeeper 가 적던 내용을 새로고침 뒤 다시 채운다(app/error.tsx → markRetry).
 * 줄마다 바로 저장·줄 추가(LineCells·NewLineRows)는 lib/rowKeep.ts 가 같은 일을 한다 */
export const STALE_TITLE = "새 버전이 나왔습니다";
export const STALE_DO = "새로고침 뒤 다시 저장해 주세요.";
export const STALE_MSG = `${STALE_TITLE}. ${STALE_DO}`;

/** 서버가 저장 함수를 몰라 아예 돌리지 않았다: 저장되지 않은 것이 확실하다 */
export const isNotRun = (e: unknown): boolean => e instanceof Error && (e.name === NEXT_UNRECOGNIZED_ACTION || e.message === NEXT_ACTION_NOT_FOUND);

/** 옛 화면이라 새로고침해야 한다. 화면 조각을 못 받은 것(ChunkLoadError)은 저장이 끝난 뒤 새 화면을 그리다 나기도 하므로 저장됐는지는 알 수 없다 */
export function isStaleVersion(e: unknown): boolean {
  return isNotRun(e) || (e instanceof Error && (e.name === "ChunkLoadError" || /^Loading (CSS )?chunk \S+ failed/.test(e.message)));
}
