/**
 * 리저브 화면들이 같이 쓰는 작은 부품 (서버 부품).
 * 프로젝트 이름은 그 직원이 볼 수 있는 프로젝트만 보인다(roles.canSeeProject, 프로젝트 목록과 같은 규칙). 볼 수 없으면 「다른 팀 프로젝트」.
 */
import { EventName } from "@/components/EventName";
import Link from "next/link";
import { canSeeProject, type Member } from "@/lib/roles";
import type { ProjectRef } from "@/lib/repo/reserve";
import { RESERVE_CLOSED } from "@/lib/reserveRules";

export function ProjName({ p, me }: { p: ProjectRef; me: Member }) {
  if (p.pro_num === null) return <span className="muted">-</span>;
  if (p.gone) return <span className="error">삭제된 프로젝트(#{p.pro_num})</span>;
  if (!canSeeProject(me, p)) return <span className="muted">다른 팀 프로젝트</span>;
  return <Link href={`/projects/${p.pro_num}/lines`}><EventName name={p.project_name} /></Link>;
}

/** 메뉴가 닫혀 있을 때 모든 리저브 화면이 보이는 것 */
export function ReserveClosed({ admin }: { admin: boolean }) {
  return (
    <>
      <div className="head"><h1>리저브</h1></div>
      <div className="panel">
        <p>{RESERVE_CLOSED}</p>
        {admin && <p><Link className="btn" href="/settings#reserve">시스템 설정 → 리저브 메뉴</Link></p>}
      </div>
    </>
  );
}
