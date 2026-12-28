import Link from "next/link";
import { showStamp } from "@/lib/dates";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { idOf, sp } from "@/lib/form";
import { approvalLog } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { SyncDropNote } from "@/components/SyncDropNote";
import { projectDropFix } from "@/lib/syncDrop";
import { canEditProject } from "@/lib/rules";
import { isMgmt } from "@/lib/roles";
import { ProjectForm } from "../../ProjectForm";
import { CarryNote } from "@/components/CarryNote";
import { listCode } from "@/lib/projectCode";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "프로젝트 수정" };

const STEP: Record<string, string> = { manager: "담당 승인요청", leader: "팀장 승인", admin: "관리팀 승인", ceo: "대표 승인", ceoCancel: "대표 승인취소", reopen: "내용이 바뀌어 팀장 승인 풀림" };

export default async function EditProjectPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { id } = await props.params;
  const q = sp(await props.searchParams);
  const p = await projectFor(me, idOf(id));
  const log = await approvalLog("project", p.pro_num);
  return (
    <div className="m-page">
      <div className="head">
        <h1>프로젝트 수정{listCode(p.project_name).code ? <small className="muted"> 번호 {listCode(p.project_name).code}</small> : null}</h1>
        <div className="row-actions">
          <Link className="btn" href={`/projects/${p.pro_num}/quotation`}>견적서</Link>
          <Link className="btn" href={`/projects/${p.pro_num}/lines`}>실행가·페이먼트 등록</Link>
        </div>
      </div>
      <Flash q={q} />
      <SyncDropNote refs={[{ tbl: "fone_project", pk: p.pro_num, what: "이 프로젝트", ...projectDropFix({ can: canEditProject(me, p), here: true, invoice: isMgmt(me) }) }]} />
      <CarryNote p={p} />
      <ProjectForm me={me} p={p} />
      {log.length > 0 && (
        <div className="panel">
          <h2>승인 기록</h2>
          <ul className="log">
            {log.map((l, i) => <li key={i}>{showStamp(l.created_at)} · {l.actor_name} · {STEP[l.action] ?? l.action}{l.reason ? ` · ${l.reason}` : ""}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
