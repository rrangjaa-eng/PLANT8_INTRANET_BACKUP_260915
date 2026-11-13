import Link from "next/link";
import { isMgmt, TEAMS, ALL_SUBTEAMS, type Member } from "@/lib/roles";
import { parseInvoices, previewNextCode, splitProjectDate, type Project } from "@/lib/repo/projects";
import { splitCode } from "@/lib/projectCode";
import { listClients } from "@/lib/repo/masters";
import { saveProject } from "./actions";

/** 프로젝트 등록·수정 공통 양식 (옛 project/write) */
export async function ProjectForm({ me, p }: { me: Member; p?: Project }) {
  const clients = await listClients();
  const d = splitProjectDate(p?.project_date ?? null);
  const invoices = p ? parseInvoices(p) : [];
  const rows = [...invoices, ...Array.from({ length: Math.max(1, 5 - invoices.length) }, () => ({ money: "", date: "" }))];
  const mgmt = isMgmt(me);
  const { code, rest } = splitCode(p?.project_name);
  const next = p ? "" : await previewNextCode();
  return (
    <form action={saveProject} className="panel form-grid">
      <input type="hidden" name="pro_num" value={p?.pro_num ?? ""} />
      <label>클라이언트 *
        <select name="client" defaultValue={p?.client ?? ""} required>
          <option value="">선택</option>
          {clients.map((c) => <option key={c.num} value={c.partner_id ?? ""}>{c.partner_name}</option>)}
        </select>
      </label>
      <label>클라이언트 담당자<input name="client_name" defaultValue={p?.client_name ?? ""} maxLength={45} /></label>
      <label>국 *
        <select name="team" defaultValue={p?.team ?? me.neo_team ?? ""} required>
          {TEAMS.map((t) => <option key={t}>{t}</option>)}
        </select>
      </label>
      <label>팀 *
        <select name="subteam" defaultValue={p?.subteam ?? me.neo_subteam ?? ""} required>
          {ALL_SUBTEAMS.map((t) => <option key={t}>{t}</option>)}
        </select>
      </label>
      <label>공개 범위
        <select name="common_project" defaultValue={p?.common_project === "common" ? "common" : "team"}>
          <option value="team">팀 프로젝트</option>
          <option value="common">공통 프로젝트(모든 팀에 보임)</option>
        </select>
      </label>
      <label>프로젝트 번호
        <input name="code" defaultValue={code} placeholder={p ? "" : `자동 (예상 ${next})`} inputMode="numeric" maxLength={10} />
        <small className="muted">{p ? "바꿀 때만 고치세요." : "비우면 저장할 때 자동으로 매깁니다. 같은 행사를 나눠 등록할 때만 기존 번호를 적으세요."}</small>
      </label>
      <label className="wide">행사명<input name="projectname" defaultValue={rest} maxLength={480} /></label>
      <label>행사 시작일 *<input name="start_date" defaultValue={d.start} placeholder="2026.04.06" required maxLength={20} /></label>
      <label>행사 종료일<input name="end_date" defaultValue={d.end} placeholder="2026.04.07" maxLength={20} /></label>
      <label className="wide">장소<input name="place" defaultValue={p?.project_place ?? ""} maxLength={500} /></label>
      <label className="wide">규모<input name="targetsize" defaultValue={p?.project_target ?? ""} maxLength={500} /></label>
      <label>사전견적 금액<input className="num" name="quotation" defaultValue={p?.project_quotation ?? ""} inputMode="numeric" /></label>
      <label>PO 여부
        <select name="po_gbn" defaultValue={p?.po_gbn === "Y" ? "Y" : "N"}>
          <option value="N">없음</option>
          <option value="Y">있음</option>
        </select>
      </label>
      <label>PO 번호<input name="po_number" defaultValue={p?.po_number ?? ""} maxLength={45} /></label>
      <label className="wide">설명<textarea name="description" defaultValue={p?.description ?? ""} rows={4} maxLength={5000} /></label>
      {mgmt && (
        <fieldset className="wide">
          <legend>계산서 발행 (경영관리만)</legend>
          {rows.map((r, i) => (
            <div key={i} className="inline">
              <label>금액<input className="num" name="invoice_money" defaultValue={r.money} inputMode="numeric" /></label>
              <label>발행일<input type="date" name="invoice_date" defaultValue={r.date} /></label>
            </div>
          ))}
        </fieldset>
      )}
      <div className="wide actions">
        <button className="btn primary" type="submit">{p ? "수정" : "등록"}</button>
        <Link className="btn" href="/projects">목록</Link>
      </div>
    </form>
  );
}
