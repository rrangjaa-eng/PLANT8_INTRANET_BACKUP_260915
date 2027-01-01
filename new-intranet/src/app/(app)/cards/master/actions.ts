"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireMgmt } from "@/lib/session";
import { CARD_MASTER_VER, cardUseCount, deleteCard, getCard, insertCard, setCardOff, updateCard } from "@/lib/repo/masters";
import { backTo, FormError, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { checkSeen } from "@/lib/fresh";
import { josa } from "@/lib/josa";

export async function saveCard(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/cards/master");
    const me = await requireMgmt();
    const id = num(fd, "num");
    // 두 번째 전송인지, 그사이 지워졌거나 남이 고쳤는지를 적은 값보다 먼저 본다(5차 검토 54·80). 지문은 저장할 때 잠근 뒤 다시 본다
    if (!id && !(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    const cur = id ? await getCard(id) : undefined;
    if (id && !cur) redirect(withMsg(back, "이미 삭제된 카드입니다.", "error"));
    if (cur) checkSeen(str(fd, "_ver", 40), cur, CARD_MASTER_VER);
    const name = text(fd, "card_name", 45, "카드명");
    const cardNum = text(fd, "card_num", 45, "카드번호");
    if (!name || !cardNum) throw new FormError("카드명과 카드번호를 입력해 주세요.", [...(name ? [] : [{ name: "card_name" }]), ...(cardNum ? [] : [{ name: "card_num" }])]);
    // 카드번호는 뒤 4자리 숫자. 예전부터 다른 모양으로 등록된 카드는 번호를 고치지 않으면 그대로 저장된다
    const was = (cur?.card_num ?? "").trim();
    if (cardNum !== was && !/^\d{4}$/.test(cardNum)) throw new FormError("카드번호는 뒤 4자리 숫자만 입력해 주세요. (예: 5860)", { name: "card_num" });
    // 번호 겹침은 저장(insertCard·updateCard)이 두 번 눌림 표를 적고 잠근 뒤 본다: 여기서 먼저 보면 동시에 두 번 온 같은 등록이 방금 등록한 내 카드와 겹친다고 알린다
    if (cur) {
      // 잠근 뒤 화면 지문을 견주고(동시-14), 변경 기록은 저장과 같은 트랜잭션에서 남긴다(동시-16)
      const { moved, locked, shared } = await updateCard(id, str(fd, "_ver", 40), name, cardNum, async (c, r) =>
        audit(me, { kind: "cardMaster", action: "수정", num: id, title: name, before: r.before, after: await getCard(id, c), note: r.moved || r.locked ? `사용 내역·견적 법인카드 항목 ${r.moved}건의 카드번호도 함께 바꿈` + (r.locked ? `, 승인이 끝난 프로젝트의 ${r.locked}건은 그대로 둠` : "") : undefined }, c));
      const kept = locked ? ` 관리팀·대표 승인이 끝난 프로젝트의 사용 내역·견적 법인카드 항목 ${locked}건은 예전 번호 그대로 두었습니다.` : "";
      redirect(withMsg(back, (moved ? `저장했습니다. 이 카드의 사용 내역·견적 법인카드 항목 ${moved}건도 새 번호로 바꿨습니다.` : "저장했습니다.") + kept +
        (shared ? " 예전 번호로 등록된 다른 카드가 있어, 어느 카드로 사용했는지 알 수 없는 사용 내역은 예전 번호 그대로 두었습니다." : "")));
    }
    let said = "";
    await insertCard(name, cardNum, async (c, id) => {
      await audit(me, { kind: "cardMaster", action: "추가", num: id, title: name, after: { card_name: name, card_num: cardNum } }, c);
      said = keepResult("등록했습니다.", back);
    });
    redirect(withMsg(back, said));
  }, "/cards/master");
}

export async function removeCard(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/cards/master");
    const me = await requireMgmt();
    const c = await getCard(num(fd, "num"));
    if (!c) redirect(withMsg(back, "이미 삭제된 카드입니다."));
    // 사용 내역은 지우는 트랜잭션 안에서 카드 행을 잠근 뒤 센다 (masters.deleteUnused)
    const gone = !(await deleteCard(c.num, str(fd, "_ver", 40), async (db, now) => {
      const used = await cardUseCount(now.card_num, db);
      return used ? `「${now.card_name ?? ""}」${josa(String(now.card_name ?? ""), "은는")} 사용 내역 ${used}건이 등록되어 있어 삭제할 수 없습니다.${Number(now.stopped) ? " 이미 사용 중지한 카드라 사용 등록 화면의 카드 선택에는 표시되지 않습니다." : " 더 이상 사용하지 않는 카드면 「사용 중지」를 눌러 주세요. 사용 내역은 그대로 유지되고 사용 등록 화면의 카드 선택에서만 제외됩니다."}` : "";
    }, (db, now) => audit(me, { kind: "cardMaster", action: "삭제", num: now.num, title: now.card_name ?? "", before: { card_name: now.card_name, card_num: now.card_num } }, db)));
    if (gone) redirect(withMsg(back, "이미 삭제된 카드입니다."));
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
    // 안내에 적는 이름도 변경 기록처럼 잠근 뒤 읽은 이름이다(그사이 이름이 바뀌었을 수 있다)
    let name = "";
    const done = await setCardOff(c.num, on, me.neo_id, (db, title) => {
      name = title;
      return audit(me, { kind: "cardMaster", action: on ? "사용 중지" : "다시 사용", num: c.num, title, note: on ? "사용 등록 화면의 카드 선택에서 제외(사용 내역은 그대로)" : "사용 등록 화면의 카드 선택에 다시 추가함" }, db);
    });
    if (!done) name = (await getCard(c.num))?.card_name ?? "";
    if (!done) redirect(withMsg(back, on ? `「${name}」${josa(String(name), "은는")} 이미 사용 중지되어 있습니다.` : `「${name}」${josa(String(name), "은는")} 이미 사용 중입니다.`));
    redirect(withMsg(back, on ? `「${name}」${josa(String(name), "을를")} 사용 중지했습니다. 사용 내역은 그대로 유지되고, 사용 등록 화면의 카드 선택에서만 제외됩니다.` : `「${name}」${josa(String(name), "을를")} 다시 사용할 수 있게 했습니다.`));
  }, "/cards/master");
}
