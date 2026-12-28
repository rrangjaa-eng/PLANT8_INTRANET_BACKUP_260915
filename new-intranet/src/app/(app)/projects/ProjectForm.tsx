import { DateInput } from "@/components/DateInput";
import { choiceOf, COMMON, commonValue, deptLabel, isAdminTeam, isMgmt, seesInvoices, TEAM_ONLY, teamChoices, teamName, teamOfSubteam, type Member } from "@/lib/roles";
import { poOf } from "@/lib/po";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf } from "@/lib/settingsRules";
import { canEditProject } from "@/lib/rules";
import { PROJECT_VER, type Project } from "@/lib/repo/projects";
import { activeSubteams } from "@/lib/repo/members";
import { listCode } from "@/lib/projectCode";
import { DATE_RANGE, splitProjectDate, toIso } from "@/lib/dates";
import { verOf } from "@/lib/action";
import { listClients } from "@/lib/repo/masters";
import { MoneyInput } from "@/components/AmountInput";
import { InvoiceRows } from "@/components/InvoiceRows";
import { ClientPick } from "@/components/ClientPick";
import { PoFields } from "@/components/PoFields";
import { Once } from "@/components/Once";
import { saveProject } from "./actions";
import { carryDecide } from "./carryActions";
import { advanceFlags, baseYearOf, carryAllowed, carryGap } from "@/lib/carryRules";
import { getCarry } from "@/lib/repo/carry";
import { lineSums } from "@/lib/repo/lines";
import { won } from "@/lib/money";
import { ConfirmButton } from "@/components/Confirm";
import { invoiceTotalOf, readInvoices } from "@/lib/invoices";
import { invoiceView } from "@/lib/invoiceView";
import { ListLink } from "@/components/ListLink";
import { ActionForm } from "@/components/ActionForm";

