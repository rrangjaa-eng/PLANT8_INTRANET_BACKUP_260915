"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { all, backOf, checkLen, FormError, idOf, intOf, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { dotOf, parseYmd } from "@/lib/dates";
import { CARD_ITEM_MAX, CARD_RETURN, CARD_USER_ETC, cardUserName } from "@/lib/cardKinds";
import { MAX_CARD } from "@/lib/money";
import { isMgmt, sameName, teamName, teamOfSubteam, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf } from "@/lib/settingsRules";
import { canDeleteCardUse, canEditCardUse, projectLocked } from "@/lib/rules";
import { CARD_VER, cardUserNames, kindOf, deleteCardUse, getCardUse, insertCardUses, returnCardUse, updateCardUse, type CardItem, type CardResult, type CardUseInput } from "@/lib/repo/cards";
import { lineTitle } from "@/lib/repo/lines";
import { checkSeen } from "@/lib/fresh";
import type { Db } from "@/lib/db";
import { cateChoiceNote, stoppedCardNote } from "@/lib/repo/masters";
import { CATE1_ETC } from "@/lib/cateRules";
import { activeSubteams } from "@/lib/repo/members";
import { TEAM_GONE } from "@/lib/repo/teamGate";
import { getProject, REOPEN_NOTE } from "@/lib/repo/projects";

/** 지우려는 내역을 다른 사람이 먼저 지웠다 */
const GONE = "그사이 다른 사람이 이미 삭제한 내역입니다.";

/**
 * 카드 사용에 딸린 견적 항목이 생기거나 빠지거나 금액이 바뀐 것을 견적 항목의 변경 기록으로도 남긴다(같은 트랜잭션 conn).
 * 예전엔 카드 쪽 기록만 있어, 그 프로젝트의 변경 기록에서는 실행가가 왜 달라졌는지 찾을 수 없었다.
 */
async function auditLines(me: Member, r: Pick<CardResult, "was" | "now">, conn: Db) {
  const at = (list: CardResult["was"], l: CardResult["was"][number]) => list.find((x) => x.num === l.num && x.pro_num === l.pro_num);
  for (const l of r.was) {
    const neo = at(r.now, l);
    if (!neo) await audit(me, { kind: "line", action: "삭제", num: l.num, pro: l.pro_num, title: lineTitle(l), before: l, note: "법인카드 사용과 함께 빠짐" }, conn);
    else if (Number(neo.quo_execute) !== Number(l.quo_execute)) await audit(me, { kind: "line", action: "수정", num: l.num, pro: l.pro_num, title: lineTitle(l), before: l, after: neo, note: "법인카드 사용과 함께 바뀜" }, conn);
  }
  for (const l of r.now)
    if (!at(r.was, l)) await audit(me, { kind: "line", action: "추가", num: l.num, pro: l.pro_num, title: lineTitle(l), after: l, note: "법인카드 사용과 함께 생김" }, conn);
}

