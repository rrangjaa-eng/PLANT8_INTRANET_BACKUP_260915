import Link from "next/link";
import { requireUser } from "@/lib/session";
import { qs, sp, won } from "@/lib/form";
import { isMgmt, SUBTEAMS, TEAMS, ALL_SUBTEAMS } from "@/lib/roles";
import { canDeleteProject, profitRate, projectActions, type ProjectAction } from "@/lib/rules";
import { leaderIdForSubteam, writerOptions } from "@/lib/repo/members";
import { listProjects, projectTotals, type ProjectFilter, type Totals } from "@/lib/repo/projects";
import { listClients } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { ConfirmButton } from "@/components/Confirm";
import { projectApprove, removeProject } from "./actions";

const PER = 20;
const ACTION_LABEL: Record<ProjectAction, string> = {
  manager: "승인요청",
  leader: "팀장 승인",
  admin: "관리팀 승인",
  ceo: "대표 승인",
  ceoCancel: "승인취소",
};

function Flag({ v }: { v: string | null }) {
  return v === "Y" ? <span className="chip ok">승인</span> : <span className="chip">미승인</span>;
}

function TotalRow({ label, t }: { label: string; t: Totals }) {
  return (
    <tr className="total">
      <td colSpan={8}>{label}</td>
      <td className="n">{won(t.invoice)}</td>
      <td className="n">{won(t.quotation)}</td>
      <td className="n">{won(t.expect)}</td>
      <td className="n">{won(t.execute)}</td>
      <td className="n">{profitRate(t.expect, t.execute).toFixed(2)}%</td>
      <td colSpan={6} />
    </tr>
  );
}

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const thisYear = String(new Date(Date.now() + 9 * 3600e3).getUTCFullYear());
  const f: ProjectFilter = {
    gyear: q.gyear ?? thisYear,
    team: q.team,
    subteam: q.subteam,
    client: q.client,
    writer: q.writer,
    search: q.search,
    po_number: q.po_number,
    invoice: q.invoice,
    confirm: q.confirm,
    start_date: q.start_date,
    end_date: q.end_date,
  };
  const page = Math.max(1, Number(q.page) || 1);
  const [{ list, total }, all, admin, writers, clients, leader] = await Promise.all([
    listProjects(f, me, (page - 1) * PER, PER),
    projectTotals(f, me, false),
    projectTotals(f, me, true),
    writerOptions(),
    listClients(),
    leaderIdForSubteam(me.neo_subteam),
  ]);
  const params: Record<string, string> = Object.fromEntries(Object.entries({ ...f, gyear: f.gyear ?? "" }).map(([k, v]) => [k, v ?? ""]));
  const back = "/projects" + qs({ ...params, page });
  const years = Array.from({ length: 6 }, (_, i) => String(Number(thisYear) - 4 + i));
  const mgmt = isMgmt(me);

  return (
    <>
      <div className="head">
        <h1>프로젝트</h1>
        <Link className="btn primary" href="/projects/new">프로젝트 등록</Link>
      </div>
      <Flash q={q} />
      <form className="panel filters" method="get">
        <label>년도
          <select name="gyear" defaultValue={f.gyear}>
            <option value="">전체</option>
            {years.map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
        {mgmt && (
          <>
            <label>국<select name="team" defaultValue={f.team ?? ""}><option value="">전체</option>{TEAMS.map((t) => <option key={t}>{t}</option>)}</select></label>
            <label>팀<select name="subteam" defaultValue={f.subteam ?? ""}><option value="">전체</option>{ALL_SUBTEAMS.map((t) => <option key={t}>{t}</option>)}</select></label>
          </>
        )}
        <label>클라이언트
          <select name="client" defaultValue={f.client ?? ""}>
            <option value="">전체</option>
            {clients.map((c) => <option key={c.num} value={c.partner_id ?? ""}>{c.partner_name}</option>)}
          </select>
        </label>
        <label>등록자
          <select name="writer" defaultValue={f.writer ?? ""}>
            <option value="">전체</option>
            {writers.map((w) => <option key={w.neo_id} value={w.neo_id}>{w.neo_name}</option>)}
          </select>
        </label>
        <label>프로젝트명<input name="search" defaultValue={f.search ?? ""} size={16} /></label>
        <label>PO번호<input name="po_number" defaultValue={f.po_number ?? ""} size={10} /></label>
        <label>계산서<select name="invoice" defaultValue={f.invoice ?? ""}><option value="">전체</option><option>발행</option><option>미발행</option></select></label>
        <label>승인 구분
          <select name="confirm" defaultValue={f.confirm ?? ""}>
            <option value="">전체</option>
            <option value="K">팀장 미승인</option>
            <option value="A">관리팀 미승인</option>
            <option value="Y">대표 미승인</option>
          </select>
        </label>
        <label>행사일 from<input type="date" name="start_date" defaultValue={f.start_date ?? ""} /></label>
        <label>to<input type="date" name="end_date" defaultValue={f.end_date ?? ""} /></label>
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/projects">초기화</Link>
      </form>

      <div className="stats">
        <div className="stat"><span>프로젝트</span><b>{total.toLocaleString()}건</b></div>
        <div className="stat"><span>계산서 합계</span><b>{won(all.invoice)}</b></div>
        <div className="stat"><span>견적 − 실행</span><b>{won(all.expect - all.execute)}</b></div>
        <div className="stat"><span>수익률</span><b>{profitRate(all.expect, all.execute).toFixed(2)}%</b></div>
      </div>

      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>번호</th><th>클라이언트</th><th>담당자</th><th>PO번호</th><th>행사일</th><th>행사명</th><th>국·팀</th><th>등록자</th>
              <th className="n">계산서</th><th className="n">사전견적</th><th className="n">견적금액</th><th className="n">실행가</th><th className="n">수익률</th>
              <th className="c">담당</th><th className="c">팀장</th><th className="c">관리팀</th><th className="c">대표</th><th>견적</th><th>삭제</th>
            </tr>
          </thead>
          <tbody>
            {list.map((p, i) => {
              const acts = projectActions(me, p, leader);
              const btn = (a: ProjectAction) =>
                acts.includes(a) ? (
                  <form action={projectApprove}>
                    <input type="hidden" name="pro_num" value={p.pro_num} />
                    <input type="hidden" name="action" value={a} />
                    <input type="hidden" name="back" value={back} />
                    <ConfirmButton message={`${ACTION_LABEL[a]} 하시겠습니까?`} className={a === "ceoCancel" ? "btn small danger" : "btn small ok"}>
                      {ACTION_LABEL[a]}
                    </ConfirmButton>
                  </form>
                ) : null;
              return (
                <tr key={p.pro_num} className={p.confirm_ceo === "Y" ? "done" : ""}>
                  <td>{total - (page - 1) * PER - i}</td>
                  <td>{p.client_kor}</td>
                  <td>{p.client_name}</td>
                  <td>{p.po_number}</td>
                  <td>{p.project_date}</td>
                  <td className="wrap"><Link href={`/projects/${p.pro_num}/edit`}>{p.project_name || "(이름 없음)"}</Link></td>
                  <td>{p.team} · {p.subteam}</td>
                  <td>{p.writeid}</td>
                  <td className="n">{won(p.invoice_price ?? 0)}</td>
                  <td className="n">{won(p.project_quotation ?? 0)}</td>
                  <td className="n">{won(p.expect_total)}</td>
                  <td className="n">{won(p.execute_total)}</td>
                  <td className="n">{profitRate(Number(p.expect_total), Number(p.execute_total)).toFixed(2)}%</td>
                  <td className="c">{btn("manager") ?? <Flag v={p.confirm_manager} />}</td>
                  <td className="c">{btn("leader") ?? <Flag v={p.confirm_kuckjang} />}</td>
                  <td className="c">{btn("admin") ?? <Flag v={p.confirm_admin} />}</td>
                  <td className="c">{btn("ceo") ?? btn("ceoCancel") ?? <Flag v={p.confirm_ceo} />}</td>
                  <td className="row-actions">
                    <Link className="btn small" href={`/projects/${p.pro_num}/quotation`}>견적서</Link>
                    <Link className="btn small" href={`/projects/${p.pro_num}/lines`}>페이먼트</Link>
                    <Link className="btn small" href={`/projects/${p.pro_num}/preview`} target="_blank">미리보기</Link>
                  </td>
                  <td>
                    {canDeleteProject(me, p) && (
                      <form action={removeProject}>
                        <input type="hidden" name="pro_num" value={p.pro_num} />
                        <input type="hidden" name="back" value={back} />
                        <ConfirmButton message="프로젝트를 삭제하시겠습니까?" className="btn small danger">삭제</ConfirmButton>
                      </form>
                    )}
                  </td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={19} className="c muted">조건에 맞는 프로젝트가 없습니다.</td></tr>}
          </tbody>
          <tfoot>
            <TotalRow label="검색 조건 전체 합계" t={all} />
            <TotalRow label="관리팀 승인 완료 합계" t={admin} />
          </tfoot>
        </table>
      </div>
      <Pager base="/projects" page={page} total={total} per={PER} params={params} />
      {!mgmt && <p className="muted">{me.neo_team} · {me.neo_subteam} 프로젝트와 공통 프로젝트만 보입니다.</p>}
      <p className="muted" style={{ fontSize: 12 }}>팀 목록: {SUBTEAMS.join(", ")}</p>
    </>
  );
}
