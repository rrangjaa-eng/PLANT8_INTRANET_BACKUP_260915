import { approveLeaveAction, rejectLeaveAction } from "@/app/(app)/leave/actions";
import { kindLabel } from "@/lib/leaveRules";
import { periodText } from "@/lib/leaveText";
import { leaveVer, type LeaveRequest } from "@/lib/repo/leave";
import { ActionForm } from "./ActionForm";
import { LEAVE_APPROVE_TONE } from "./btnTone";
import { ConfirmButton } from "./Confirm";
import { ReasonPick } from "./ReasonPick";
import { RejectBox } from "./RejectBox";

/** 연차·휴가 신청의 승인·반려 단추 한 벌. 지금 결재할 수 있는 사람인지는 부르는 쪽(repo/leave.myLeaves)이 고르고, 저장할 때 서버가 다시 본다 */
export function LeaveApprove({ r, back, reasons }: { r: LeaveRequest; back: string; reasons: readonly string[] }) {
  const what = `${r.name} ${kindLabel(r.kind)} ${periodText(r.start_date, r.end_date)}`, ver = leaveVer(r);
  const fields = (
    <>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  return (
    <>
      <ActionForm action={approveLeaveAction} ver={ver}>
        {fields}
        <ConfirmButton message={`${what} 신청을 승인하시겠습니까?`} className={`btn mini ${LEAVE_APPROVE_TONE}`}>승인</ConfirmButton>
      </ActionForm>
      <RejectBox>
        <summary className="btn mini danger">반려</summary>
        <ActionForm action={rejectLeaveAction} ver={ver}>
          {fields}
          <p className="reject-what">{what}</p>
          <ReasonPick name="reason_pick" textName="reason" options={reasons} required label="반려 사유" textLabel="사유 직접 입력" maxLength={300} />
          <button className="btn small danger" type="submit">반려 보내기</button>
        </ActionForm>
      </RejectBox>
    </>
  );
}
