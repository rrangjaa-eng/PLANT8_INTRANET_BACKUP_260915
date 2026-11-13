"use server";
import { redirect } from "next/navigation";
import { requireMgmt } from "@/lib/session";
import { deleteCard, insertCard, updateCard } from "@/lib/repo/masters";
import { num, str, withMsg } from "@/lib/form";

export async function saveCard(fd: FormData) {
  await requireMgmt();
  const id = num(fd, "num");
  const name = str(fd, "card_name", 45);
  const cardNum = str(fd, "card_num", 45);
  if (!name || !cardNum) redirect(withMsg("/cards/master", "카드명과 카드번호를 입력해 주세요.", "error"));
  if (id) await updateCard(id, name, cardNum);
  else await insertCard(name, cardNum);
  redirect(withMsg("/cards/master", "저장했습니다."));
}

export async function removeCard(fd: FormData) {
  await requireMgmt();
  await deleteCard(num(fd, "num"));
  redirect(withMsg("/cards/master", "삭제했습니다."));
}