/** 법인카드 사용 등록·수정 (옛 cardusedsubmit) */
export async function saveCardUse(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const cardNum = num(fd, "num");
    // 저장한 뒤에는 보던 목록(검색 조건·쪽)으로 그대로 돌아간다
    const back = backOf(fd, "/cards");
    // 두 번째 전송인지 가장 먼저 본다: 첫 전송 뒤 프로젝트가 다른 팀으로 넘어갔거나 카드·분류가 사용 중지됐어도 등록된 것은 등록됐다고 알린다
    if (!cardNum && !(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다. 저장이 두 번 전송되어 한 번만 등록했습니다."));
    const c = cardNum ? await getCardUse(cardNum) : undefined;
    if (cardNum && !c) redirect(withMsg(back, "그사이 다른 사람이 이미 삭제한 내역입니다.", "error"));
    // 고칠 수 있는지를 적은 값보다 먼저 본다: 그사이 승인된 내역에 「금액을 적어 주세요」라고 하면 고쳐도 저장되지 않는 칸을 고치게 된다(4차 검토 7)
    if (c && !canEditCardUse(me, c, (c.event_num ? await getProject(c.event_num) : undefined) ?? null))
      throw new FormError("등록자는 프로젝트 승인요청 전까지, 관리팀·대표는 관리팀 승인 전까지 고칠 수 있습니다.");
    // 그사이 남이 고쳤는지도 적은 값보다 먼저 본다: 옛 화면의 값(그새 중지된 카드 등)으로 거절하면 남이 고친 것을 모른다(5차 검토 80). 저장할 때 잠근 뒤 다시 본다
    if (c) checkSeen(str(fd, "_ver", 40), c, CARD_VER);
    // 구분: 새로 쓸 때는 고른 값, 고칠 때는 처음 등록한 구분 그대로 (구분을 바꾸면 행사 실행가에 붙은 줄이 어긋난다)
    const rawKind = str(fd, "gubun", 45);
    if (!c && rawKind && kindOf(rawKind) !== rawKind) throw new FormError("구분을 다시 골라 주세요.");
    const gubun = c ? kindOf(c.gubun) : rawKind;
    const general = gubun !== "";
    const eventNum = general ? 0 : num(fd, "event_num");
    if (!general && !eventNum) throw new FormError("프로젝트를 골라 주세요.");
    const p = general ? null : await projectFor(me, eventNum);

    // 팀: 경영관리만 고를 수 있고, 다른 사람은 자기 팀으로 고정
    let subteam: string;
    if (isMgmt(me)) {
      subteam = teamName(str(fd, "neo_subteam", 45));
      // 고를 수 있는 팀: 시스템 설정의 팀 목록과 지금 직원이 있는 팀 (고치는 내역의 지금 팀은 목록에서 빠졌어도 그대로 둘 수 있다).
      // 고르는 칸(CardForm teamChoices)과 같은 규칙: 같은 팀(sameName)이면 받는다
      const allowed = [...(await activeSubteams()), ...allSubteamsOf(await getSettings()), c?.neo_subteam];
      if (!subteam) throw new FormError("사용한 팀을 골라 주세요.");
      if (!allowed.some((t) => sameName(t, subteam))) throw new FormError(TEAM_GONE); // 골랐는데 목록에 없으면 그사이 없어진 팀이다
    } else {
      // 고칠 때는 처음 적힌 팀 그대로, 새로 쓸 때는 내 팀
      subteam = teamName(c ? c.neo_subteam : me.neo_subteam);
    }
    // 국은 늘 팀에서 계산해 적는다. 옛 국 칸 값은 이어 쓰지 않는다
    const team = teamOfSubteam(subteam);

    const cardGbn = str(fd, "card_gbn", 45);
    // 사용 중지한 카드는 새로 고를 수 없다. 이미 그 카드로 등록된 내역을 고칠 때만 그대로 둘 수 있다(고르는 칸과 같은 pickableCards 규칙)
    const cardNote = cardGbn ? await stoppedCardNote(cardGbn, c?.card_gbn) : "사용한 카드를 골라 주세요.";
    if (cardNote) throw new FormError(cardNote);
    const cate1 = general ? 0 : idOf(fd.get("cate1"));
    if (!general && !cate1) throw new FormError("대분류를 골라 주세요.");
    const cate1Text = general ? "" : text(fd, "cate1_text", 45, "대분류 이름");
    if (cate1 === CATE1_ETC && !cate1Text) throw new FormError("대분류 '기타'는 대분류 이름을 직접 적어 주세요.");
    // 없어졌거나 짝이 안 맞거나 사용 중지한 분류는 새로 고를 수 없다(견적 줄과 같은 cateChoiceNote 규칙). 이미 그 분류로 등록된 내역을 고칠 때만 그대로 둘 수 있다.
    const stopNote = general ? "" : await cateChoiceNote(cate1, idOf(fd.get("cate2")), { cate1: c?.cate1_num, cate2: c?.cate2_num });
    if (stopNote) throw new FormError(stopNote);
    const v: CardUseInput = {
      gubun,
      cate1,
      cate2: general ? 0 : idOf(fd.get("cate2")),
      cate1_text: cate1Text,
      cate2_text: general ? "" : text(fd, "cate2_text", 100, "소분류 이름"),
      neo_team: team,
      neo_subteam: subteam,
      card_gbn: cardGbn,
      event_num: p ? p.pro_num : null,
      // 등록자는 실제로 등록자 이름이다 (예전엔 아무 이름이나 적을 수 있었다). 고칠 때는 비어 있어도 그대로 둔다(고친 사람이 등록자가 되지 않게)
      writer: c ? c.writer ?? "" : me.neo_name,
    };

    // 영수증마다 한 줄: 칸 이름이 같은 값들을 차례로 묶는다 (CardItems)
    const col = (k: string) => all(fd, k);
    const reasons = col("used_reason"), moneys = col("used_money"), remarks = col("used_remark");
    const dates = col("used_date"), picks = col("used_name"), typed = col("used_name_text");
    // 칸 수가 어긋나면 다른 줄의 금액·사용자가 섞인다
    if ([moneys, remarks, dates, picks, typed].some((a) => a.length !== reasons.length) || (c && reasons.length !== 1))
      throw new FormError("사용 내역의 입력 칸이 어긋났습니다. 화면을 새로 불러온 뒤 다시 적어 주세요.");
    const names = await cardUserNames();
    const items: CardItem[] = [];
    reasons.forEach((r, i) => {
      const m = moneys[i] ?? "", k = remarks[i] ?? "";
      if (!r && !m && !k) return;
      const where = reasons.length > 1 ? `${i + 1}번째 항목: ` : "";
      const used = parseYmd(dates[i] ?? "");
      if (!used) throw new FormError(`${where}사용일을 달력에서 골라 주세요.`);
      const usedName = checkLen(cardUserName(picks[i] ?? "", typed[i] ?? "", names), 45, `${where}사용자`);
      if (!usedName) throw new FormError(picks[i] === CARD_USER_ETC ? `${where}외부 사람의 이름을 적어 주세요.` : `${where}사용자를 직원 목록에서 고르거나 「${CARD_USER_ETC}」를 골라 이름을 적어 주세요.`);
      if (!r) throw new FormError(`${where}업체를 적어 주세요.`);
      if (!m) throw new FormError(`${where}금액을 적어 주세요.`);
      // 취소·환불은 음수(-)로 적는다
      const money = intOf(m, `${where}금액`, { min: -MAX_CARD, max: MAX_CARD });
      if (money === 0) throw new FormError(`${where}금액이 0입니다. 쓴 금액을 적어 주세요. 취소·환불은 -50,000처럼 앞에 - 를 붙입니다.`);
      items.push({ used_date: dotOf(used), used_name: usedName, reason: checkLen(r, 200, `${where}업체`), money, remark: checkLen(k, 1000, `${where}사용 내용`) });
    });
    if (!items.length) throw new FormError("사용 내역을 한 건 이상 적어 주세요.");
    let note = "";

    if (c) {
      if (p && c.event_num !== p.pro_num && projectLocked(p)) throw new FormError("관리팀 승인이 끝난 프로젝트로는 옮길 수 없습니다.");
      // 변경 기록은 저장과 같은 트랜잭션에서, 저장한 바로 그 모습으로(동시-16: 예전엔 트랜잭션 밖에서 다시 읽어 그사이 남이 고친 값이 적힐 수 있었다)
      await updateCardUse(c.num, str(fd, "_ver", 40), v, items[0], me, async (conn, before, r) => {
        note = r.reopened ? REOPEN_NOTE : "";
        await auditLines(me, r, conn);
        await audit(me, { kind: "card", action: "수정", num: c.num, pro: p?.pro_num, title: `${v.card_gbn} · ${items[0].reason}`, before, after: await getCardUse(c.num, conn) }, conn);
      });
      redirect(withMsg(back, (p ? "수정했습니다. 프로젝트 실행가에도 반영됐습니다." : "수정했습니다.") + note));
    }
    if (p && projectLocked(p)) throw new FormError("관리팀 승인이 끝난 프로젝트에는 법인카드 사용을 붙일 수 없습니다. 다른 프로젝트를 고르거나 관리팀에 문의해 주세요.");
    if (items.length > CARD_ITEM_MAX) throw new FormError(`한 번에 ${CARD_ITEM_MAX}건까지 등록할 수 있습니다.`);
    let said = "";
    await insertCardUses(v, items, me, async (conn, ids, r) => {
      await auditLines(me, r, conn);
      for (const id of ids) {
        const neo = await getCardUse(id, conn);
        await audit(me, { kind: "card", action: "추가", num: id, pro: p?.pro_num, title: `${v.card_gbn} · ${neo?.used_reason ?? ""}`, after: neo, note: general ? gubun : undefined }, conn);
      }
      said = keepResult((p ? `「${p.project_name ?? ""}」에 ${items.length}건 등록했습니다. 프로젝트 실행가에도 반영됐습니다.` : `${gubun} ${items.length}건 등록했습니다.`) + (r.reopened ? REOPEN_NOTE : ""), back);
    });
    redirect(withMsg(back, said));
  }, "/cards");
}

