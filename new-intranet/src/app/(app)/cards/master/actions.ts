"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireMgmt } from "@/lib/session";
import { cardByNumber, cardUseCount, deleteCard, getCard, insertCard, updateCard } from "@/lib/repo/masters";
import { backTo, FormError, num, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";

export async function saveCard(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/cards/master");
    const me = await requireMgmt();
    const id = num(fd, "num");
    const name = text(fd, "card_name", 45, "카드명");
    const cardNum = text(fd, "card_num", 45, "카드번호");
    if (!name || !cardNum) throw new FormError("카드명과 카드번호를 입력해 주세요.");
    const dup = await cardByNumber(cardNum);
    if (dup && dup.num !== id) throw new FormError(`카드번호 「${cardNum}」는 이미 「${dup.card_name ?? ""}」로 등록되어 있습니다.`);
    if (id) {
      const cur = await getCard(id);
      if (!cur) redirect(withMsg(back, "이미 삭제된 카드입니다.", "error"));
      const moved = await updateCard(id, name, cardNum);
      await audit(me, { kind: "cardMaster", action: "수정", num: id, title: name, before: cur, after: await getCard(id), note: moved ? `사용 내역 ${moved}건의 카드번호도 함께 바꿈` : undefined });
      redirect(withMsg(back, moved ? `저장했습니다. 이 카드의 사용 내역 ${moved}건도 새 번호로 바꿨습니다.` : "저장했습니다."));
    }
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    const made = await insertCard(name, cardNum);
    await audit(me, { kind: "cardMaster", action: "추가", num: made.insertId, title: name, after: { card_name: name, card_num: cardNum } });
    redirect(withMsg(back, "등록했습니다."));
  }, "/cards/master");
}

export async function removeCard(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/cards/master");
    const me = await requireMgmt();
    const c = await getCard(num(fd, "num"));
    if (!c) redirect(withMsg(back, "이미 삭제된 카드입니다."));
    const used = c.card_num ? await cardUseCount(c.card_num) : 0;
    if (used) throw new FormError(`「${c.card_name ?? ""}」는 사용 내역 ${used}건에 쓰이고 있어 삭제할 수 없습니다. 더 쓰지 않는 카드면 카드명 뒤에 (해지)라고 적어 두세요.`);
    await deleteCard(c.num);
    await audit(me, { kind: "cardMaster", action: "삭제", num: c.num, title: c.card_name ?? "", before: c });
    redirect(withMsg(back, "삭제했습니다."));
  }, "/cards/master");
}
