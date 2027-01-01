import { josa } from "@/lib/josa";
import Link from "next/link";
import { canSeeProject, choiceOf, isMgmt, teamChoices, teamName, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf } from "@/lib/settingsRules";
import { lockedProject, projectLocked } from "@/lib/rules";
import { CARD_VER, type CardUse } from "@/lib/repo/cards";
import { pickableCards, pickableCates } from "@/lib/repo/masters";
import { activeSubteams } from "@/lib/repo/members";
import { ProjectPick } from "@/components/ProjectPick";
import { openProjectsFor, getProject } from "@/lib/repo/projects";
import { eventDateOf, toIso } from "@/lib/dates";
import { newOnce, verOf } from "@/lib/action";
import { CategoryPicker } from "@/components/CategoryPicker";
import { CardKind } from "@/components/CardKind";
import { cardUserNames, getCardReturn, kindOf, lastCardOf } from "@/lib/repo/cards";
import { CARD_RETURN, cardUserPick } from "@/lib/cardKinds";
import { tidyAmount } from "@/lib/money";
import { CardItems, type CardRowVals } from "./CardItems";
import { CardPick } from "./CardPick";
import { Once } from "@/components/Once";
import { CardSave } from "./CardSave";
import { reopening } from "./reopens";
import { saveCardUse } from "./actions";
import { ActionForm } from "@/components/ActionForm";
import { FieldName } from "@/components/FieldName";
import { FirstFocus } from "@/components/FirstFocus";

/**
 * 법인카드 사용 등록·수정 양식 (옛 CardUsedwrite). 새로 쓸 때는 영수증 여러 장을 한 번에. back: 저장하고 돌아갈(보던) 목록
 * like: 「등록하고 이어서」로 방금 등록한 내역. 구분·프로젝트·대분류·팀·카드·사용일·사용자를 이어 받고 소분류·업체·금액·사용 내용은 비운다
 */
