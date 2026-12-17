import { FlashUrl } from "./FlashUrl";

/**
 * 저장·삭제 뒤의 안내 한 줄. data-flash 가 붙은 안내는 다음 작업을 시작하면 치운다(InputGuard):
 * 완료 안내는 다음 입력을 시작할 때, 오류 안내는 그 자리 저장이 성공했을 때 (이전 안내가 새 안내와 함께 남아 있었다)
 * 안내가 보이면 주소창의 문구는 FlashUrl 이 뗀다.
 */
export function Flash({ q }: { q: Record<string, string> }) {
  return (
    <>
      {q.msg && <div className="flash msg" role="status" data-flash="msg">{q.msg}</div>}
      {q.error && <div className="flash error" role="alert" data-flash="error">{q.error}</div>}
      {(q.msg || q.error) && <FlashUrl />}
    </>
  );
}
