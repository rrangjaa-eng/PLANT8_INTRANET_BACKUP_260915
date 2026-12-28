"use server";
import { checkDelete } from "@/lib/fresh";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireMgmt } from "@/lib/session";
import { CARD_MASTER_VER, cardNumberTaken, cardUseCount, deleteCard, getCard, insertCard, setCardOff, updateCard } from "@/lib/repo/masters";
import { backTo, FormError, num, text, withMsg, str } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { josa } from "@/lib/josa";

export async function saveCard(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/cards/master");
    const me = await requireMgmt();
    const id = num(fd, "num");
    const name = text(fd, "card_name", 45, "카드명");
    const cardNum = text(fd, "card_num", 45, "카드번호");
    if (!name || !cardNum) throw new FormError("카드명과 카드번호를 입력해 주세요.");
    // 카드번호는 뒤 4자리 숫자. 예전부터 다른 모양으로 등록된 카드는 번호를 고치지 않으면 그대로 저장된다
    const was = id ? ((await getCard(id))?.card_num ?? "").trim() : "";
    if (cardNum !== was && !/^\d{4}$/.test(cardNum)) throw new FormError("카드번호는 뒤 4자리 숫자만 적어 주세요. (예: 5860)");
    // 겹침 검사는 repo 의 한 함수 (저장할 때 잠금 안에서 한 번 더 본다)
    const taken = await cardNumberTaken(cardNum, id);
    if (taken) throw new FormError(taken);
    if (id) {
      const cur = await getCard(id);
      if (!cur) redirect(withMsg(back, "이미 삭제된 카드입니다.", "error"));
      const { moved, locked } = await updateCard(id, name, cardNum);
      const kept = locked ? ` 관리팀·대표 승인이 끝난 프로젝트의 사용 내역·견적 법인카드 항목 ${locked}건은 예전 번호 그대로 두었습니다.` : "";
      await audit(me, { kind: "cardMaster", action: "수정", num: id, title: name, before: cur, after: await getCard(id), note: moved || locked ? `사용 내역·견적 법인카드 항목 ${moved}건의 카드번호도 함께 바꿈` + (locked ? `, 승인이 끝난 프로젝트의 ${locked}건은 그대로 둠` : "") : undefined });
      redirect(withMsg(back, (moved ? `저장했습니다. 이 카드의 사용 내역·견적 법인카드 항목 ${moved}건도 새 번호로 바꿨습니다.` : "저장했습니다.") + kept));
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
    // 사용 내역은 지우는 트랜잭션 안에서 카드 행을 잠근 뒤 센다 (masters.deleteUnused)
    const gone = !(await deleteCard(c.num, async (db) => {
      checkDelete(str(fd, "_ver", 40), await getCard(c.num, db), CARD_MASTER_VER);
      const used = c.card_num ? await cardUseCount(c.card_num, db) : 0;
      return used ? `「${c.card_name ?? ""}」${josa(String(c.card_name ?? ""), "은는")} 사용 내역 ${used}건에 쓰이고 있어 삭제할 수 없습니다.${c.stopped ? " 이미 사용 중지한 카드라 사용 등록 화면의 카드 선택에는 나오지 않습니다." : " 더 쓰지 않는 카드면 「사용 중지」를 눌러 주세요. 사용 내역은 그대로 남고 사용 등록 화면의 카드 선택에서만 빠집니다."}` : "";
    }));
    if (gone) redirect(withMsg(back, "이미 삭제된 카드입니다."));
    await audit(me, { kind: "cardMaster", action: "삭제", num: c.num, title: c.card_name ?? "", before: { card_name: c.card_name, card_num: c.card_num } });
    redirect(withMsg(back, "삭제했습니다."));
  }, "/cards/master");
}

/** 사용 중지·다시 사용. 사용 내역은 건드리지 않고, 사용 등록 화면의 카드 선택에서만 빼거나 다시 넣는다. */
export async function toggleCard(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/cards/master");
    const me = await requireMgmt();
    const c = await getCard(num(fd, "num"));
    if (!c) redirect(withMsg(back, "이미 삭제된 카드입니다.", "error"));
    const on = fd.get("stop") === "1";
    const name = c.card_name ?? "";
    if (!(await setCardOff(c.num, on, me.neo_id))) redirect(withMsg(back, on ? `「${name}」${josa(String(name), "은는")} 이미 사용 중지되어 있습니다.` : `「${name}」${josa(String(name), "은는")} 이미 사용 중입니다.`));
    await audit(me, { kind: "cardMaster", action: on ? "사용 중지" : "다시 사용", num: c.num, title: name, note: on ? "사용 등록 화면의 카드 선택에서 제외(사용 내역은 그대로)" : "사용 등록 화면의 카드 선택에 다시 넣음" });
    redirect(withMsg(back, on ? `「${name}」${josa(String(name), "을를")} 사용 중지했습니다. 사용 내역은 그대로 남고, 사용 등록 화면의 카드 선택에서만 빠집니다.` : `「${name}」${josa(String(name), "을를")} 다시 사용할 수 있게 했습니다.`));
  }, "/cards/master");
}
