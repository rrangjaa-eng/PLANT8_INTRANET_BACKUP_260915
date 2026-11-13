import Link from "next/link";
import { TEAMS, ALL_SUBTEAMS, type Member } from "@/lib/roles";
import type { CardUse } from "@/lib/repo/cards";
import { listCards, listCate1, listCate2 } from "@/lib/repo/masters";
import { openProjectsFor, getProject } from "@/lib/repo/projects";
import { CategoryPicker } from "@/components/CategoryPicker";
import { saveCardUse } from "./actions";

/** 법인카드 사용 등록·수정 양식 (옛 CardUsedwrite). 새로 쓸 때는 다섯 줄까지 한 번에. */
export async function CardForm({ me, c, eventNum }: { me: Member; c?: CardUse; eventNum?: number }) {
  const [cards, c1, c2, open] = await Promise.all([listCards(), listCate1(), listCate2(), openProjectsFor(me)]);
  const selected = c?.event_num ?? eventNum;
  // 수정 중인 행사가 목록에 없으면(이미 승인됨 등) 맨 앞에 보여 준다
  if (selected && !open.some((p) => p.pro_num === selected)) {
    const p = await getProject(selected);
    if (p) open.unshift(p);
  }
  const items = c ? [{ reason: c.used_reason ?? "", money: String(c.used_money ?? ""), remark: c.used_remark ?? "" }] : Array.from({ length: 5 }, () => ({ reason: "", money: "", remark: "" }));
  return (
    <form action={saveCardUse} className="panel form-grid">
      <input type="hidden" name="num" value={c?.num ?? ""} />
      <label>국 *<select name="neo_team" defaultValue={c?.neo_team ?? me.neo_team ?? ""} required>{TEAMS.map((t) => <option key={t}>{t}</option>)}</select></label>
      <label>팀 *<select name="neo_subteam" defaultValue={c?.neo_subteam ?? me.neo_subteam ?? ""} required>{ALL_SUBTEAMS.map((t) => <option key={t}>{t}</option>)}</select></label>
      <fieldset className="wide">
        <legend>사용 카드 *</legend>
        {cards.map((k) => (
          <label key={k.num} className="inline">
            <input type="radio" name="card_gbn" value={k.card_num ?? ""} defaultChecked={(c?.card_gbn ?? "") === k.card_num} required /> {k.card_name}
          </label>
        ))}
      </fieldset>
      <label className="wide">행사(프로젝트) *
        <select name="event_num" defaultValue={selected ?? ""} required>
          <option value="">관리팀 승인 전 프로젝트에서 고르기</option>
          {open.map((p) => <option key={p.pro_num} value={p.pro_num}>#{p.pro_num} {p.project_name} ({p.project_date})</option>)}
        </select>
      </label>
      <div className="wide filters"><CategoryPicker cate1={c1} cate2={c2} value={c ? { cate1: c.cate1_num, cate2: c.cate2_num, cate1_name: c.cate1_name, cate2_name: c.cate2_name } : undefined} /></div>
      <label>사용일 *<input type="date" name="used_date" defaultValue={c?.used_date ?? ""} required /></label>
      <label>등록자<input name="writer" defaultValue={c?.writer ?? me.neo_name} maxLength={45} /></label>
      <label>사용자 *<input name="used_name" defaultValue={c?.used_name ?? ""} required maxLength={45} /></label>
      <table className="wide">
        <thead><tr><th>#</th><th>사용 내용</th><th className="n">금액</th><th>비고</th></tr></thead>
        <tbody>
          {items.map((it, i) => (
            <tr key={i}>
              <td>{i + 1}</td>
              <td><input name="used_reason" defaultValue={it.reason} maxLength={500} required={i === 0} aria-label={`${i + 1}번 사용 내용`} /></td>
              <td><input className="num" name="used_money" defaultValue={it.money} inputMode="numeric" required={i === 0} aria-label={`${i + 1}번 금액`} /></td>
              <td><input name="used_remark" defaultValue={it.remark} maxLength={1000} aria-label={`${i + 1}번 비고`} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="wide actions">
        <button className="btn primary" type="submit">{c ? "수정" : "등록"}</button>
        <Link className="btn" href="/cards">목록</Link>
      </div>
    </form>
  );
}