export async function CardForm({ me, c, eventNum, like, back }: { me: Member; c?: CardUse; eventNum?: number; like?: CardUse; back: string }) {
  // 사용 중지한 분류·카드는 고를 수 없다. 수정 중인 내역에 이미 적힌 것만 그대로 둘 수 있게 보여 준다(저장 검사와 같은 함수).
  const [cards, { c1, c2 }, open, teams, names, lastCard, returned] = await Promise.all([
    pickableCards(c?.card_gbn), pickableCates({ cate1: c?.cate1_num, cate2: c?.cate2_num }), openProjectsFor(me), activeSubteams(),
    cardUserNames(), c ? null : lastCardOf(me.neo_id), c ? getCardReturn(c.num) : undefined,
  ]);
  let selected = c?.event_num ?? like?.event_num ?? eventNum ?? undefined;
  let lockedNotice = "";
  if (selected && !open.some((p) => p.pro_num === selected)) {
    const p = await getProject(selected);
    if (p && c) open.unshift(p); // 수정 중인 내역의 행사는 목록에 없어도 보여 준다
    else {
      // 새로 등록하는데 고른 행사가 잠겼으면 미리 알려 준다 (다 적고 저장할 때 거절되지 않게)
      // 내가 볼 수 없는 프로젝트면 이름을 드러내지 않는다
      if (p && projectLocked(p)) lockedNotice = `${canSeeProject(me, p) ? `「${p.project_name ?? ""}」${josa(p.project_name ?? "", "은는")}` : "선택한 프로젝트는"} ${lockedProject(p)}라 법인카드 사용을 추가로 등록할 수 없습니다. 다른 프로젝트를 선택하거나 관리팀에 문의해 주세요.`;
      selected = undefined;
    }
  }
  const mgmt = isMgmt(me);
  const off = mgmt ? [] : await reopening(me, open.map((p) => p.pro_num));
  const teamNow = (c ?? like ?? me).neo_subteam;
  // 사용한 팀 칸: 시스템 설정의 팀 목록 차례대로, 그 밖에 직원이 있는 팀과 이 내역의 지금 팀(같은 팀은 한 번만, roles.teamChoices)
  const order = allSubteamsOf(await getSettings());
  const teamOptions = teamChoices(order, [...order, ...teams, teamNow]);
  // 새로 적을 때는 내 이름과 지난번에 쓴 카드를 미리 골라 둔다(고치면 그만). 그 카드가 사용 중지됐으면 고르지 않은 채로 둔다
  const first: CardRowVals = c
    ? { date: toIso(c.used_date) || "", ...cardUserPick(c.used_name, names), reason: c.used_reason ?? "", money: tidyAmount(String(c.used_money ?? "").split(".")[0], true), remark: c.used_remark ?? "" }
    : { date: (like && toIso(like.used_date)) || "", ...cardUserPick(like?.used_name ?? me.neo_name, names), reason: "", money: "", remark: "" };
  const cardNow = ((c ?? like)?.card_gbn ?? lastCard ?? "").trim();
  const cardChoices = cards.map((k) => ({ value: (k.card_num ?? "").trim(), label: `${k.card_name ?? ""}${k.stopped ? " (사용 중지)" : ""}` }));
  // 고치는 내역의 카드가 「보유 법인카드」에 없어도(지워졌거나 번호가 바뀜) 저장된 카드를 보여 준다. 없으면 아무것도 고르지 않은 것처럼 보여 다른 카드로 바꾸게 된다
  if (c && cardNow && !cardChoices.some((k) => k.value === cardNow)) cardChoices.push({ value: cardNow, label: `${cardNow} (보유 법인카드에 없음)` });
  return (
    <>
      {lockedNotice && <div className="flash error" role="alert">{lockedNotice}</div>}
      {returned && (
        <div className="flash" role="status">
          {returned.returned_by}님이 「{c?.event_tit}」 프로젝트에서 「{CARD_RETURN}」으로 반환한 내역입니다. 맞는 프로젝트를 선택해 「수정」을 눌러 주세요. 프로젝트와 관련 없는 사용이면 이 내역을 삭제하고 일반관리비·접대비로 새로 등록해 주세요.
        </div>
      )}
      {/* data-keep: 새로 쓰는 양식은 어느 프로젝트에서 연 것인지까지 같아야 적던 것을 다시 채운다 */}
      <ActionForm data-keep={c ? undefined : `card-new:${eventNum ?? ""}`} ver={c ? verOf(c, CARD_VER) : undefined} action={saveCardUse} className="panel form-grid">
        <input type="hidden" name="num" value={c?.num ?? ""} />
        <input type="hidden" name="back" value={back} />
        {!c && <Once />}
        {!c && <FirstFocus on={like && "cate2"} />}
        <CardKind defaultValue={kindOf((c ?? like)?.gubun)} fixed={!!c}>
          <label className="wide"><FieldName req>프로젝트</FieldName>
            <ProjectPick
              name="event_num"
              defaultValue={String(selected ?? "")}
              required
              empty="승인이 끝나지 않은 프로젝트에서 선택"
              options={open.map((p) => ({ value: String(p.pro_num), label: `${p.project_name} (${eventDateOf(p.project_date) || "행사일 없음"})` }))}
            />
          </label>
          <div className="wide filters">
            <CategoryPicker cate1={c1} cate2={c2} max2={100} value={c ? { cate1: c.cate1_num, cate2: c.cate2_num, cate1_name: c.cate1_name, cate2_name: c.cate2_name } : like && { cate1: like.cate1_num, cate2: null, cate1_name: like.cate1_name, cate2_name: null }} />
          </div>
        </CardKind>
        {mgmt ? (
          <label><FieldName req>사용한 팀</FieldName>
            <select name="neo_subteam" defaultValue={choiceOf(teamOptions, teamNow)} required>
              <option value="">선택</option>
              {teamOptions.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
        ) : (
          <label>사용한 팀<input value={teamName(teamNow)} readOnly disabled /></label>
        )}
        <label>등록자<input value={c ? (c.writer ?? "").trim() || "(미입력)" : me.neo_name} readOnly disabled /></label>
        {/* 사용 카드부터 「항목 추가」까지 하늘색 칸 하나(사용자 결정 12-30 23:56) */}
        <div className="wide card-use">
          <CardPick cards={cardChoices} now={cardNow} add={!c} />
          <CardItems first={first} names={names} once={c ? undefined : newOnce()} oldDate={first.date ? "" : (c?.used_date ?? "").trim()} />
        </div>
        <small className="wide muted">취소·환불은 금액 앞에 - 를 붙여 입력합니다(예: -50,000).</small>
        <div className="wide actions">
          <CardSave off={off} was={c && { event: Number(c.event_num ?? 0), money: first.money }} />
          <Link className="btn" href={back}>목록</Link>
        </div>
      </ActionForm>
    </>
  );
}