export async function removeCardUse(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = backOf(fd, "/cards");
    const c = await getCardUse(num(fd, "num"));
    if (!c) redirect(withMsg(back, GONE));
    const p = c.event_num ? await getProject(c.event_num) : undefined;
    if (!canDeleteCardUse(me, c, p ?? null)) throw new FormError("등록자는 프로젝트 승인요청 전까지, 관리팀·대표는 관리팀 승인 전까지 지울 수 있습니다.");
    let note = "", cut = false;
    // 변경 기록은 지우기와 같은 트랜잭션에서, 지운 바로 그 모습으로
    const done = await deleteCardUse(c.num, str(fd, "_ver", 40), me, async (conn, before, r) => {
      note = r.reopened ? REOPEN_NOTE : "";
      cut = r.was.length > 0;
      await auditLines(me, r, conn);
      // 돌아온 내역이면 누가 언제 어느 프로젝트에서 돌려보냈는지도 남긴다: 그 표시는 내역과 함께 지워져 다시 볼 수 없다
      const from = r.returned && `「${CARD_RETURN}」으로 돌아온 내역 (프로젝트 ${r.returned.pro_num}, ${r.returned.returned_by}, ${r.returned.returned_at})`;
      await audit(me, { kind: "card", action: "삭제", num: before.num, pro: before.event_num, title: `${before.card_gbn ?? ""} · ${before.used_reason ?? ""}`, before, note: from }, conn);
    });
    if (!done) redirect(withMsg(back, GONE));
    redirect(withMsg(back, (cut ? "삭제했습니다. 프로젝트 실행가에서도 뺐습니다." : "삭제했습니다.") + note));
  }, "/cards");
}

