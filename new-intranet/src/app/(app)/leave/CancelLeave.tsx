import { FieldName } from "@/components/FieldName";
import { ActionForm } from "@/components/ActionForm";
import { ConfirmButton } from "@/components/Confirm";
import { RejectBox } from "@/components/RejectBox";
import { kindLabel } from "@/lib/leaveRules";
import { periodText } from "@/lib/leaveText";
import { sameId, type Member } from "@/lib/roles";
import { cancelBlock, leaveVer, type LeaveRequest } from "@/lib/repo/leave";
import { cancelLeaveAction } from "./actions";

/** 이 사람에게 「취소」 단추를 그리는가. shut: 본인 연차를 직접 조정할 수 없음(repo/leave.ownShut). 사유가 필요한 취소가 관리팀으로서의 조정이다 */
export const canCancel = (me: Member, r: LeaveRequest, shut: boolean) => cancelBlock(me, r, "사유") === null && !(shut && sameId(me.neo_id, r.neo_id) && cancelBlock(me, r, "") !== null);
/**
 * 「취소」 단추(내 연차, 신청 상세, 전체 신청). 본인은 바로 취소하고, 관리팀이 조정하는 취소는 사유를 입력한다. 취소할 수 없으면 그리지 않는다.
 * size: 상세 화면은 small
 */
export function CancelLeave({ r, me, shut, back, size = "mini" }: { r: LeaveRequest; me: Member; shut: boolean; back: string; size?: "mini" | "small" }) {
  const what = `${kindLabel(r.kind)} ${periodText(r.start_date, r.end_date)}`, name = `${r.name} ${what} 취소`;
  const fields = (
    <>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  if (!canCancel(me, r, shut)) return null;
  if (cancelBlock(me, r, "") === null)
    return (
      <ActionForm action={cancelLeaveAction} ver={leaveVer(r)}>
        {fields}
        <ConfirmButton className={`btn ${size}`} ariaLabel={name} message={`${what} 신청을 취소하시겠습니까?`}>취소</ConfirmButton>
      </ActionForm>
    );
  return (
    <RejectBox>
      <summary className={`btn ${size}`} aria-label={name}>취소</summary>
      <ActionForm action={cancelLeaveAction} ver={leaveVer(r)} data-keep={`leave-cancel:${r.id}`}>
        {fields}
        <p className="reject-what">{r.name} {what}</p>
        <label><FieldName req>취소 사유</FieldName><input name="reason" required maxLength={300} /></label>
        <button className="btn small danger" type="submit">신청 취소</button>
      </ActionForm>
    </RejectBox>
  );
}
