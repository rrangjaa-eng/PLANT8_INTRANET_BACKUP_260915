import Link from "next/link";
import { isMgmt, teamOfSubteam, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf } from "@/lib/settingsRules";
import { canEditProject } from "@/lib/rules";
import { parseInvoices, previewNextCode, PROJECT_VER, splitProjectDate, type Project } from "@/lib/repo/projects";
import { activeSubteams } from "@/lib/repo/members";
import { splitCode } from "@/lib/projectCode";
import { toIso } from "@/lib/dates";
import { verOf } from "@/lib/action";
import { listClients } from "@/lib/repo/masters";
import { MoneyInput } from "@/components/MoneyInput";
import { InvoiceRows } from "@/components/InvoiceRows";
import { Once } from "@/components/Once";
import { saveProject } from "./actions";

/** 프로젝트 등록·수정 공통 양식 (옛 project/write) */
export async function ProjectForm({ me, p }: { me: Member; p?: Project }) {
  const mgmt = isMgmt(me);
  const [clients, active] = await Promise.all([listClients(), mgmt ? activeSubteams() : Promise.resolve([] as string[])]);
  const d = splitProjectDate(p?.project_date ?? null);
  const start = toIso(d.start);
  const end = toIso(d.end);
  // 옛 자료 중 행사일이 비었거나 날짜로 읽을 수 없는 건: 날짜를 고르지 않으면 원래 값을 그대로 둔다
  const oddDate = !!p && !start;
  const invoices = p ? parseInvoices(p).map((r) => ({ money: r.money, date: toIso(r.date), raw: toIso(r.date) ? "" : r.date })) : [];
  const { code, rest } = splitCode(p?.project_name);
  const next = p ? "" : await previewNextCode();
  const can = !p || canEditProject(me, p);
  // 팀 선택 칸: 지금 직원이 있는 팀만 (없는 팀을 골라 아무도 못 보는 프로젝트가 생기지 않게)
  const order = allSubteamsOf(await getSettings());
  const teams = [...new Set([...active, p?.subteam ?? ""].filter(Boolean))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const myTeam = p ? `${p.team ?? ""} · ${p.subteam ?? ""}` : `${me.neo_team ?? ""} · ${me.neo_subteam ?? ""}`;
  const clientGone = !!p?.client && !clients.some((c) => c.partner_id === p.client);
  return (
    <form action={saveProject} className="panel form-grid">
      <input type="hidden" name="pro_num" value={p?.pro_num ?? ""} />
      {p ? <input type="hidden" name="_ver" value={verOf(p, PROJECT_VER)} /> : <Once />}
      {!can && <p className="wide flash error">관리팀·대표 승인이 끝난 프로젝트입니다. 내용은 경영관리만 고칠 수 있습니다.</p>}
      <fieldset disabled={!can} className="wide form-grid">
        <label>클라이언트 *
          <select name="client" defaultValue={clientGone ? "" : p?.client ?? ""} required>
            <option value="">선택</option>
            {clients.map((c) => <option key={c.num} value={c.partner_id ?? ""}>{c.partner_name}</option>)}
          </select>
          {clientGone && <small className="muted">저장된 클라이언트 「{p?.client_kor}」가 목록에서 지워졌습니다. 다시 골라 주세요.</small>}
        </label>
        <label>클라이언트 담당자<input name="client_name" defaultValue={p?.client_name ?? ""} maxLength={45} /></label>
        {mgmt ? (
          <label>담당 팀 *
            <select name="subteam" defaultValue={p?.subteam ?? (teams.includes(me.neo_subteam ?? "") ? me.neo_subteam ?? "" : "")} required>
              <option value="">선택</option>
              {teams.map((t) => <option key={t} value={t}>{teamOfSubteam(t)} · {t}</option>)}
            </select>
            <small className="muted">이 팀 직원과 팀장에게 보입니다.</small>
          </label>
        ) : (
          <label>담당 팀
            <input value={myTeam} readOnly disabled />
            <small className="muted">{p ? "팀은 경영관리만 바꿀 수 있습니다." : "내 팀으로 등록됩니다."}</small>
          </label>
        )}
        <label>공개 범위
          <select name="common_project" defaultValue={p?.common_project === "common" ? "common" : "team"}>
            <option value="team">팀 프로젝트</option>
            <option value="common">공통 프로젝트(모든 팀에 보임)</option>
          </select>
        </label>
        <label>프로젝트 번호
          <input name="code" defaultValue={code} placeholder={p ? "" : `자동 (예상 ${next})`} inputMode="numeric" maxLength={8} />
          <small className="muted">{p ? "바꿀 때만 고치세요." : "비우면 자동으로 매깁니다. 앞 두 자리는 행사 연도가 아니라 등록하는 해입니다(관리팀이 시스템 설정에서 번호 연도를 따로 정한 동안은 그 해). 같은 행사를 나눠 등록할 때만 기존 번호를 적으세요."}</small>
        </label>
        <label className="wide">행사명 *<input name="projectname" defaultValue={rest} maxLength={480} required /></label>
        <label>행사 시작일 {oddDate ? "" : "*"}
          <input type="date" name="start_date" defaultValue={start} required={!oddDate} min="1990-01-01" max="2100-12-31" />
          {oddDate && <small className="muted">저장된 행사일: {p?.project_date ? `「${p.project_date}」` : "없음"}. 날짜를 고르면 바뀌고, 비워 두면 그대로 둡니다.</small>}
        </label>
        <label>행사 종료일<input type="date" name="end_date" defaultValue={end} min="1990-01-01" max="2100-12-31" /></label>
        <label className="wide">장소<input name="place" defaultValue={p?.project_place ?? ""} maxLength={500} /></label>
        <label className="wide">규모<input name="targetsize" defaultValue={p?.project_target ?? ""} maxLength={500} /></label>
        <label>사전견적 금액<MoneyInput name="quotation" defaultValue={p?.project_quotation ?? ""} /></label>
        <label>PO 여부
          <select name="po_gbn" defaultValue={p?.po_gbn === "Y" ? "Y" : "N"}>
            <option value="N">없음</option>
            <option value="Y">있음</option>
          </select>
        </label>
        <label>PO 번호<input name="po_number" defaultValue={p?.po_number ?? ""} maxLength={45} />
          <small className="muted">PO 여부가 「있음」일 때만 저장됩니다.</small>
        </label>
        <label className="wide">설명<textarea name="description" defaultValue={p?.description ?? ""} rows={4} maxLength={5000} /></label>
        {mgmt && (
          <fieldset className="wide">
            <legend>계산서 발행 (경영관리만)</legend>
            <InvoiceRows rows={invoices} />
          </fieldset>
        )}
      </fieldset>
      <div className="wide actions">
        {can && <button className="btn primary" type="submit">{p ? "수정" : "등록"}</button>}
        <Link className="btn" href="/projects">목록</Link>
      </div>
    </form>
  );
}
