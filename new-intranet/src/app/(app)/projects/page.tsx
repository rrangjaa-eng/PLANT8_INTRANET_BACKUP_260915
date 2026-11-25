import Link from "next/link";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { qs, sp, won } from "@/lib/form";
import { isMgmt, TEAMS } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf } from "@/lib/settingsRules";
import { canDeleteProject, profitRate, projectActions, type ProjectAction } from "@/lib/rules";
import { leaderMap, leaderOf, writerOptions } from "@/lib/repo/members";
import { listProjects, projectTotals, projectYears, type ProjectFilter, type Totals } from "@/lib/repo/projects";
import { listClients } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { Pager } from "@/components/Pager";
import { ConfirmButton } from "@/components/Confirm";
import { Once } from "@/components/Once";
import { copyProjectAction, projectApprove, removeProject } from "./actions";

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
      <td colSpan={9} className="l">{label}</td>
      <td className="n">{won(t.invoice)}</td>
      <td className="n g">{won(t.quotation)}</td>
      <td className="n g">{won(t.expect)}</td>
      <td className="n g">{won(t.execute)}</td>
      <td className="n g">{profitRate(t.expect, t.execute).toFixed(2)}%</td>
      <td colSpan={7} />
    </tr>
  );
}

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const st = await getSettings();
  const PER = st.perProjects;
  const ALL_SUBTEAMS = allSubteamsOf(st);
  const thisYear = String(new Date(Date.now() + 9 * 3600e3).getUTCFullYear());
  const f: ProjectFilter = {
    // 주소에 년도가 없으면 올해, "전체"는 all
    gyear: q.gyear === undefined || q.gyear === "" ? thisYear : q.gyear,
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
  const page = Math.min(100000, Math.max(1, Math.floor(Number(q.page)) || 1));
  const [{ list, total }, all, admin, writers, clients, leaders, years] = await Promise.all([
    listProjects(f, me, (page - 1) * PER, PER),
    projectTotals(f, me, false),
    projectTotals(f, me, true),
    writerOptions(),
    listClients(),
    leaderMap(),
    projectYears(Number(thisYear)),
  ]);
  const params: Record<string, string> = Object.fromEntries(Object.entries({ ...f, gyear: f.gyear ?? "" }).map(([k, v]) => [k, v ?? ""]));
  // 줄을 지우거나 검색을 바꿔 쪽 수가 줄었으면 마지막 쪽으로 보낸다 (빈 쪽이 보이지 않게)
  const lastPage = Math.max(1, Math.ceil(total / PER));
  if (page > lastPage) redirect("/projects" + qs({ ...params, page: lastPage, msg: q.msg, error: q.error }));
  const back = "/projects" + qs({ ...params, page });
  const mgmt = isMgmt(me);
  const filtered = Object.entries(f).some(([k, v]) => v && !(k === "gyear" && v === "all"));
  const clientNames = [...new Set(clients.map((c) => c.partner_name ?? "").filter(Boolean))];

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
            <option value="all">전체</option>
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
          <input name="client" defaultValue={f.client ?? ""} list="client-names" size={14} placeholder="이름 일부" />
          <datalist id="client-names">{clientNames.map((n) => <option key={n} value={n} />)}</datalist>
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

      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>번호</th><th>클라이언트</th><th>담당자</th><th>PO번호</th><th>행사일</th><th>행사명</th><th>국</th><th>팀</th><th>등록자</th>
              <th>계산서</th><th className="gold">사전견적</th><th className="gold">견적금액</th><th className="gold">실행가</th><th className="gold">수익률</th>
              <th></th><th>담당자</th><th>팀장</th><th>관리팀</th><th>대표이사</th><th>견적</th><th>삭제</th>
            </tr>
          </thead>
          <tbody>
            <TotalRow label={mgmt ? "Total" : "Total (내 팀·공통 프로젝트)"} t={all} />
            <TotalRow label={mgmt ? "최종완료건(관리팀 승인)" : "최종완료건(관리팀 승인, 내 팀·공통)"} t={admin} />
            {list.map((p, i) => {
              const acts = projectActions(me, p, leaderOf(leaders, p.subteam));
              const btn = (a: ProjectAction) =>
                acts.includes(a) ? (
                  <form action={projectApprove}>
                    <input type="hidden" name="pro_num" value={p.pro_num} />
                    <input type="hidden" name="action" value={a} />
                    <input type="hidden" name="back" value={back} />
                    <ConfirmButton message={`${ACTION_LABEL[a]} 하시겠습니까?`} className={a === "ceoCancel" ? "btn small danger approve" : "btn small ok approve"}>
                      {ACTION_LABEL[a]}
                    </ConfirmButton>
                  </form>
                ) : null;
              return (
                <tr key={p.pro_num} className={p.confirm_ceo === "Y" ? "done" : ""}>
                  <td className="nowrap">{total - (page - 1) * PER - i}</td>
                  <td>{p.client_kor}</td>
                  <td>{p.client_name}</td>
                  <td>{p.po_number}</td>
                  <td className="nowrap">{p.project_date}</td>
                  <td className="wrap"><Link href={`/projects/${p.pro_num}/edit`}>{p.project_name || "(이름 없음)"}</Link></td>
                  <td>{p.team}</td>
                  <td>{p.subteam}</td>
                  <td>{p.writeid}</td>
                  <td className="n">{won(p.invoice_price ?? 0)}</td>
                  <td className="n">{won(p.project_quotation ?? 0)}</td>
                  <td className="n">{won(p.expect_total)}</td>
                  <td className="n">{won(p.execute_total)}</td>
                  <td className="n">{profitRate(Number(p.expect_total), Number(p.execute_total)).toFixed(2)}%</td>
                  <td><Link className="btn small" href={`/projects/${p.pro_num}/preview`} target="_blank">미리보기</Link></td>
                  <td className="c">{btn("manager") ?? <Flag v={p.confirm_manager} />}</td>
                  <td className="c">{btn("leader") ?? <Flag v={p.confirm_kuckjang} />}</td>
                  <td className="c">{btn("admin") ?? <Flag v={p.confirm_admin} />}</td>
                  <td className="c">{btn("ceo") ?? btn("ceoCancel") ?? <Flag v={p.confirm_ceo} />}</td>
                  <td className="row-actions">
                    <Link className="btn small primary" href={`/projects/${p.pro_num}/quotation`}>견적등록</Link>
                    <Link className="btn small primary" href={`/projects/${p.pro_num}/lines`}>페이먼트등록</Link>
                    <form action={copyProjectAction} data-nokeep>
                      <input type="hidden" name="pro_num" value={p.pro_num} />
                      <input type="hidden" name="back" value={back} />
                      <Once />
                      <ConfirmButton message={`「${p.project_name ?? ""}」를 복사하시겠습니까?\n내용과 견적 줄이 새 번호의 프로젝트로 하나 더 만들어집니다.`} className="btn small">복사</ConfirmButton>
                    </form>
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
            {!list.length && (
              <tr><td colSpan={21} className="c muted">
                {filtered ? "검색 조건에 맞는 프로젝트가 없습니다. 년도를 「전체」로 바꾸거나 「초기화」를 눌러 보세요." : "등록된 프로젝트가 없습니다. 「프로젝트 등록」으로 시작하세요."}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager base="/projects" page={page} total={total} per={PER} params={params} />
      {!mgmt && <p className="muted">{me.neo_team} · {me.neo_subteam} 프로젝트와 공통 프로젝트만 보입니다.</p>}
    </>
  );
}
