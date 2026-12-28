import { projectApprove } from "@/app/(app)/projects/actions";
import { josa } from "@/lib/josa";
import { isProjectReject, PROJECT_REJECT_LABEL, type ProjectAction } from "@/lib/rules";
import { ROUND_FIELD } from "@/lib/round";
import { projectReasonName } from "@/lib/repo/projects";
import { ActionForm } from "./ActionForm";
import { projectTone } from "./btnTone";
import { ConfirmButton } from "./Confirm";
import { ReasonPick } from "./ReasonPick";
import { RejectBox } from "./RejectBox";

export const PROJECT_ACTION_LABEL: Record<ProjectAction, string> = { manager: "승인요청", leader: "팀장 승인", admin: "관리팀 승인", ceo: "대표 승인", ...PROJECT_REJECT_LABEL };
/** 목록 칸 안의 짧은 이름: 누구 승인인지는 칸 머리가 말해 준다 */
const SHORT = (a: ProjectAction) => (a === "manager" ? "요청" : a === "ceoCancel" ? "취소" : isProjectReject(a) ? "반려" : "승인");

/**
 * 프로젝트 승인요청·승인·반려 단추 하나. 프로젝트 목록과 결재 대기가 이 부품으로만 그린다. 반려·승인 취소는 페이먼트 반려처럼 사유를 골라야 보낼 수 있다.
 * seen: 승인 단추가 보낼 「본 내용」 지문(repo/projects.projectSeen). proxy: 등록자가 요청할 수 없어 대신 요청하는 것
 */
export function ProjectApprove({ p, a, seen, back, reasons, proxy }: {
  p: { pro_num: number; project_name: string | null; round: number }; a: ProjectAction; seen: string; back: string; reasons: readonly string[]; proxy?: boolean;
}) {
  const label = PROJECT_ACTION_LABEL[a], name = (p.project_name ?? "").trim();
  const what = `「${name}」${josa(name, "을를")} `;
  const fields = (
    <>
      <input type="hidden" name="pro_num" value={p.pro_num} />
      <input type="hidden" name="action" value={a} />
      <input type="hidden" name={ROUND_FIELD} value={p.round} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  if (isProjectReject(a))
    return (
      <RejectBox>
        <summary className={`btn mini ${projectTone(a)}`} title={label}>{SHORT(a)}</summary>
        <ActionForm action={projectApprove}>
          {fields}
          <p className="reject-what">{name}</p>
          <ReasonPick name="reason_pick" textName="reason" options={reasons} required label={projectReasonName(a)} textLabel="사유 직접 입력" maxLength={1000} />
          <button className="btn small danger" type="submit">{label} 보내기</button>
        </ActionForm>
      </RejectBox>
    );
  return (
    <ActionForm action={projectApprove}>
      {fields}
      <input type="hidden" name="_seen" value={seen} />
      <ConfirmButton message={proxy ? `등록자가 승인요청할 수 없는 프로젝트입니다. ${what}대신 승인요청하시겠습니까?` : `${what}${label} 하시겠습니까?`} className={`btn mini ${projectTone(a)}`} title={label}>{SHORT(a)}</ConfirmButton>
    </ActionForm>
  );
}