/** 프로젝트 등록·수정 공통 양식 (옛 project/write) */
export async function ProjectForm({ me, p }: { me: Member; p?: Project }) {
  const mgmt = isMgmt(me);
  const [clients, active] = await Promise.all([listClients(), mgmt ? activeSubteams() : Promise.resolve([] as string[])]);
  const d = splitProjectDate(p?.project_date ?? null);
  const start = toIso(d.start);
  const end = toIso(d.end);
  // 옛 자료 중 행사일이 비었거나 날짜로 읽을 수 없는 건: 날짜를 고르지 않으면 원래 값을 그대로 둔다
  const oddDate = !!p && !start;
  const inv = p ? readInvoices(p) : null;
  const invoices = inv ? inv.items.map((r) => ({ money: r.money, date: toIso(r.date), raw: toIso(r.date) ? "" : r.date })) : [];
  const { code, rest } = listCode(p?.project_name);
  const can = !p || canEditProject(me, p);
  // 팀 선택 칸: 지금 직원이 있는 팀만 (없는 팀을 골라 아무도 못 보는 프로젝트가 생기지 않게)
  const order = allSubteamsOf(await getSettings());
  const teams = teamChoices(order, [...active, p?.subteam]);
  const myTeam = `${deptLabel(p ? p.subteam : me.neo_subteam)} · ${teamName(p ? p.subteam : me.neo_subteam)}`;
  // 계산서 발행 칸의 합계·미발행과 이월 (경영관리만 본다. 이월 단추는 관리팀만)
  const [carry, sums] = p && mgmt ? await Promise.all([getCarry(p.pro_num), lineSums(p.pro_num)]) : [undefined, { expect: 0, execute: 0 }];
  // 프로젝트의 해는 목록과 같은 기준: 행사일이 없으면 번호 앞 두 자리의 해
  const eventYear = baseYearOf(p?.project_edate, p?.project_name);
  const carriedTo = carry?.to_year ?? null;
  const projYear = carriedTo ?? eventYear;
  const invoiceTotal = p ? invoiceTotalOf(p) : 0;
  // 미발행은 이월 후보 화면과 같은 기준: 프로젝트의 해(이월됐으면 이월된 해) 말까지 발행한 계산서 (사용자 결정 2026-12-17)
  const gap = carryGap(sums.expect, inv?.items ?? [], projYear, eventYear);
  // 줄마다 선수금 표시: 선수금 합(advanceOf, 위 이월 안내)과 같은 판단
  const advance = carriedTo && inv ? advanceFlags(inv.items, carriedTo, eventYear) : [];
  const clientGone = !!p?.client && !clients.some((c) => c.partner_id === p.client);
  return (
    <>
    {/* 이월 단추는 따로 둔 폼으로 보낸다: 수정 폼 안의 제출 단추가 되면 Enter 키가 「수정」 대신 이월을 누르게 된다 */}
    {p && isAdminTeam(me) && (
      <ActionForm id="carry-form" action={carryDecide} hidden>
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <input type="hidden" name="from_year" value={projYear ?? ""} />
      </ActionForm>
    )}
    <ActionForm ver={p ? verOf(p, PROJECT_VER) : undefined} action={saveProject} className="panel form-grid">
      <input type="hidden" name="pro_num" value={p?.pro_num ?? ""} />
      {!p && <Once />}
      {!can && <p className="wide flash error">관리팀·대표 승인이 끝난 프로젝트입니다. 내용은 관리팀·대표만 고칠 수 있습니다.</p>}
      <fieldset disabled={!can} className="wide fields">
        <ClientPick clients={clients.map((c) => ({ code: c.partner_id ?? "", name: c.partner_name ?? "" }))} value={clientGone ? "" : p?.client ?? ""} gone={clientGone ? p?.client_kor ?? "" : undefined} locked={!can} />
        <label>클라이언트 담당자<input name="client_name" defaultValue={p?.client_name ?? ""} maxLength={45} /></label>
        {mgmt ? (
          <label>담당 팀 *
            <select name="subteam" defaultValue={choiceOf(teams, p ? p.subteam : me.neo_subteam)} required>
              <option value="">선택</option>
              {teams.map((t) => <option key={t} value={t}>{teamOfSubteam(t)} · {t}</option>)}
            </select>
            <small className="muted">이 팀 직원과 팀장에게 보입니다.</small>
          </label>
        ) : (
          <label>담당 팀
            <input value={myTeam} readOnly disabled />
            <small className="muted">{p ? "팀은 관리팀·대표만 바꿀 수 있습니다." : "내 팀으로 등록됩니다."}</small>
          </label>
        )}
        <label>공개 범위
          <select name="common_project" defaultValue={commonValue(p?.common_project)}>
            <option value={TEAM_ONLY}>팀 프로젝트</option>
            <option value={COMMON}>공통 프로젝트(모든 팀에 보임)</option>
          </select>
        </label>
        {p && <label>프로젝트 번호<input value={code || "없음"} readOnly disabled /></label>}
        <label className={p ? "span3" : "wide"}>행사명 *<input name="projectname" defaultValue={rest} maxLength={480} required /></label>
        <small className="wide muted hint">{p ? "프로젝트 번호는 한 번 정해지면 바꿀 수 없습니다." : "프로젝트 번호는 저장할 때 자동으로 매깁니다. 앞 두 자리는 행사 시작일의 해입니다(내년 행사는 내년 번호)."}</small>
        <label>행사 시작일 {oddDate ? "" : "*"}
          <DateInput name="start_date" defaultValue={start} required={!oddDate} {...DATE_RANGE} />
          {oddDate && <small className="muted">저장된 행사일: {p?.project_date ? `「${p.project_date}」` : "없음"}. 날짜를 고르면 바뀌고, 비워 두면 그대로 둡니다.</small>}
        </label>
        <label>행사 종료일<DateInput name="end_date" defaultValue={end} {...DATE_RANGE} /></label>
        <label className="span2">장소<input name="place" defaultValue={p?.project_place ?? ""} maxLength={500} /></label>
        <label>규모<input name="targetsize" defaultValue={p?.project_target ?? ""} maxLength={500} /></label>
        <label>사전견적<MoneyInput name="quotation" defaultValue={p?.project_quotation ?? ""} /></label>
        <PoFields saved={poOf(p?.po_gbn ?? "", p?.po_number ?? "")} />
        <label className="wide">설명<textarea name="description" defaultValue={p?.description ?? ""} rows={4} maxLength={5000} /></label>
        {mgmt && (
          <fieldset className="wide">
            <legend>계산서 발행 (관리팀·대표만)</legend>
            {inv?.broken ? <p className="flash error">저장된 계산서 값을 읽을 수 없습니다: 「{inv.raw.slice(0, 200)}」. 아래 칸에 다시 적어 저장해 주세요(저장하면 이 값은 아래 칸 내용으로 바뀝니다).</p> : null}
            {inv?.fromTotal ? <p className="muted">예전 인트라넷에 항목 없이 합계만 저장된 계산서라 발행일이 없는 항목 하나로 보여 줍니다. 발행일을 골라 저장하면 그 항목으로 바뀝니다.</p> : null}
            <InvoiceRows rows={invoices} advance={advance} />
            {p && (
              <div className="inline carry-line">
                <span>계산서 합계 <b>{won(invoiceTotal)}</b></span>
                <span>견적금액 <b>{won(sums.expect)}</b></span>
                <span>{sums.expect <= 0 ? "견적 항목 없음" : gap.left > 0 ? <>미발행 잔액 <b>{won(gap.left)}</b></> : "발행 완료"}</span>
                {sums.expect > 0 ? <small className="muted">{projYear ? `${projYear}년 말까지 발행한 계산서 기준(이월 후보와 같음)` : "발행한 계산서 전체 기준"}</small> : null}
                {carriedTo ? <span className="chip info">{carriedTo}년으로 이월됨</span> : null}
                {isAdminTeam(me) && carriedTo ? (
                  <ConfirmButton message={`이월을 되돌리시겠습니까?\n이 화면에서 고치던 내용은 저장되지 않습니다.`} className="btn small" form="carry-form" name="carry_act" value="undo">이월 되돌리기</ConfirmButton>
                ) : null}
                {isAdminTeam(me) && !carriedTo && carryAllowed(projYear) ? (
                  <ConfirmButton message={`이 프로젝트를 ${projYear + 1}년으로 이월하시겠습니까?\n${projYear + 1}년 프로젝트 목록과 합계로 옮겨지고, 그 전에 발행한 계산서는 선수금으로 표시됩니다.\n이 화면에서 고치던 내용은 저장되지 않습니다.`} className="btn small" form="carry-form" name="carry_act" value="carry">{projYear + 1}년으로 이월</ConfirmButton>
                ) : null}
              </div>
            )}
          </fieldset>
        )}
        {!mgmt && p && inv && seesInvoices(me, p) && (
          <fieldset className="wide">
            <legend>계산서 발행 (보기만 · 입력은 관리팀·대표)</legend>
            {inv.broken ? <p className="muted">저장된 계산서 값을 읽을 수 없습니다. 관리팀에 문의해 주세요.</p>
              : !inv.items.length ? <p className="muted">발행한 계산서가 없습니다.</p>
              : (
                <>
                {inv.fromTotal && <p className="muted">예전 인트라넷에 합계만 저장된 계산서입니다. 금액은 전체 합계이고, 항목별 금액은 알 수 없습니다.</p>}
                <table className="inv-view">
                  <thead><tr><th>발행일</th><th className="n">금액</th></tr></thead>
                  <tbody>{inv.items.map(invoiceView).map((r, i) => <tr key={i}><td>{r.date}</td><td className="n">{r.amount}{r.memo && <small className="muted">{r.memo}</small>}</td></tr>)}</tbody>
                  <tfoot><tr><td>합계</td><td className="n">{won(invoiceTotal)}</td></tr></tfoot>
                </table>
                </>
              )}
          </fieldset>
        )}
      </fieldset>
      <div className="wide actions">
        {can && <button className="btn primary" type="submit">{p ? "수정" : "등록"}</button>}
        <ListLink className="btn" base="/projects">목록</ListLink>
      </div>
    </ActionForm>
    </>
  );
}
