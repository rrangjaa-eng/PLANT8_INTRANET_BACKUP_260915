import { FieldName } from "./FieldName";
import { approveLeaveAction, rejectLeaveAction } from "@/app/(app)/leave/actions";
import { kindLabel } from "@/lib/leaveRules";
import { periodText } from "@/lib/leaveText";
import { leaveVer, type LeaveRequest } from "@/lib/repo/leave";
import { ActionForm } from "./ActionForm";
import { LEAVE_APPROVE_TONE } from "./btnTone";
import { ConfirmButton } from "./Confirm";
import { RejectBox } from "./RejectBox";

/** 연차·휴가 신청의 승인·반려 단추 한 벌. 반려 사유는 직접 입력한다: 시스템 설정의 반려 사유 목록은 페이먼트용이다. 지금 결재할 수 있는 사람인지는 부르는 쪽(repo/leave.myLeaves)이 고르고, 저장할 때 서버가 다시 본다. size: 상세 화면은 small */
export function LeaveApprove({ r, back, size = "mini" }: { r: LeaveRequest; back: string; size?: "mini" | "small" }) {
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
        <ConfirmButton message={`${what} 신청을 승인하시겠습니까?`} className={`btn ${size} ${LEAVE_APPROVE_TONE}`} ariaLabel={`승인 ${what}`}>승인</ConfirmButton>
      </ActionForm>
      <RejectBox>
        <summary className={`btn ${size} danger`} aria-label={`반려 ${what}`}>반려</summary>
        <ActionForm action={rejectLeaveAction} ver={ver} data-keep={`leave-reject:${r.id}`}>
          {fields}
          <p className="reject-what">{what}</p>
          <label><FieldName req>반려 사유</FieldName><input name="reason" required maxLength={300} /></label>
          <button className="btn small danger" type="submit">반려 보내기</button>
        </ActionForm>
      </RejectBox>
    </>
  );
}
