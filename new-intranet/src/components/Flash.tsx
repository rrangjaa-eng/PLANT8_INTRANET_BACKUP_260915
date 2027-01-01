import type { ReactNode } from "react";
import { REOPEN_NOTE } from "@/lib/rules";
import { DoneNote } from "./DoneNote";
import { FlashUrl } from "./FlashUrl";
import { StayNote } from "./StayNote";

/**
 * 저장·삭제 뒤의 안내 한 줄. data-flash 가 붙은 안내는 다음 작업을 시작하면 치운다(InputGuard):
 * 완료 안내는 다음 입력을 시작할 때나 잠시 뒤 스스로(놓치면 안 되는 말은 남는다, DoneNote), 오류 안내는 그 자리 저장이 성공했을 때 (이전 안내가 새 안내와 함께 남아 있었다)
 * 팀장 승인을 풀었다는 말은 다음 일을 시작해도, 시간이 지나도 치우지 않는다: 떼어서 닫을 때까지 남긴다(StayNote).
 * stick: 긴 목록의 아래쪽에서 처리해도 안내와 「되돌리기」가 보이게 화면 위에 붙인다.
 * 안내가 보이면 주소창의 문구는 FlashUrl 이 뗀다.
 */
export function Flash({ q, act, stick }: { q: Record<string, string>; stick?: boolean; /** 방금 한 일을 되돌리는 등, 완료 안내 줄에 함께 낼 단추 */ act?: ReactNode }) {
  const reopened = !!q.msg?.includes(REOPEN_NOTE);
  const msg = reopened ? q.msg.replace(REOPEN_NOTE, "") : q.msg;
  return (
    <>
      <StayNote text={reopened ? REOPEN_NOTE.trim() : ""} />
      <DoneNote text={msg ?? ""} failed={!!q.error} act={act} stick={stick} />
      {q.error && <div className={`flash error${stick ? " flash-stick" : ""}`} role="alert" data-flash="error">{q.error}</div>}
      {(q.msg || q.error) && <FlashUrl />}
    </>
  );
}
