"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { deletePartner, getPartner, insertPartner, partnerLineCount, updatePartner } from "@/lib/repo/masters";
import { FormError, num, safePath, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { accountDigits, joinAccount, normalizeAccountNo, normalizeBank } from "@/lib/bankAccount";
import { savePartnerAccount } from "@/lib/repo/accounts";

export async function savePartner(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "num");
    const back = safePath(str(fd, "back", 1000), "/partners");
    // 은행·계좌번호·예금주는 따로 받는다 (사용자 결정 2026-11-25). 셋 중 하나라도 비면 이 업체로 지급요청을 만들 수 없다.
    const acc = {
      bank: normalizeBank(text(fd, "bank", 30, "은행")),
      account: normalizeAccountNo(text(fd, "account_no", 40, "계좌번호")),
      holder: text(fd, "holder", 100, "예금주"),
    };
    const typedNo = str(fd, "account_no", 40);
    if (typedNo && /[^0-9\s-]/.test(typedNo)) throw new FormError("계좌번호에는 숫자와 - 만 적어 주세요. 은행과 예금주는 각자 칸에 적습니다.");
    if (acc.account && accountDigits(acc.account) < 6) throw new FormError("계좌번호가 너무 짧습니다. 다시 확인해 주세요.");
    const v = {
      company: text(fd, "company", 100, "업체명"),
      contact_name: text(fd, "contact_name", 100, "담당자"),
      contact_phone: text(fd, "contact_phone", 100, "전화"),
      contact_hphone: text(fd, "contact_hphone", 100, "휴대폰"),
      account_number: joinAccount(acc).slice(0, 100),
    };
    if (!v.company) throw new FormError("업체명을 입력해 주세요.");
    const missing = [!acc.bank && "은행", !acc.account && "계좌번호", !acc.holder && "예금주"].filter(Boolean);
    const long = missing.length ? ` ${missing.join("·")}이(가) 비어 있어 이 업체로는 지급요청을 만들 수 없습니다.` : "";
    if (id) {
      const cur = await getPartner(id);
      if (!cur) redirect(withMsg(back, "이미 삭제된 업체입니다.", "error"));
      const { moved, locked } = await updatePartner(id, v);
      const lockedNote = locked ? ` 승인이 끝난 프로젝트의 줄 ${locked}건은 예전 업체명 그대로 두었습니다. 그 줄의 지급요청을 올리려면 경영관리가 페이먼트 화면에서 업체명을 고쳐야 합니다.` : "";
      await savePartnerAccount(id, acc);
      await audit(me, { kind: "partner", action: "수정", num: id, title: v.company, before: cur, after: await getPartner(id), note: moved || locked ? `견적 줄 ${moved}건의 업체명도 함께 바꿈` + (locked ? `, 승인이 끝난 프로젝트의 줄 ${locked}건은 그대로 둠` : "") : undefined });
      redirect(withMsg(back, (moved ? `저장했습니다. 지급요청 전인 견적 줄 ${moved}건의 업체명도 새 이름으로 바꿨습니다.` : "저장했습니다.") + lockedNote + long));
    }
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    const made = await insertPartner(v);
    await savePartnerAccount(made.insertId, acc);
    await audit(me, { kind: "partner", action: "추가", num: made.insertId, title: v.company, after: v });
    redirect(withMsg(back, "등록했습니다." + long));
  }, "/partners");
}

export async function removePartner(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = safePath(str(fd, "back", 1000), "/partners");
    const p = await getPartner(num(fd, "num"));
    if (!p) redirect(withMsg(back, "이미 삭제된 업체입니다."));
    const used = p.company ? await partnerLineCount(p.company) : 0;
    await deletePartner(p.num);
    await audit(me, { kind: "partner", action: "삭제", num: p.num, title: p.company ?? "", before: p });
    redirect(withMsg(back, used ? `삭제했습니다. 이 업체명을 쓰는 견적 줄 ${used}건은 그대로 남지만, 이 업체명으로는 새 지급요청을 만들 수 없습니다(은행·계좌번호·예금주가 있는 업체 등록이 필요합니다).` : "삭제했습니다."));
  }, "/partners");
}
