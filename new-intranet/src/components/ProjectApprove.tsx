import { projectApprove } from "@/app/(app)/projects/actions";
import { josa } from "@/lib/josa";
import { isProjectReject, PROJECT_REJECT_LABEL, type ProjectAction } from "@/lib/rules";
import { PO_REASON, poList } from "@/lib/po";
import { projectReasonName } from "@/lib/repo/projects";
import { ActionForm } from "./ActionForm";
import { projectTone } from "./btnTone";
import { ConfirmButton } from "./Confirm";
import { FieldName } from "./FieldName";
import { ReasonPick } from "./ReasonPick";
import { RejectBox } from "./RejectBox";

export const PROJECT_ACTION_LABEL: Record<ProjectAction, string> = { manager: "승인요청", leader: "팀장 승인", admin: "관리팀 승인", ceo: "대표 승인", ...PROJECT_REJECT_LABEL };
/** 목록 칸 안의 짧은 이름: 누구 승인인지는 칸 머리가 말해 준다 */
const SHORT = (a: ProjectAction) => (a === "manager" ? "요청" : a === "ceoCancel" ? "취소" : isProjectReject(a) ? "반려" : "승인");

/**
 * 프로젝트 승인요청·승인·반려 단추 하나. 프로젝트 목록과 결재 대기가 이 부품으로만 그린다. 반려·승인 취소는 페이먼트 반려처럼 사유를 골라야 보낼 수 있다.
 * PO 번호가 없는 프로젝트의 승인요청은 그 사유를 적는 창을 연다(사용자 결정 2026-12-31). 적었는지는 저장하는 함수가 다시 본다(setProjectFlag).
 * seen: 승인 단추가 보낼 「본 내용」 지문(repo/projects.projectSeen). proxy: 등록자가 요청할 수 없어 대신 요청하는 것
 */
export function ProjectApprove({ p, a, seen, back, reasons, proxy, off }: {
  p: { pro_num: number; project_name: string | null; po_number: string | null; round: number }; a: ProjectAction; seen: string; back: string; reasons: readonly string[]; proxy?: boolean; /** 지금 보낼 수 없음(팀장이 없는 팀의 승인요청) */ off?: boolean;
}) {
  const label = PROJECT_ACTION_LABEL[a], name = (p.project_name ?? "").trim();
  const what = `「${name}」${josa(name, "을를")} `;
  if (off) return <button className={`btn mini ${projectTone(a)}`} type="button" title={label} disabled>{SHORT(a)}</button>;
  const fields = (
    <>
      <input type="hidden" name="pro_num" value={p.pro_num} />
      <input type="hidden" name="action" value={a} />
      <input type="hidden" name="back" value={back} />
    </>
  );
  if (isProjectReject(a))
    return (
      <RejectBox>
        <summary className={`btn mini ${projectTone(a)}`} title={label}>{SHORT(a)}</summary>
        <ActionForm round={p.round} action={projectApprove}>
          {fields}
          <p className="reject-what">{name}</p>
          <ReasonPick name="reason_pick" textName="reason" options={reasons} required label={projectReasonName(a)} textLabel="사유 직접 입력" maxLength={1000} />
          <button className="btn small danger" type="submit">{label} 보내기</button>
        </ActionForm>
      </RejectBox>
    );
  if (a === "manager" && !poList(p.po_number).length)
    return (
      <RejectBox>
        <summary className={`btn mini ${projectTone(a)}`} title={label}>{SHORT(a)}</summary>
        <ActionForm round={p.round} action={projectApprove}>
          {fields}
          <input type="hidden" name="_seen" value={seen} />
          <p className="reject-what">{name}</p>
          <label><FieldName req>{PO_REASON}</FieldName><input name="po_reason" required maxLength={1000} /></label>
          <button className="btn small primary" type="submit">{proxy ? "대신 승인요청" : label}</button>
        </ActionForm>
      </RejectBox>
    );
  return (
    <ActionForm round={p.round} action={projectApprove}>
      {fields}
      <input type="hidden" name="_seen" value={seen} />
      <ConfirmButton message={proxy ? `등록자가 승인요청할 수 없는 프로젝트입니다. ${what}대신 승인요청하시겠습니까?` : `${what}${label} 하시겠습니까?`} className={`btn mini ${projectTone(a)}`} title={label}>{SHORT(a)}</ConfirmButton>
    </ActionForm>
  );
}
