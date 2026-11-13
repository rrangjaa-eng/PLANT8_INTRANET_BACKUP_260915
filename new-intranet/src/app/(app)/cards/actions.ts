"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { all, num, str, withMsg } from "@/lib/form";
import { ALL_SUBTEAMS, TEAMS } from "@/lib/roles";
import { canDeleteCardUse, canEditCardUse, projectLocked, toInt } from "@/lib/rules";
import { deleteCardUse, getCardUse, insertCardUses, updateCardUse, type CardItem, type CardUseInput } from "@/lib/repo/cards";
import { listCards } from "@/lib/repo/masters";
import { getProject } from "@/lib/repo/projects";

/** 법인카드 사용 등록·수정 (옛 cardusedsubmit) */
export async function saveCardUse(fd: FormData) {
  const me = await requireUser();
  const cardNum = num(fd, "num");
  const back = cardNum ? `/cards/${cardNum}/edit` : "/cards/new";
  const p = await projectFor(me, num(fd, "event_num"));
  const v: CardUseInput = {
    cate1: num(fd, "cate1"),
    cate2: num(fd, "cate2"),
    cate1_text: str(fd, "cate1_text", 45),
    cate2_text: str(fd, "cate2_text", 200),
    neo_team: str(fd, "neo_team", 45),
    neo_subteam: str(fd, "neo_subteam", 45),
    card_gbn: str(fd, "card_gbn", 45),
    event_num: p.pro_num,
    event_tit: p.project_name ?? "",
    event_date: p.project_date ?? "",
    used_date: str(fd, "used_date", 20),
    writer: str(fd, "writer", 45) || me.neo_name,
    used_name: str(fd, "used_name", 45),
  };
  if (!(TEAMS as readonly string[]).includes(v.neo_team) || !(ALL_SUBTEAMS as readonly string[]).includes(v.neo_subteam))
    redirect(withMsg(back, "국·팀을 골라 주세요.", "error"));
  if (!(await listCards()).some((c) => (c.card_num ?? "") === v.card_gbn)) redirect(withMsg(back, "사용한 카드를 골라 주세요.", "error"));
  if (!v.cate1) redirect(withMsg(back, "대분류를 골라 주세요.", "error"));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.used_date)) redirect(withMsg(back, "사용일을 골라 주세요.", "error"));
  if (!v.used_name) redirect(withMsg(back, "사용자를 적어 주세요.", "error"));
  if (projectLocked(p)) redirect(withMsg(back, "관리팀 승인이 끝난 행사에는 법카 사용을 붙일 수 없습니다.", "error"));

  const reasons = all(fd, "used_reason");
  const moneys = all(fd, "used_money");
  const remarks = all(fd, "used_remark");
  const items: CardItem[] = reasons
    .map((r, i) => ({ reason: r.slice(0, 500), money: toInt(moneys[i]), remark: (remarks[i] ?? "").slice(0, 1000) }))
    .filter((it) => it.reason || it.money);
  if (!items.length) redirect(withMsg(back, "사용 내역을 한 줄 이상 적어 주세요.", "error"));
  if (items.some((it) => !it.reason || it.money <= 0)) redirect(withMsg(back, "각 줄에 사용 내용과 금액을 모두 적어 주세요.", "error"));

  if (cardNum) {
    const c = await getCardUse(cardNum);
    if (!c) redirect(withMsg("/cards", "사용 내역을 찾을 수 없습니다.", "error"));
    const old = c.event_num ? await getProject(c.event_num) : undefined;
    if (!canEditCardUse(me, c, old ?? null)) redirect(withMsg(back, "고칠 권한이 없거나 승인이 끝난 행사입니다.", "error"));
    await updateCardUse(cardNum, v, items[0]);
    redirect(withMsg("/cards", "수정했습니다."));
  }
  if (items.length > 5) redirect(withMsg(back, "한 번에 다섯 줄까지 등록할 수 있습니다.", "error"));
  await insertCardUses(v, items, me.neo_id);
  redirect(withMsg("/cards", `${items.length}건 등록했습니다. 프로젝트 실행가에도 반영됐습니다.`));
}

export async function removeCardUse(fd: FormData) {
  const me = await requireUser();
  const back = str(fd, "back", 1000) || "/cards";
  const c = await getCardUse(num(fd, "num"));
  if (!c) redirect(withMsg(back, "사용 내역을 찾을 수 없습니다.", "error"));
  const p = c.event_num ? await getProject(c.event_num) : undefined;
  if (!canDeleteCardUse(me, c, p ?? null)) redirect(withMsg(back, "등록한 사람만, 프로젝트 승인 전에만 지울 수 있습니다.", "error"));
  await deleteCardUse(c.num);
  redirect(withMsg(back, "삭제했습니다."));
}
