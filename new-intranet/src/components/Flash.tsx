import type { ReactNode } from "react";
import { nextOf } from "@/lib/afterSave";
import { REOPEN_NOTE, REQUEST_OFF_NOTE } from "@/lib/rules";
import { DoneNote } from "./DoneNote";
import { FlashUrl } from "./FlashUrl";
import { StayNote } from "./StayNote";

/**
 * 저장·삭제 뒤의 안내 한 줄. data-flash 가 붙은 안내는 다음 작업을 시작하면 치운다(InputGuard):
 * 완료 안내는 다음 입력을 시작할 때나 잠시 뒤 스스로(놓치면 안 되는 말은 남는다, DoneNote), 오류 안내는 그 자리 저장이 성공했을 때 (이전 안내가 새 안내와 함께 남아 있었다)
 * 시킨 일에 딸려 결재가 풀렸다는 말(STAY)은 다음 일을 시작해도, 시간이 지나도 치우지 않는다: 떼어서 닫을 때까지 남긴다(StayNote).
 * 저장하면 보던 자리를 지키므로(FormKeeper) 아래쪽에서 눌러도 보이게 화면 위에 붙인다. 묶음이나 창 안에 그린 것은 그 안에서만 붙는다.
 * 이어서 할 일(주소의 next, lib/afterSave)이 있으면 안내 줄에 그 단추를 낸다. 틀린 칸(bad)은 여기 적어 두면 FormKeeper 가 되채운 뒤 그 칸에 표시한다.
 * 안내가 보이면 주소창의 문구는 FlashUrl 이 뗀다.
 */
export function Flash({ q, act, stick = true }: { q: Record<string, string>; stick?: boolean; /** 방금 한 일을 되돌리는 등, 완료 안내 줄에 함께 낼 단추 */ act?: ReactNode }) {
  const stay = STAY.find((x) => q.msg?.includes(x)) ?? "";
  const next = q.msg ? nextOf(q.next) : null;
  return (
    <>
      <StayNote text={stay.trim()} />
      <DoneNote text={q.msg?.replace(stay, "") ?? ""} failed={!!q.error} act={act ?? (next && <a className="btn small" href={next.href}>{next.label}</a>)} stick={stick} />
      {q.error && <div className={`flash error${stick ? " flash-stick" : ""}`} role="alert" data-flash="error" data-bad={q.bad}>{q.error}</div>}
      {(q.msg || q.error) && <FlashUrl />}
    </>
  );
}
const STAY = [REOPEN_NOTE, REQUEST_OFF_NOTE];
