import { PartnerNames } from "@/components/PartnerNames";
import { namesList } from "@/lib/namesFrom";
import { ListCols } from "@/components/ListCols";
import { cases } from "@/lib/money";
import { Why } from "@/components/Why";
import { DateInput } from "@/components/DateInput";
import { PoNone } from "@/components/PoNone";
import { ProjectApprove } from "@/components/ProjectApprove";
import Link from "next/link";
import type { ReactNode } from "react";
import { listCode, shownName } from "@/lib/projectCode";
import { PopLink } from "@/components/Pop";
import { kstYear, projectDateLines } from "@/lib/dates";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { qs, sp } from "@/lib/form";
import { billedTotalOf } from "@/lib/invoices";
import { deptLabel, isAdminTeam, isCeo, isCommon, isMgmt, nameKey, roleOf, sameId, sameName, teamName, teamOfSubteam } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { noLeaderText, projectDeleteBlock, projectActions, projectGo, projectStepNow, PROJECT_REJECT_LABEL, PROJECT_STEP_LABEL, projectReturned, stuckNoLeader, type ProjectAction, type ProjectRejectAction, type ProjectStep } from "@/lib/rules";
import { leaderMap, leaderOf, personNames } from "@/lib/repo/members";
import { childrenOf, listProjects, PROJECT_SORT, projectDeleteMessage, projectDeleteSeen, projectSeen, projectFilterOptions, projectTotals, projectYears, withCompanyMatch, type ProjectFilter, type Totals } from "@/lib/repo/projects";
import { clientChoices } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { RenumberNote } from "@/components/RenumberNote";
import { Pager } from "@/components/Pager";
import { ProjectFigureCells } from "@/components/ProjectFigures";
import { removeProject } from "./actions";
import { DelButton } from "@/components/DelButton";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";
import { ListTabs } from "@/components/ListTabs";
import { FilterFold } from "@/components/FilterFold";
import { CopyProject } from "@/components/CopyProject";
import { AnyNote } from "@/components/AnyNote";
import { ActionForm } from "@/components/ActionForm";
import { snapshot } from "@/lib/db";
import { yes } from "@/lib/flags";
import { poLabel } from "@/lib/po";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "프로젝트" };

function Flag({ v }: { v: string | null }) {
  return yes(v) ? <span className="chip yes">승인</span> : <span className="chip no">미승인</span>;
}

