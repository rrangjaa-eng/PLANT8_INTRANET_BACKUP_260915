import { choiceOf, COMMON, commonValue, deptLabel, isAdminTeam, isMgmt, sameName, seesInvoices, TEAM_ONLY, teamChoices, teamName, teamOfSubteam, type Member } from "@/lib/roles";
import { PO_ASK, poLabel, poOf } from "@/lib/po";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf } from "@/lib/settingsRules";
import { canEditProject, lockedProject } from "@/lib/rules";
import { eventTimesOf, poNoneShut, PROJECT_VER, type Project } from "@/lib/repo/projects";
import { activeSubteams } from "@/lib/repo/members";
import { listCode } from "@/lib/projectCode";
import { kstYear, splitProjectDate, toIso } from "@/lib/dates";
import { saveLabel, saveReopens } from "@/lib/canDo";
import { verOf } from "@/lib/action";
import { clientChoices } from "@/lib/repo/masters";
import { MoneyInput } from "@/components/AmountInput";
import { FillLeft, InvoiceRows } from "@/components/InvoiceRows";
import { ClientFields, EventDates, PoFields } from "@/components/ProjectPairs";
import { Once } from "@/components/Once";
import { saveProject } from "./actions";
import { carryDecide } from "./carryActions";
import { advanceFlags, baseYearOf, carryGap, carryNext, carrySeen } from "@/lib/carryRules";
import { getCarry } from "@/lib/repo/carry";
import { cutoverDone } from "@/lib/cutover";
import { lineSums } from "@/lib/repo/lines";
import { moveUrl } from "@/lib/reserveRules";
import { won } from "@/lib/money";
import { ConfirmButton } from "@/components/Confirm";
import { billedTotalOf, readInvoices } from "@/lib/invoices";
import { billClientsOf, isManualReserve, manualReserveLines, projectUses, sameBillList, type ProjectUse } from "@/lib/repo/reserve";
import { showDate } from "@/lib/dates";
import { invoiceView } from "@/lib/invoiceView";
import { ProjectSubmit } from "@/components/ReserveSubmit";
import { ListBack, ListLink } from "@/components/ListLink";
import { EventYearAsk } from "@/components/OddAsk";
import { ActionForm } from "@/components/ActionForm";
import { FieldName } from "@/components/FieldName";

/** 「리저브 사용」 줄(읽기 전용): 구분·메모·금액. 대표가 완료 승인하기 전이면 「예정」, 승인한 뒤 금액을 정정했으면 정정 전 금액과 사유를 함께 보인다 */
const useKind = (u: ProjectUse) => (u.state === "예정" ? "리저브 사용 예정" : "리저브 사용");
const usePo = (u: ProjectUse) => (u.po_no ? poLabel(u.po_no) : "PO 없음");
const UseAmount = ({ u }: { u: ProjectUse }) => <>{won(u.amount)}{u.was_amount !== null && <small className="muted">정정 전 {won(u.was_amount)} · {u.fix_why}</small>}</>;

