import { PO_REASON } from "@/lib/po";
import Link from "next/link";
import { showStamp } from "@/lib/dates";
import { requireUser } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { projectFor } from "@/lib/guards";
import { idOf, sp } from "@/lib/form";
import { approvalLog, approvalStepLabel } from "@/lib/repo/projects";
import { canEditProject, PROJECT_REJECT_LABEL, projectReturned, type ProjectRejectAction } from "@/lib/rules";
import { Flash } from "@/components/Flash";
import { SyncDropNote } from "@/components/SyncDropNote";
import { projectDropFix } from "@/lib/syncDrop";
import { isMgmt, type Member } from "@/lib/roles";
import { LastEdit } from "@/components/LastEdit";
import { ProjectForm } from "../../ProjectForm";
import { CarryNote } from "@/components/CarryNote";
import { listCode } from "@/lib/projectCode";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "프로젝트 수정" };

export default async function EditProjectPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { id } = await props.params;
  const q = sp(await props.searchParams);
  await getSettings(); // 양식이 쓰는 설정은 몇 초 묵은 값을 나눠 쓰므로 먼저 읽어 둔다
  return snapshot(() => editView(me, idOf(id), q)); // 읽는 것 전부를 한 시점으로(재-26)
}

async function editView(me: Member, id: number, q: Record<string, string>) {
  const p = await projectFor(me, id);
  const log = await approvalLog("project", p.pro_num);
  const last = log[log.length - 1];
  return (
    <div className="m-page">
      <div className="head">
        <h1>프로젝트 수정{listCode(p.project_name).code ? <small className="muted"> 번호 {listCode(p.project_name).code}</small> : null}</h1>
        {await LastEdit({ of: "project", num: p.pro_num })}
        <div className="row-actions">
          <Link className="btn" href={`/projects/${p.pro_num}/quotation`}>견적서</Link>
          <Link className="btn" href={`/projects/${p.pro_num}/lines`}>실행가·페이먼트 등록</Link>
        </div>
      </div>
      <Flash q={q} />
      {/* 스스로 DB 를 읽는 부품은 여기서 불러 같은 시점으로 읽는다(부품으로 두면 화면을 돌려준 뒤에 따로 읽는다, 삼-04) */}
      {await SyncDropNote({ refs: [{ tbl: "fone_project", pk: p.pro_num, what: "이 프로젝트", ...projectDropFix({ can: canEditProject(me, p), here: true, invoice: isMgmt(me) }) }] })}
      {last && projectReturned({ ...p, last_action: last.action }) && (
        <div className="flash error" role="alert">{PROJECT_REJECT_LABEL[last.action as ProjectRejectAction]} · {last.actor_name} · {showStamp(last.created_at)}{last.reason ? <><br />사유: {last.reason}</> : null}<br />수정한 뒤 프로젝트 목록의 담당자 칸에서 다시 승인요청해 주세요.</div>
      )}
      {await CarryNote({ p })}
      {await ProjectForm({ me, p })}
      {log.length > 0 && (
        <div className="panel">
          <h2>승인 기록</h2>
          <ul className="log">
            {log.map((l, i) => <li key={i}>{showStamp(l.created_at)} · {l.actor_name} · {approvalStepLabel(l.action)}{l.reason ? (l.action in PROJECT_REJECT_LABEL ? ` · 사유: ${l.reason}` : l.action === "manager" ? ` · ${PO_REASON}: ${l.reason}` : ` · ${l.reason}`) : ""}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