function TotalRow({ label, t }: { label: string; t: Totals }) {
  return (
    <tr className="total">
      <td colSpan={6} className="l m-title">{label}</td>
      <ProjectFigureCells f={t} gold />
      <td colSpan={4} className="step-all" />
      <td className="step-now" />
      {/* 바로가기·삭제 칸 자리: 인쇄 때는 버튼 칸이 빠지므로 같이 뺀다(print-drop) */}
      <td colSpan={2} className="print-drop" />
    </tr>
  );
}

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireUser();
  const q = sp(await searchParams);
  const st = await getSettings();
  const PER = st.perProjects;
  const thisYear = String(kstYear());
  // 「결재 대기」 탭: 결재 대기 화면의 프로젝트와 같은 건을 목록 표로 본다. 승인하는 사람(팀장·관리팀·대표)에게만 있다
  const approver = isAdminTeam(me) || isCeo(me) || roleOf(me).level === "leader";
  const turn = approver && q.view === "turn";
  const f: ProjectFilter = {
    // 주소에 연도가 없으면 올해, "전체"는 all.
    // 행사일 기간을 넣었으면 연도 칸과 상관없이 모든 해에서 찾는다. 연도 칸도 「전체」로 보여 준다
    gyear: q.start_date || q.end_date ? "all" : q.gyear === undefined ? (turn || q.client_id ? "all" : thisYear) : q.gyear === "" ? "all" : q.gyear,
    subteam: q.subteam,
    client: q.client,
    client_id: q.client_id,
    writer: q.writer,
    search: q.search,
    po_number: q.po_number,
    invoice: q.invoice,
    confirm: q.confirm,
    start_date: q.start_date,
    end_date: q.end_date,
    awaitsMe: turn || undefined,
    any: q.any,
  };
  const sort = parseSort(q, PROJECT_SORT);
  const page = Math.min(100000, Math.max(1, Math.floor(Number(q.page)) || 1));
  const found = await withCompanyMatch(f);
  const [[{ list, total }, all, admin], clients, leaders, years, opt] = await Promise.all([
    // 목록·건수·합계는 같은 시점에서 읽는다
    snapshot(async (c) => [await listProjects(found, me, (page - 1) * PER, PER, sort, undefined, c), await projectTotals(found, me, false, c), await projectTotals(found, me, true, c)] as const),
    clientChoices(),
    leaderMap(),
    projectYears(Number(thisYear), f.gyear),
    projectFilterOptions(me),
  ]);
  // 승인 단추가 보낼 「본 내용」 지문 (프로젝트 + 견적 줄). 승인할 때 지금 내용과 같아야 받는다
  const seen = await projectSeen(list);
  const canDel = list.filter((p) => !projectDeleteBlock(me, p, childrenOf(p)));
  // 삭제 확인창의 글과 단추가 보낼 지문: 함께 지워지는 것을 한 번 읽어 둘 다 만든다
  const toDelete = await projectDeleteSeen(canDel);
  // 검색 칸의 국·팀·등록자는 내가 볼 수 있는 프로젝트에 있는 값만 (주소로 들어온 값은 고른 채로 보이게 더한다. 등록자는 아이디 그대로: 이름을 찾아 주면 볼 수 없는 직원의 이름을 알려 주게 된다)
  const withPicked = (xs: string[], v?: string) => (v && !xs.includes(v) ? [...xs, v] : xs);
  const people = await personNames(list.map((p) => p.writeid));
  const writerOpts = f.writer && !opt.writers.some((w) => sameId(w.neo_id, f.writer)) ? [...opt.writers, { neo_id: f.writer, neo_name: f.writer }] : opt.writers;
  const params: Record<string, string> = Object.fromEntries(Object.entries({ ...f, awaitsMe: "", view: turn ? "turn" : "", gyear: f.gyear ?? "", ...sortParams(sort) }).map(([k, v]) => [k, String(v ?? "")]));
  const sc: SortCtx = { base: "/projects", params, sort };
  // 줄을 지우거나 검색을 바꿔 쪽 수가 줄었으면 마지막 쪽으로 보낸다 (빈 쪽이 보이지 않게)
  const lastPage = Math.max(1, Math.ceil(total / PER));
  if (page > lastPage) redirect("/projects" + qs({ ...params, page: lastPage, msg: q.msg, error: q.error }));
  const back = "/projects" + qs({ ...params, page });
  const mgmt = isMgmt(me);
  const filtered = Object.entries(f).some(([k, v]) => v && !(k === "gyear" && v === "all"));
  const clientNames = [...new Set(clients.map((c) => c.partner_name ?? "").filter(Boolean))];

  const none = turn && f.gyear === "all" && Object.entries(f).every(([k, v]) => !v || k === "gyear" || k === "awaitsMe") ? "현재 내 결재 차례인 프로젝트가 없습니다." : filtered ? f.gyear === "all" ? "검색 조건에 맞는 프로젝트가 없습니다. 조건을 바꾸거나 「초기화」를 눌러 보세요." : "검색 조건에 맞는 프로젝트가 없습니다. 연도를 「전체」로 바꾸거나 「초기화」를 눌러 보세요." : "등록된 프로젝트가 없습니다. 「프로젝트 등록」으로 시작하세요.";

  return (
    <div className="m-page">
      <div className="head">
        <h1>프로젝트</h1>
        <Link className="btn primary" href="/projects/new">프로젝트 등록</Link>
      </div>
      <Flash q={q} />
      <RenumberNote me={me} />
      <ListTabs base="/projects" view={turn ? "turn" : sameId(f.writer, me.neo_id) ? "mine" : "all"} year={{ gyear: f.gyear !== thisYear ? f.gyear : undefined }} mine={{ writer: me.neo_id }} turn={approver} />
      <FilterFold on={Object.entries(f).some(([k, v]) => (k === "gyear" ? v !== (turn ? "all" : thisYear) : k !== "awaitsMe" && k !== "client_id" && !!v))}>
      <form className="panel filters one" method="get">
        <label>연도
          <select name="gyear" defaultValue={f.gyear}>
            <option value="all">전체</option>
            {years.map((y) => <option key={y}>{y}</option>)}
          </select>
        </label>
        {mgmt && (
          <>
            <label>팀<select name="subteam" defaultValue={f.subteam ?? ""}><option value="">전체</option>{withPicked(opt.subteams, f.subteam).map((t) => <option key={t}>{t}</option>)}</select></label>
          </>
        )}
        <label>클라이언트
          <input name="client" defaultValue={f.client ?? ""} data-list="client-names" size={14} placeholder="이름 일부" />
          <datalist id="client-names">{clientNames.map((n) => <option key={n} value={n} />)}</datalist>
        </label>
        <label>등록자
          <select name="writer" defaultValue={f.writer ?? ""}>
            <option value="">전체</option>
            {writerOpts.map((w) => <option key={w.neo_id} value={w.neo_id}>{w.neo_name}</option>)}
          </select>
        </label>
        <label>행사명·장소·업체명<input name="search" defaultValue={f.search ?? ""} data-list={namesList("projects")} size={16} maxLength={100} /></label>
        <PartnerNames from="projects" />
        <label>PO번호<input name="po_number" defaultValue={f.po_number ?? ""} size={10} maxLength={100} /></label>
        <label>계산서<select name="invoice" defaultValue={f.invoice ?? ""}><option value="">전체</option><option>발행</option><option>미발행</option></select></label>
        <label>승인 구분
          <select name="confirm" defaultValue={f.confirm ?? ""}>
            <option value="">전체</option>
            <option value="E">행사 종료, 요청 전</option>
            <option value="K">팀장 미승인</option>
            <option value="A">관리팀 미승인</option>
            <option value="Y">대표 미승인</option>
            <option value="R">반려</option>
          </select>
        </label>
        <label>행사일 시작<DateInput name="start_date" defaultValue={f.start_date ?? ""} /></label>
        <label>행사일 끝<DateInput name="end_date" defaultValue={f.end_date ?? ""} /></label>
        {f.client_id && <input type="hidden" name="client_id" value={f.client_id} />}
        {turn && <input type="hidden" name="view" value="turn" />}
        {f.any && <input type="hidden" name="any" value={f.any} />}
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/projects">초기화</Link>
        <span className="f-count"><b>{cases(total)}</b></span>
      </form>
      </FilterFold>
      <AnyNote base="/projects" params={params} />
      {/* 건수는 PC에서 검색 조건 줄 끝에, 휴대폰에서는 예전처럼 아래 줄에 보인다 */}
      <p className={f.client_id ? "muted" : "muted f-count-m"}><span className="f-count-m">{cases(total)}{f.client_id ? " · " : null}</span>{f.client_id ? <>클라이언트 「{clients.filter((c) => sameName(c.partner_id, f.client_id)).map((c) => c.partner_name).join(", ") || f.client_id}」만 표시 중 <Link href="/projects">전체 보기</Link></> : null}</p>

      <div className="tbl-wrap m-cards m-projects">
        <table className="cols-projects">
          <ListCols of="projects" />
          <thead>
            <tr>
              <SortTh k="code" ctx={sc} rowSpan={2} title="프로젝트 번호">번호</SortTh><SortTh k="client" ctx={sc} rowSpan={2}>클라이언트<br /><span className="sub">담당자</span></SortTh><SortTh k="date" ctx={sc} rowSpan={2}>행사일</SortTh><SortTh k="name" ctx={sc} rowSpan={2} className="l">행사명</SortTh><SortTh k="team" ctx={sc} rowSpan={2}>국 · 팀</SortTh><SortTh k="writer" ctx={sc} rowSpan={2}>등록자</SortTh>
              <SortTh k="invoice" ctx={sc} rowSpan={2} className="n">계산서</SortTh><SortTh k="quotation" ctx={sc} rowSpan={2} className="gold n">사전견적</SortTh><SortTh k="expect" ctx={sc} rowSpan={2} className="gold n">견적금액</SortTh><SortTh k="execute" ctx={sc} rowSpan={2} className="gold n">실행금액</SortTh><SortTh k="rate" ctx={sc} rowSpan={2} className="gold n">수익률</SortTh>
              <th colSpan={4} className="grp step-all">승인</th><th rowSpan={2} className="step-now">결재 차례</th><th rowSpan={2} className="print-drop">바로가기</th><th rowSpan={2} className="print-drop">삭제</th>
            </tr>
            <tr>
              <SortTh k="manager" ctx={sc} className="step-all">담당자</SortTh><SortTh k="leader" ctx={sc} className="step-all">팀장</SortTh><SortTh k="admin" ctx={sc} className="step-all">관리팀</SortTh><SortTh k="ceo" ctx={sc} className="step-all">대표</SortTh>
            </tr>
          </thead>
          <tbody>
            <TotalRow label={mgmt ? "합계" : "합계 (내 팀·공통 프로젝트)"} t={all} />
            <TotalRow label={mgmt ? "최종완료건(관리팀 승인)" : "최종완료건(관리팀 승인, 내 팀·공통)"} t={admin} />
            {list.map((p) => {
              const del = toDelete.get(p.pro_num);
              /* 맨 앞 칸은 순번 대신 프로젝트 번호. 번호는 번호 칸과 행사명 앞 [번호] 두 곳에 보인다 (옛 3자리 번호도 인식) */
              const { code } = listCode(p.project_name);
              const gone = Number(p.writer_gone) === 1;
              const acts = projectActions(me, p, leaderOf(leaders, p.subteam), gone);
              const noLeader = !leaderOf(leaders, p.subteam);
              const noLeaderChip = (when: "stuck" | "request") => <Why className="chip danger" text={noLeaderText(p.subteam, when)}>팀장 없음</Why>;
              const proxy = gone && !sameId(p.writeid, me.neo_id);
              const btn = (...as: ProjectAction[]) => {
                const show = as.filter((a) => acts.includes(a));
                /* 인쇄에는 단추가 빠지므로 지금 상태를 글자로 */
                return show.length ? <><div className="row-actions tight">{show.map((a) => <ProjectApprove key={a} p={p} a={a} seen={seen.get(p.pro_num) ?? ""} back={back} reasons={st.rejectReasons} proxy={a === "manager" && proxy} off={a === "manager" && noLeader} />)}</div><span className="printonly">{show.includes("manager") ? "요청 전" : show.includes("ceoCancel") ? "승인" : "대기"}</span></> : null;
              };
              /* 반려되어 돌아왔으면 담당자 칸에 누가 왜 돌려보냈는지 */
              const returned = projectReturned(p) ? <Why className="chip danger" text={`${p.last_actor ?? ""} · ${p.last_reason ?? ""}`}>{PROJECT_REJECT_LABEL[p.last_action as ProjectRejectAction]}</Why> : null;
              const request = btn("manager");
              /* 승인 칸마다 승인·미승인 대신 보일 것(내 단추, 또는 막힌 까닭). 없으면 null → 승인 표시. 4칸과 「결재 차례」 한 칸이 같이 쓴다 */
              const step: Record<ProjectStep, ReactNode | null> = {
                manager: request ? <>{returned}{noLeader && noLeaderChip("request")}{request}</> : returned,
                leader: btn("leader", "leaderReject") ?? (stuckNoLeader(p, leaderOf(leaders, p.subteam)) ? noLeaderChip("stuck") : null),
                admin: btn("admin", "adminReject"),
                ceo: btn("ceo", "ceoReject", "ceoCancel"),
              };
              const now = projectStepNow(p);
              const go = projectGo(me, p, Number(p.payable) === 1);
              return (
                <tr key={p.pro_num} className={yes(p.confirm_ceo) ? "done" : ""}>
                  <td className="nowrap code m-no" data-l="번호">{code || "-"}</td>
                  <td className="m-client"><b className="cl">{p.client_kor}</b>{p.client_name ? <span className="sub">{p.client_name}</span> : null}</td>
                  <td className="dates m-date">{projectDateLines(p.project_date).map((d, i) => <span key={i}>{d}</span>)}</td>
                  <td className="wrap name m-title">
                    <Link href={`/projects/${p.pro_num}/edit`}>{shownName(p.project_name)}</Link>
                    {p.carry_year ? <> <Why className="chip info" text={`${p.carry_year}년으로 이월된 프로젝트`}>이월</Why></> : null}
                    {isCommon(p.common_project) ? <> <Why className="chip info" text="모든 팀이 보는 공통 프로젝트">공통</Why></> : null}
                    <PoNone p={p} />
                    {p.po_number ? <span className="sub">{poLabel(p.po_number)}</span> : null}
                  </td>
                  <td className="nowrap name-cell" data-l="국 · 팀">{teamName(p.subteam)}{deptLabel(p.subteam) ? <span className="sub">{deptLabel(p.subteam)}</span> : null}</td>
                  <td className="nowrap name-cell" data-l="등록자" title={p.writeid ?? undefined}>{people.get(nameKey(p.writeid))?.name}</td>
                  <ProjectFigureCells f={{ invoice: billedTotalOf(p), reserve: Number(p.reserve_used), quotation: Number(p.project_quotation ?? 0), expect: Number(p.expect_total), execute: Number(p.execute_total) }} />
                  <td className="c m-step m-first step-all" data-l="담당자">{step.manager ?? <Flag v={p.confirm_manager} />}</td>
                  <td className="c m-step step-all" data-l="팀장">{step.leader ?? <Flag v={p.confirm_kuckjang} />}</td>
                  <td className="c m-step step-all" data-l="관리팀">{step.admin ?? <Flag v={p.confirm_admin} />}</td>
                  <td className="c m-step step-all" data-l="대표">{step.ceo ?? <Flag v={p.confirm_ceo} />}</td>
                  {/* 좁은 PC에서만 보이는 한 칸: 승인 4칸 대신 지금 차례(내 차례면 그 단추, 막힌 까닭이 있으면 그 표시) */}
                  <td className="c step-now">{now === "done" ? (step.ceo ?? <span className="chip yes">완료</span>) : (step[now] ?? <span className="chip no">{PROJECT_STEP_LABEL[now]} 차례</span>)}</td>
                  <td className="row-actions go m-full print-drop">
                    {/* 바로가기(균형-13): 위 줄 흰 단추 셋, 아래 줄은 가장 자주 쓰는 「실행가·페이먼트 등록」을 주 단추(파랑)로 칸 전체 폭에 */}
                    <div className="go-grid">
                      {go.quote ? <Link className="btn mini" href={`/projects/${p.pro_num}/quotation`} title="견적등록">견적</Link> : <button type="button" className="btn mini" disabled>견적</button>}
                      {go.lines ? <Link className="btn mini wide primary" href={`/projects/${p.pro_num}/lines`}>실행가·페이먼트 등록</Link> : <button type="button" className="btn mini wide primary" disabled>실행가·페이먼트 등록</button>}
                      <PopLink kind="report" className="btn mini" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink>
                      <CopyProject pro={p.pro_num} name={shownName(p.project_name)} />
                    </div>
                  </td>
                  <td className="m-del print-drop">
                    {del && (
                      <ActionForm action={removeProject} ver={del.ver}>
                        <input type="hidden" name="pro_num" value={p.pro_num} />
                        <input type="hidden" name="back" value={back} />
                        <DelButton message={projectDeleteMessage(del)} what={p.project_name ?? "프로젝트"} />
                      </ActionForm>
                    )}
                  </td>
                </tr>
              );
            })}
            {!list.length && (
              <tr>
                {/* 칸 폭을 고정한 표는 보이는 칸보다 넓게 걸치면 없던 칸이 생겨 폭이 어긋난다. 보이는 칸 수가 둘이라(승인 4칸·결재 차례 1칸) 두 벌 */}
                <td colSpan={17} className="c muted m-full step-all">{none}</td>
                <td colSpan={14} className="c muted step-now">{none}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager base="/projects" page={page} total={total} per={PER} params={params} />
      {!mgmt && <p className="muted">{teamOfSubteam(me.neo_subteam)} · {me.neo_subteam} 프로젝트와 공통 프로젝트만 표시됩니다.</p>}
    </div>
  );
}