/** 「내 행사 아님」: 프로젝트 등록자가 자기 프로젝트에 잘못 붙은 법인카드 사용을 떼어 등록한 사람에게 돌려보낸다 */
export async function returnCard(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = backOf(fd, "/cards");
    // 같은 전송이 늦게 다시 오면, 그사이 등록자가 이 프로젝트에 다시 붙인 내역을 또 빼지 않게 한 번만 받는다
    if (!(await firstTime(fd, { single: true }))) redirect(withMsg(back, "이미 프로젝트에서 뺐습니다."));
    const pro = num(fd, "pro_num");
    let said = "";
    await returnCardUse(num(fd, "num"), pro, me, async (conn, before, r) => {
      await auditLines(me, r, conn);
      await audit(me, { kind: "card", action: CARD_RETURN, num: before.num, pro, title: `${before.card_gbn ?? ""} · ${before.used_reason ?? ""}`, before, after: await getCardUse(before.num, conn) }, conn);
      const to = r.received ? `프로젝트에서 빼고 ${before.writer || "등록자"}님에게 돌려보냈습니다.` : "프로젝트에서 뺐습니다. 등록자가 지금은 이 내역을 볼 수 없어 관리팀이 프로젝트를 다시 골라야 합니다.";
      said = keepResult(`${to}${r.was.length ? " 프로젝트 실행가에서도 뺐습니다." : ""}${r.reopened ? REOPEN_NOTE : ""}`, back);
    });
    redirect(withMsg(back, said));
  }, "/cards");
}
