import { projectApprove } from "@/app/(app)/projects/actions";
import Link from "next/link";
import { canCancelProjectRequest, type LastSign } from "@/lib/canDo";
import { josa } from "@/lib/josa";
import { cases, won } from "@/lib/money";
import { isProjectReject, PROJECT_REJECT_LABEL, rateText, type ProjectAction, type ProjectFlags } from "@/lib/rules";
import { PO_REASON, poList } from "@/lib/po";
import { PO_REASON_AT } from "@/lib/readReason";
import { projectReasonName, type RequestSums } from "@/lib/repo/projects";
import type { Member } from "@/lib/roles";
import { ActionForm } from "./ActionForm";
import { projectTone } from "./btnTone";
import { ConfirmButton } from "./Confirm";
import { FieldName } from "./FieldName";
import { ReasonPick } from "./ReasonPick";
import { RejectBox } from "./RejectBox";

export const PROJECT_ACTION_LABEL: Record<ProjectAction, string> = { manager: "승인요청", leader: "팀장 승인", admin: "관리팀 승인", ceo: "대표 승인", ...PROJECT_REJECT_LABEL };
/** 목록 칸 안의 짧은 이름: 누구 승인인지는 칸 머리가 말해 준다 */
const SHORT = (a: ProjectAction) => (a === "manager" ? "요청" : a === "ceoCancel" ? "취소" : isProjectReject(a) ? "반려" : "승인");

type Shown = { pro_num: number; project_name: string | null; round: number };
/** 승인요청 창에 보이는 숫자(repo/projects.requestSums). 실행가 미입력·페이먼트 미등록은 막지 않고 건수만 알린다 */
const sumsText = (s: RequestSums): string[] => [
  `견적금액 ${won(s.expect) || 0}원 · 실행금액 ${won(s.execute) || 0}원 · 수익률 ${rateText(s.expect, s.execute)}`,
  [s.noExec && `실행가 미입력 ${cases(s.noExec)}`, s.noPay && `페이먼트 미등록 ${cases(s.noPay)}`].filter(Boolean).join(" · "),
].filter(Boolean);

/**
 * 프로젝트 승인요청·승인·반려 단추 하나. 프로젝트 목록과 결재 대기가 이 부품으로만 그린다. 반려·승인 취소는 페이먼트 반려처럼 사유를 골라야 보낼 수 있다.
 * PO 번호가 없는 프로젝트의 승인요청은 그 사유를 적는 창을 연다(사용자 결정 2026-12-31). 적었는지는 저장하는 함수가 다시 본다(setProjectFlag).
 * sums: 승인요청 창에 보일 숫자. 견적 항목이 없으면 승인요청 대신 견적서로 보낸다(서버도 막는다). poReasons: PO 없음 사유 목록(없으면 직접 적는 칸만)
 * full: 단추에 「팀장 승인」처럼 온전한 이름을 쓴다(완료보고서). 목록 칸에서는 칸 머리가 말해 주므로 짧게 쓴다
 * seen: 승인 단추가 보낼 「본 내용」 지문(repo/projects.projectSeen). proxy: 등록자가 요청할 수 없어 대신 요청하는 것
 */
export function ProjectApprove({ p, a, seen, back, reasons, proxy, off, sums, poReasons, full }: {
  p: Shown & { po_number: string | null }; a: ProjectAction; seen: string; back: string; reasons: readonly string[]; proxy?: boolean; /** 지금 보낼 수 없음(팀장이 없는 팀의 승인요청) */ off?: boolean;
  sums?: RequestSums; poReasons?: readonly string[]; full?: boolean;
}) {
  const label = PROJECT_ACTION_LABEL[a], name = (p.project_name ?? "").trim();
  const what = `「${name}」${josa(name, "을를")} `;
  const text = full ? label : SHORT(a), look = `btn ${full ? "small" : "mini"} ${projectTone(a)}`;
  if (off) return <button className={look} type="button" title={label} disabled>{text}</button>;
  if (a === "manager" && sums?.lines === 0) return <Link className="btn mini" href={`/projects/${p.pro_num}/quotation`} title="견적 항목이 없습니다. 견적서를 먼저 입력해 주세요.">견적서</Link>;
  const info = a === "manager" && sums ? sumsText(sums) : [];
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
        <summary className={look} title={label}>{text}</summary>
        <ActionForm round={p.round} action={projectApprove}>
          {fields}
          <p className="reject-what">{name}</p>
          <ReasonPick name="reason_pick" textName="reason" options={reasons} required label={projectReasonName(a)} textLabel="사유 직접 입력" moreName="reason_more" maxLength={1000} />
          <button className="btn small danger" type="submit">{label} 보내기</button>
        </ActionForm>
      </RejectBox>
    );
  if (a === "manager" && !poList(p.po_number).length)
    return (
      <RejectBox>
        <summary className={look} title={label}>{text}</summary>
        <ActionForm round={p.round} action={projectApprove}>
          {fields}
          <input type="hidden" name="_seen" value={seen} />
          <p className="reject-what">{name}</p>
          {info.map((x) => <p key={x}>{x}</p>)}
          {poReasons
            ? <ReasonPick name={PO_REASON_AT.pick} textName={PO_REASON_AT.typed} moreName={PO_REASON_AT.more} options={poReasons} required label={PO_REASON} textLabel="사유 직접 입력" maxLength={1000} />
            : <label><FieldName req>{PO_REASON}</FieldName><input name="po_reason" required maxLength={1000} /></label>}
          <button className="btn small primary" type="submit">{proxy ? "대신 승인요청" : label}</button>
        </ActionForm>
      </RejectBox>
    );
  return (
    <ActionForm round={p.round} action={projectApprove}>
      {fields}
      <input type="hidden" name="_seen" value={seen} />
      <ConfirmButton message={[proxy ? `등록자가 승인요청할 수 없는 프로젝트입니다. ${what}대신 승인요청하시겠습니까?` : `${what}${label} 하시겠습니까?`, ...info].join("\n")} className={look} title={label}>{text}</ConfirmButton>
    </ActionForm>
  );
}

/**
 * 올린 승인요청을 스스로 거두는 「요청 취소」. 거둘 수 없는 사람·때(canDo.canCancelProjectRequest)에는 아무것도 그리지 않는다. 사유도 메일도 없다(페이먼트와 같다).
 * 여럿이 함께 눌렀을 때의 판단은 서버가 잠근 뒤 다시 한다(repo/projects.cancelProjectRequest)
 */
export function ProjectCancel({ me, p, leaderId, back }: { me: Member; p: Shown & ProjectFlags & LastSign & { writer_gone?: number }; leaderId: string | null; back: string }) {
  if (!canCancelProjectRequest(me, p, leaderId, Number(p.writer_gone) === 1)) return null;
  return (
    <ActionForm round={p.round} action={projectApprove}>
      <input type="hidden" name="pro_num" value={p.pro_num} />
      <input type="hidden" name="action" value="requestCancel" />
      <input type="hidden" name="back" value={back} />
      <ConfirmButton message={`「${(p.project_name ?? "").trim()}」의 승인요청을 취소하시겠습니까?\n승인요청 전 상태로 돌아가고, 수정한 뒤 다시 승인요청할 수 있습니다.`} className="btn mini" title="요청 취소">요청 취소</ConfirmButton>
    </ActionForm>
  );
}
