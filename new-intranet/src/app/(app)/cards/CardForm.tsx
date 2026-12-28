import { josa } from "@/lib/josa";
import { DateInput } from "@/components/DateInput";
import Link from "next/link";
import { canSeeProject, choiceOf, isMgmt, teamChoices, teamName, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf } from "@/lib/settingsRules";
import { projectLocked } from "@/lib/rules";
import { CARD_VER, type CardUse } from "@/lib/repo/cards";
import { pickableCards, pickableCates } from "@/lib/repo/masters";
import { activeSubteams } from "@/lib/repo/members";
import { ProjectPick } from "@/components/ProjectPick";
import { openProjectsFor, getProject } from "@/lib/repo/projects";
import { DATE_RANGE, eventDateOf, toIso } from "@/lib/dates";
import { verOf } from "@/lib/action";
import { CategoryPicker } from "@/components/CategoryPicker";
import { CardKind } from "@/components/CardKind";
import { kindOf } from "@/lib/repo/cards";
import { MoneyInput } from "@/components/AmountInput";
import { Once } from "@/components/Once";
import { saveCardUse } from "./actions";
import { ActionForm } from "@/components/ActionForm";

/** 법인카드 사용 등록·수정 양식 (옛 CardUsedwrite). 새로 쓸 때는 다섯 줄까지 한 번에. */
export async function CardForm({ me, c, eventNum, back }: { me: Member; c?: CardUse; eventNum?: number; back?: string }) {
  // 사용 중지한 분류·카드는 고를 수 없다. 수정 중인 내역에 이미 적힌 것만 그대로 둘 수 있게 보여 준다(저장 검사와 같은 함수).
  const [cards, { c1, c2 }, open, teams] = await Promise.all([
    pickableCards(c?.card_gbn), pickableCates({ cate1: c?.cate1_num, cate2: c?.cate2_num }), openProjectsFor(me), activeSubteams(),
  ]);
  let selected = c?.event_num ?? eventNum ?? undefined;
  let lockedNotice = "";
  if (selected && !open.some((p) => p.pro_num === selected)) {
    const p = await getProject(selected);
    if (p && c) open.unshift(p); // 수정 중인 내역의 행사는 목록에 없어도 보여 준다
    else {
      // 새로 등록하는데 고른 행사가 관리팀 승인이 끝났으면 미리 알려 준다 (다 적고 저장할 때 거절되지 않게)
      // 내가 볼 수 없는 프로젝트면 이름을 드러내지 않는다
      if (p && projectLocked(p)) lockedNotice = `${canSeeProject(me, p) ? `「${p.project_name ?? ""}」${josa(p.project_name ?? "", "은는")}` : "고른 프로젝트는"} 관리팀 승인이 끝나 법인카드 사용을 더 붙일 수 없습니다. 다른 프로젝트를 고르거나 관리팀에 문의해 주세요.`;
      selected = undefined;
    }
  }
  const mgmt = isMgmt(me);
  const teamNow = c ? c.neo_subteam : me.neo_subteam;
  // 사용한 팀 칸: 시스템 설정의 팀 목록 차례대로, 그 밖에 직원이 있는 팀과 이 내역의 지금 팀(같은 팀은 한 번만, roles.teamChoices)
  const order = allSubteamsOf(await getSettings());
  const teamOptions = teamChoices(order, [...order, ...teams, teamNow]);
  const items = c
    ? [{ reason: c.used_reason ?? "", money: String(c.used_money ?? ""), remark: c.used_remark ?? "" }]
    : Array.from({ length: 5 }, () => ({ reason: "", money: "", remark: "" }));
  const listHref = back ?? (selected ? `/cards?event_num=${selected}` : "/cards");
  return (
    <>
      {lockedNotice && <div className="flash error" role="alert">{lockedNotice}</div>}
      <ActionForm key={c ? verOf(c, CARD_VER) : "new"} action={saveCardUse} className="panel form-grid">
        <input type="hidden" name="num" value={c?.num ?? ""} />
        <input type="hidden" name="back" value={back ?? ""} />
        {c ? <input type="hidden" name="_ver" value={verOf(c, CARD_VER)} /> : <Once />}
        <CardKind defaultValue={c ? kindOf(c.gubun) : ""} fixed={!!c}>
          <label className="wide">프로젝트 *
            <ProjectPick
              name="event_num"
              defaultValue={String(selected ?? "")}
              required
              empty="관리팀 승인 전 프로젝트에서 고르기"
              options={open.map((p) => ({ value: String(p.pro_num), label: `${p.project_name} (${eventDateOf(p.project_date) || "행사일 없음"})` }))}
            />
          </label>
          <div className="wide filters">
            <CategoryPicker cate1={c1} cate2={c2} max2={100} value={c ? { cate1: c.cate1_num, cate2: c.cate2_num, cate1_name: c.cate1_name, cate2_name: c.cate2_name } : undefined} />
          </div>
        </CardKind>
        {mgmt ? (
          <label>사용한 팀 *
            <select name="neo_subteam" defaultValue={choiceOf(teamOptions, teamNow)} required>
              <option value="">선택</option>
              {teamOptions.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
        ) : (
          <label>사용한 팀<input value={teamName(teamNow)} readOnly disabled /></label>
        )}
        <label>등록자<input value={(c?.writer ?? "").trim() || me.neo_name} readOnly disabled /></label>
        <fieldset className="wide">
          <legend>사용 카드 *</legend>
          {cards.map((k) => (
            <label key={k.num} className="inline">
              <input type="radio" name="card_gbn" value={k.card_num ?? ""} defaultChecked={(c?.card_gbn ?? "") === k.card_num} required /> {k.card_name}{k.stopped ? " (사용 중지)" : ""}
            </label>
          ))}
          {!cards.length && <span className="muted">고를 수 있는 법인카드가 없습니다. 관리팀에 「보유 법인카드」 등록을 요청해 주세요.</span>}
        </fieldset>
        <label>사용일 *<DateInput name="used_date" defaultValue={toIso(c?.used_date)} required {...DATE_RANGE} /></label>
        <label>사용자 *<input name="used_name" defaultValue={c?.used_name ?? ""} required maxLength={45} /></label>
        <table className="wide entry">
          <thead><tr><th>#</th><th>업체</th><th className="n">금액</th><th>사용 내용</th></tr></thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i}>
                <td className="c">{i + 1}</td>
                <td data-l="업체"><input name="used_reason" defaultValue={it.reason} maxLength={200} required={i === 0} aria-label={`${i + 1}번 업체`} /></td>
                <td data-l="금액"><MoneyInput name="used_money" defaultValue={it.money} allowNegative required={i === 0} aria-label={`${i + 1}번 금액`} /></td>
                <td data-l="사용 내용"><input name="used_remark" defaultValue={it.remark} maxLength={1000} aria-label={`${i + 1}번 사용 내용`} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <small className="wide muted">취소·환불은 금액 앞에 - 를 붙여 적습니다(예: -50,000).{c ? "" : " 비워 둔 항목은 등록하지 않습니다."}</small>
        <div className="wide actions">
          <button className="btn primary" type="submit">{c ? "수정" : "등록"}</button>
          <Link className="btn" href={listHref}>목록</Link>
        </div>
      </ActionForm>
    </>
  );
}
