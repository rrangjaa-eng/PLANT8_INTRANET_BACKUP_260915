import { ActionForm } from "@/components/ActionForm";
import { ConfirmButton } from "@/components/Confirm";
import { RejectBox } from "@/components/RejectBox";
import { kindLabel } from "@/lib/leaveRules";
import { periodText } from "@/lib/leaveText";
import type { Member } from "@/lib/roles";
import { cancelBlock, leaveVer, type LeaveRequest } from "@/lib/repo/leave";
import { cancelLeaveAction } from "./actions";

/**
 * 「취소」 단추(내 연차, 신청 상세, 전체 신청). 본인은 바로 취소하고, 관리팀이 조정하는 취소는 사유를 입력한다. 취소할 수 없으면 그리지 않는다.
 * size: 상세 화면은 small
 */
export function CancelLeave({ r, me, back, size = "mini" }: { r: LeaveRequest; me: Member; back: string; size?: "mini" | "small" }) {
  const what = `${kindLabel(r.kind)} ${periodText(r.start_date, r.end_date)}`;
  const fields = (
    <>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  if (cancelBlock(me, r, "") === null)
    return (
      <ActionForm action={cancelLeaveAction} ver={leaveVer(r)}>
        {fields}
        <ConfirmButton className={`btn ${size}`} message={`${what} 신청을 취소하시겠습니까?`}>취소</ConfirmButton>
      </ActionForm>
    );
  if (cancelBlock(me, r, "사유") !== null) return null;
  return (
    <RejectBox>
      <summary className={`btn ${size}`}>취소</summary>
      <ActionForm action={cancelLeaveAction} ver={leaveVer(r)}>
        {fields}
        <p className="reject-what">{r.name} {what}</p>
        <label>취소 사유<input name="reason" required maxLength={300} /></label>
        <button className="btn small danger" type="submit">취소 보내기</button>
      </ActionForm>
    </RejectBox>
  );
}
