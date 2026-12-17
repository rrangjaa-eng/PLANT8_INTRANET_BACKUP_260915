"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { all, checkLen, FormError, idOf, INT_MAX, intOf, num, safePath, str, text, withMsg } from "@/lib/form";
import { checkVer, firstTime, run } from "@/lib/action";
import { dotOf, eventDateOf, parseYmd } from "@/lib/dates";
import { isMgmt, teamOfSubteam } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf } from "@/lib/settingsRules";
import { canDeleteCardUse, canEditCardUse, projectLocked } from "@/lib/rules";
import { CARD_VER, kindOf, deleteCardUse, getCardUse, insertCardUses, updateCardUse, type CardItem, type CardUseInput } from "@/lib/repo/cards";
import { listCards, stoppedCateNote } from "@/lib/repo/masters";
import { CATE1_ETC } from "@/lib/cateRules";
import { activeSubteams } from "@/lib/repo/members";
import { getProject } from "@/lib/repo/projects";
import { josa } from "@/lib/josa";

/** 법인카드 사용 등록·수정 (옛 cardusedsubmit) */
export async function saveCardUse(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const cardNum = num(fd, "num");
    const c = cardNum ? await getCardUse(cardNum) : undefined;
    if (cardNum && !c) redirect(withMsg("/cards", "사용 내역이 이미 삭제되었습니다.", "error"));
    // 구분: 새로 쓸 때는 고른 값, 고칠 때는 처음 등록한 구분 그대로 (구분을 바꾸면 행사 실행가에 붙은 줄이 어긋난다)
    const rawKind = str(fd, "gubun", 45);
    if (!c && rawKind && kindOf(rawKind) !== rawKind) throw new FormError("구분을 다시 골라 주세요.");
    const gubun = c ? kindOf(c.gubun) : rawKind;
    const general = gubun !== "";
    const eventNum = general ? 0 : num(fd, "event_num");
    if (!general && !eventNum) throw new FormError("행사(프로젝트)를 골라 주세요.");
    const p = general ? null : await projectFor(me, eventNum);

    // 팀: 경영관리만 고를 수 있고, 다른 사람은 자기 팀으로 고정
    let team: string, subteam: string;
    if (isMgmt(me)) {
      subteam = str(fd, "neo_subteam", 45);
      // 고를 수 있는 팀: 시스템 설정의 팀 목록과 지금 직원이 있는 팀 (고치는 내역의 지금 팀은 목록에서 빠졌어도 그대로 둘 수 있다)
      const allowed = new Set<string>([...(await activeSubteams()), ...allSubteamsOf(await getSettings()), c?.neo_subteam ?? ""]);
      if (!subteam || !allowed.has(subteam)) throw new FormError("사용한 팀을 골라 주세요.");
      team = c && (c.neo_subteam ?? "") === subteam && c.neo_team ? c.neo_team : teamOfSubteam(subteam);
    } else {
      team = c?.neo_team ?? me.neo_team ?? "";
      subteam = c?.neo_subteam ?? me.neo_subteam ?? "";
    }

    const cardGbn = str(fd, "card_gbn", 45);
    const picked = cardGbn ? (await listCards()).filter((k) => (k.card_num ?? "") === cardGbn) : [];
    if (!picked.length) throw new FormError("사용한 카드를 골라 주세요.");
    // 사용 중지한 카드는 새로 고를 수 없다. 이미 그 카드로 등록된 내역을 고칠 때만 그대로 둘 수 있다.
    if (picked.every((k) => k.stopped) && (c?.card_gbn ?? "") !== cardGbn) throw new FormError(`「${picked[0].card_name ?? cardGbn}」${josa(String(picked[0].card_name ?? cardGbn), "은는")} 사용 중지한 카드입니다. 다른 카드를 골라 주세요.`);
    const cate1 = general ? 0 : idOf(fd.get("cate1"));
    if (!general && !cate1) throw new FormError("대분류를 골라 주세요.");
    const cate1Text = general ? "" : text(fd, "cate1_text", 45, "대분류 이름");
    if (cate1 === CATE1_ETC && !cate1Text) throw new FormError("대분류 '기타'는 대분류 이름을 직접 적어 주세요.");
    // 사용 중지한 분류는 새로 고를 수 없다. 이미 그 분류로 등록된 내역을 고칠 때만 그대로 둘 수 있다.
    const stopNote = general ? "" : await stoppedCateNote(cate1, idOf(fd.get("cate2")), { cate1: c?.cate1_num, cate2: c?.cate2_num });
    if (stopNote) throw new FormError(stopNote);
    const used = parseYmd(str(fd, "used_date", 20));
    if (!used) throw new FormError("사용일을 달력에서 골라 주세요.");
    const usedName = text(fd, "used_name", 45, "사용자");
    if (!usedName) throw new FormError("사용자를 적어 주세요.");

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
      event_tit: p ? (p.project_name ?? "").slice(0, 200) : "",
      // 행사일 칸은 10자라 시작일만 넣는다 (옛 자료와 같은 형식). 기간 전체를 넣으면 저장이 거부된다.
      event_date: p ? eventDateOf(p.project_date) : "",
      used_date: dotOf(used),
      // 등록자는 실제로 등록한 사람 이름이다 (예전엔 아무 이름이나 적을 수 있었다). 고칠 때는 처음 등록한 사람 이름을 그대로 둔다
      writer: (c?.writer ?? "").trim() || me.neo_name,
      used_name: usedName,
    };

    const reasons = all(fd, "used_reason");
    const moneys = all(fd, "used_money");
    const remarks = all(fd, "used_remark");
    const items: CardItem[] = [];
    reasons.forEach((r, i) => {
      const m = moneys[i] ?? "", k = remarks[i] ?? "";
      if (!r && !m && !k) return;
      const where = reasons.length > 1 ? `${i + 1}번째 줄: ` : "";
      if (!r) throw new FormError(`${where}업체를 적어 주세요.`);
      if (!m) throw new FormError(`${where}금액을 적어 주세요.`);
      // 취소·환불은 음수(-)로 적는다
      const money = intOf(m, `${where}금액`, { min: -INT_MAX, max: INT_MAX });
      if (money === 0) throw new FormError(`${where}금액이 0입니다. 쓴 금액을 적어 주세요. 취소·환불은 -50,000처럼 앞에 - 를 붙입니다.`);
      items.push({ reason: checkLen(r, 200, `${where}업체`), money, remark: checkLen(k, 1000, `${where}사용 내용`) });
    });
    if (!items.length) throw new FormError("사용 내역을 한 줄 이상 적어 주세요.");

    if (c) {
      const old = c.event_num ? await getProject(c.event_num) : undefined;
      if (!canEditCardUse(me, c, old ?? null)) throw new FormError("등록한 사람은 프로젝트 승인요청 전까지, 관리팀·대표는 관리팀 승인 전까지 고칠 수 있습니다.");
      if (p && c.event_num !== p.pro_num && projectLocked(p)) throw new FormError("관리팀 승인이 끝난 행사로는 옮길 수 없습니다.");
      checkVer(fd, c, CARD_VER);
      await updateCardUse(c.num, v, items[0], me);
      await audit(me, { kind: "card", action: "수정", num: c.num, pro: p?.pro_num, title: `${v.card_gbn} · ${items[0].reason}`, before: c, after: await getCardUse(c.num) });
      redirect(withMsg(safePath(str(fd, "back", 1000), "/cards"), p ? "수정했습니다. 프로젝트 실행가에도 반영됐습니다." : "수정했습니다."));
    }
    if (!p) {
      if (items.length > 5) throw new FormError("한 번에 다섯 줄까지 등록할 수 있습니다.");
      const glist = `/cards?kind=${encodeURIComponent(gubun)}`;
      if (!(await firstTime(fd))) redirect(withMsg(glist, "이미 등록되었습니다. 저장이 두 번 전송되어 한 번만 등록했습니다."));
      for (const id of await insertCardUses(v, items, me.neo_id)) {
        const neo = await getCardUse(id);
        await audit(me, { kind: "card", action: "추가", num: id, title: `${v.card_gbn} · ${neo?.used_reason ?? ""}`, after: neo, note: gubun });
      }
      redirect(withMsg(glist, `${gubun} ${items.length}건 등록했습니다. (이 구분만 보는 중)`));
    }
    if (projectLocked(p)) throw new FormError("관리팀 승인이 끝난 행사에는 법카 사용을 붙일 수 없습니다. 다른 행사를 고르거나 관리팀에 문의해 주세요.");
    if (items.length > 5) throw new FormError("한 번에 다섯 줄까지 등록할 수 있습니다.");
    const list = `/cards?event_num=${p.pro_num}`;
    if (!(await firstTime(fd))) redirect(withMsg(list, "이미 등록되었습니다. 저장이 두 번 전송되어 한 번만 등록했습니다."));
    const ids = await insertCardUses(v, items, me.neo_id);
    for (const id of ids) {
      const neo = await getCardUse(id);
      await audit(me, { kind: "card", action: "추가", num: id, pro: p.pro_num, title: `${v.card_gbn} · ${neo?.used_reason ?? ""}`, after: neo });
    }
    redirect(withMsg(list, `${items.length}건 등록했습니다. 프로젝트 실행가에도 반영됐습니다. (이 행사에 등록된 내역만 보는 중)`));
  }, "/cards");
}

export async function removeCardUse(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = safePath(str(fd, "back", 1000), "/cards");
    const c = await getCardUse(num(fd, "num"));
    if (!c) redirect(withMsg(back, "이미 삭제된 내역입니다."));
    const p = c.event_num ? await getProject(c.event_num) : undefined;
    if (!canDeleteCardUse(me, c, p ?? null)) throw new FormError("등록한 사람은 프로젝트 승인요청 전까지, 관리팀·대표는 관리팀 승인 전까지 지울 수 있습니다.");
    await deleteCardUse(c.num, me);
    await audit(me, { kind: "card", action: "삭제", num: c.num, pro: c.event_num, title: `${c.card_gbn ?? ""} · ${c.used_reason ?? ""}`, before: c });
    redirect(withMsg(back, c.event_num ? "삭제했습니다. 프로젝트 실행가에서도 뺐습니다." : "삭제했습니다."));
  }, "/cards");
}
