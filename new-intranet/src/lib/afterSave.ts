import { logError } from "./log";

/**
 * 저장(커밋)이 끝난 뒤에 덧붙이는 일(변경 기록에 넣을 내용 읽기·안내 문구 만들기). 실패해도 저장은 이미 끝났으므로
 * 「저장하지 못했습니다」로 답하지 않는다: 그 말을 믿고 다시 저장하면 같은 자료가 두 번 등록된다. 서버 기록에 남기고 대신할 값을 돌려준다.
 */
export async function afterSave<T>(what: string, fn: () => Promise<T>, instead: T): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    logError("action", `저장은 끝났지만 ${what} 실패`, e);
    return instead;
  }
}