/** 프로젝트 등록·수정 공통 양식 (옛 project/write) */
export async function ProjectForm({ me, p }: { me: Member; p?: Project }) {
  const mgmt = isMgmt(me);
  const event = eventTimesOf(p);
  const [clients, active, amountOnly, uses, st] = await Promise.all([clientChoices(), mgmt ? activeSubteams() : Promise.resolve([] as string[]), mgmt && cutoverDone(), p && seesInvoices(me, p) ? projectUses(p.pro_num) : Promise.resolve([] as ProjectUse[]), getSettings()]);
  const d = splitProjectDate(p?.project_date ?? null);
  const start = toIso(d.start);
  // 하루짜리는 종료일 칸을 비워 둔다(캘린더 일정 창과 같다): 시작일이 적혀 있으면 직접 입력한 종료일로 보여 밤을 넘겨도 다음 날이 채워지지 않았다
  const end = toIso(d.end) === start ? "" : toIso(d.end);
  // 옛 자료 중 행사일이 비었거나 날짜로 읽을 수 없는 건: 날짜를 고르지 않으면 원래 값을 그대로 둔다
  const oddDate = !!p && !start;
  const inv = p ? readInvoices(p) : null;
  const invoices = inv ? inv.items.map((r) => ({ money: r.money, date: toIso(r.date), raw: toIso(r.date) ? "" : r.date, issuer: r.issuer, memo: r.memo })) : [];
  const { code, rest } = listCode(p?.project_name);
  const can = !p || canEditProject(me, p);
  // 팀 선택 칸: 지금 직원이 있는 팀만 (없는 팀을 골라 아무도 못 보는 프로젝트가 생기지 않게)
  const order = allSubteamsOf(st);
  const teams = teamChoices(order, [...active, p?.subteam]);
  const myTeam = `${deptLabel(p ? p.subteam : me.neo_subteam)} · ${teamName(p ? p.subteam : me.neo_subteam)}`;
  // 계산서 발행 칸의 합계·미발행과 이월 (경영관리만 본다. 이월 단추는 관리팀만)
  const [carry, sums] = p && mgmt ? await Promise.all([getCarry(p.pro_num), lineSums(p.pro_num)]) : [undefined, { expect: 0, execute: 0 }];
  // 프로젝트의 해는 목록과 같은 기준: 행사일이 없으면 번호 앞 두 자리의 해
  const eventYear = baseYearOf(p?.project_edate, p?.project_name);
  const carriedTo = carry?.to_year ?? null;
  const projYear = carriedTo ?? eventYear;
  const nextYear = carryNext(carriedTo, eventYear);
  const reserve = uses.reduce((s, u) => s + u.amount, 0);
  const invoiceTotal = p ? billedTotalOf({ ...p, reserve_used: reserve }) : 0;
  // 「이월 안 함」으로 정한 해에는 이월도 되돌리기도 받지 않는다(carryActions 의 notKept)
  const kept = !!projYear && carry?.kept_year === projYear;
  // 미발행은 이월 후보 화면과 같은 기준: 프로젝트의 해(이월됐으면 이월된 해) 말까지 발행한 계산서 (사용자 결정 2026-12-17)
  const gap = carryGap(sums.expect, inv?.items ?? [], projYear, eventYear, uses.map((u) => ({ date: u.issue_date, amount: u.amount, done: u.state === "확정" })));
  // 줄마다 선수금 표시: 선수금 합(advanceOf, 위 이월 안내)과 같은 판단
  const advance = carriedTo && inv ? advanceFlags(inv.items, carriedTo, eventYear) : [];
  // 담당 팀이 보는 표: 발행처·메모 열은 적은 것이 있을 때만
  const view = (inv?.items ?? []).map(invoiceView);
  const cols = { issuer: view.some((r) => r.issuer), note: view.some((r) => r.note) || uses.length > 0 };
  const client = clients.find((c) => sameName(c.partner_id, p?.client));
  const clientGone = !!teamName(p?.client) && !client;
  // 전환 뒤 관리팀: 계산서의 일부를 「리저브」로 옮기는 길. 예전 리저브 프로젝트는 전환이 아니라 이관만 쓴다
  const reserving = p && can && mgmt && amountOnly && st.reserveOn && isAdminTeam(me);
  const toReserve = !reserving ? {}
    : !(await isManualReserve(p.pro_num)) ? { cut: { pro: p.pro_num, list: await sameBillList() } }
    : (await manualReserveLines()).filter((m) => m.pro_num === p.pro_num && m.groups.length).map((m) => ({ moveHref: moveUrl(p.pro_num, m.groups[0].mark) }))[0] ?? {};
  // 이 프로젝트에 이어진 리저브 계산서의 클라이언트: 프로젝트의 클라이언트를 바꿀 때 견준다
  const save = saveLabel(!!p && saveReopens(p));
  const bills = p && can ? await billClientsOf(p.pro_num) : [];
  return (
    <>
    {/* 이월 단추는 따로 둔 폼으로 보낸다: 수정 폼 안의 제출 단추가 되면 Enter 키가 「저장」 대신 이월을 누르게 된다 */}
    {p && isAdminTeam(me) && (
      <ActionForm id="carry-form" action={carryDecide} hidden>
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <input type="hidden" name="from_year" value={projYear ?? ""} />
        <input type="hidden" name="_carry_seen" value={carrySeen(carry)} />
      </ActionForm>
    )}
    <ActionForm ver={p ? verOf(p, PROJECT_VER) : undefined} action={saveProject} className="panel form-grid">
      <input type="hidden" name="pro_num" value={p?.pro_num ?? ""} />
      {p ? <ListBack base="/projects" /> : <Once />}
      <EventYearAsk year={kstYear()} start={d.start} end={d.end} />
      {!can && <p className="wide flash error">{lockedProject(p)}입니다. 내용은 관리팀·대표만 수정할 수 있습니다.</p>}
      <fieldset disabled={!can} className="wide fields">
        <ClientFields client={client?.partner_id ?? ""} name={p?.client_name ?? ""} gone={clientGone ? p?.client_kor ?? "" : undefined} locked={!can} fresh={!p}
          clients={clients.map((c) => ({ code: c.partner_id ?? "", name: c.partner_name ?? "" }))} />
        {mgmt ? (
          <label><FieldName req>담당 팀</FieldName>
            <select name="subteam" defaultValue={choiceOf(teams, p ? p.subteam : me.neo_subteam)} required>
              <option value="">선택</option>
              {teams.map((t) => <option key={t} value={t}>{teamOfSubteam(t)} · {t}</option>)}
            </select>
          </label>
        ) : (
          <label>담당 팀
            <input value={myTeam} readOnly disabled />
          </label>
        )}
        <label>공개 범위
          <select name="common_project" defaultValue={commonValue(p?.common_project)}>
            <option value={TEAM_ONLY}>팀 프로젝트(담당 팀에만 보임)</option>
            <option value={COMMON}>공통 프로젝트(모든 팀에 보임)</option>
          </select>
        </label>
        {p && <label>프로젝트 번호<input value={code || "없음"} readOnly disabled /></label>}
        <label className={p ? "span3" : "wide"}><FieldName req>행사명</FieldName><input name="projectname" defaultValue={rest} maxLength={480} required /></label>
        <EventDates start={start} end={end} startTime={event.start_time} endTime={event.end_time} odd={oddDate ? p?.project_date ?? "" : undefined} numbered={!p} />
        <label className="span2">장소<input name="place" data-list="client-places" defaultValue={p?.project_place ?? ""} maxLength={500} /></label>
        <label>규모<input name="targetsize" defaultValue={p?.project_target ?? ""} maxLength={500} /></label>
        <label>사전견적<MoneyInput name="quotation" defaultValue={p?.project_quotation ?? ""} /></label>
        <PoFields saved={p ? poOf(p.po_gbn ?? "", p.po_number ?? "") : PO_ASK} keep={!!p && (await poNoneShut(p))} />
        <label className="wide">설명<textarea name="description" defaultValue={p?.description ?? ""} rows={4} maxLength={5000} /></label>
        {mgmt && (
          <fieldset className="wide">
            <legend>계산서 발행 (관리팀·대표만)</legend>
            {inv?.broken ? <p className="flash error">저장된 계산서 값을 읽을 수 없습니다: 「{inv.raw.slice(0, 200)}」. 아래 칸에 다시 입력해 저장해 주세요(저장하면 이 값은 아래 칸 내용으로 바뀝니다).</p> : null}
            {inv?.fromTotal ? <p className="muted">예전 인트라넷에 항목 없이 합계만 저장된 계산서라 발행일이 없는 항목 하나로 표시합니다. 발행일을 선택해 저장하면 그 항목으로 바뀝니다.</p> : null}
            <InvoiceRows rows={invoices} advance={advance} amountOnly={amountOnly} {...toReserve} />
            {uses.length > 0 && (
              <table className="inv-view">
                <thead><tr><th>발행일</th><th>구분</th><th className="n">금액</th><th>메모</th></tr></thead>
                <tbody>{uses.map((u) => <tr key={u.id}><td>{showDate(u.issue_date)}</td><td>{useKind(u)}</td><td className="n"><UseAmount u={u} /></td><td>{usePo(u)}</td></tr>)}</tbody>
              </table>
            )}
            {p && (
              <div className="inline carry-line">
                <span>계산서 합계 <b>{won(invoiceTotal)}</b>{reserve ? ` (리저브 ${won(reserve)} 포함)` : ""}</span>
                <span>견적금액 <b>{won(sums.expect)}</b></span>
                <span>{sums.expect <= 0 ? "견적 항목 없음" : gap.left > 0 ? <FillLeft left={gap.left} /> : "발행 완료"}</span>
                {sums.expect > 0 ? <small className="muted">{projYear ? `${projYear}년 말까지 발행한 계산서 기준(이월 후보와 같음)` : "발행한 계산서 전체 기준"}</small> : null}
                {carriedTo ? <span className="chip info">{carriedTo}년으로 이월됨</span> : null}
                {kept ? <span className="chip no">이월 안 함</span> : null}
                {isAdminTeam(me) && carriedTo ? (
                  <ConfirmButton message={`이월을 되돌리시겠습니까?\n이 화면에서 수정하던 내용은 저장되지 않습니다.`} className="btn small" form="carry-form" name="carry_act" value="undo" off={kept}>이월 되돌리기</ConfirmButton>
                ) : null}
                {isAdminTeam(me) && nextYear ? (
                  <ConfirmButton message={`이 프로젝트를 ${nextYear}년으로 이월하시겠습니까?\n${nextYear}년 프로젝트 목록과 합계로 옮겨지고, 그 전에 발행한 계산서는 선수금으로 표시됩니다.\n이 화면에서 수정하던 내용은 저장되지 않습니다.`} className="btn small" form="carry-form" name="carry_act" value="carry" off={kept}>{nextYear}년으로 이월</ConfirmButton>
                ) : null}
              </div>
            )}
          </fieldset>
        )}
        {!mgmt && p && inv && seesInvoices(me, p) && (
          <fieldset className="wide">
            <legend>계산서 발행(조회 전용)</legend>
            {inv.broken ? <p className="muted">저장된 계산서 값을 읽을 수 없습니다. 관리팀에 문의해 주세요.</p>
              : !inv.items.length && !uses.length ? <p className="muted">발행한 계산서가 없습니다.</p>
              : (
                <>
                {inv.fromTotal && <p className="muted">예전 인트라넷에 합계만 저장된 계산서입니다. 금액은 전체 합계이고, 항목별 금액은 알 수 없습니다.</p>}
                <table className="inv-view">
                  <thead><tr><th>발행일</th>{uses.length > 0 && <th>구분</th>}<th className="n">금액</th>{cols.issuer && <th>발행처</th>}{cols.note && <th>메모</th>}</tr></thead>
                  <tbody>{view.map((r, i) => <tr key={i}><td>{r.date}</td>{uses.length > 0 && <td>계산서</td>}<td className="n">{r.amount}{r.memo && <small className="muted">{r.memo}</small>}</td>{cols.issuer && <td>{r.issuer}</td>}{cols.note && <td>{r.note}</td>}</tr>)}
                    {uses.map((u) => <tr key={`u${u.id}`}><td>{showDate(u.issue_date)}</td><td>{useKind(u)}</td><td className="n"><UseAmount u={u} /></td>{cols.issuer && <td />}<td>{usePo(u)}</td></tr>)}
                  </tbody>
                  <tfoot><tr><td>합계</td>{uses.length > 0 && <td />}<td className="n">{won(invoiceTotal)}</td>{cols.issuer && <td />}{cols.note && <td />}</tr></tfoot>
                </table>
                </>
              )}
          </fieldset>
        )}
      </fieldset>
      <div className="wide actions">
        {can && (bills.length ? <ProjectSubmit now={client?.partner_id ?? p?.client ?? ""} bills={bills}>{save}</ProjectSubmit>
          : <button className="btn primary" type="submit">{p ? save : "등록"}</button>)}
        <ListLink className="btn" base="/projects">목록</ListLink>
      </div>
    </ActionForm>
    </>
  );
}
