"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { deletePartner, getPartner, insertPartner, partnerLineCount, updatePartner } from "@/lib/repo/masters";
import { FormError, num, safePath, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";

export async function savePartner(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "num");
    const back = safePath(str(fd, "back", 1000), "/partners");
    const v = {
      company: text(fd, "company", 100, "업체명"),
      contact_name: text(fd, "contact_name", 100, "예금주·담당자"),
      contact_phone: text(fd, "contact_phone", 100, "전화"),
      contact_hphone: text(fd, "contact_hphone", 100, "휴대폰"),
      account_number: text(fd, "account_number", 100, "계좌번호"),
    };
    if (!v.company) throw new FormError("업체명을 입력해 주세요.");
    const long = v.account_number.length > 45 ? " 계좌번호가 45자를 넘어 지급요청서에는 자동으로 다 들어가지 않습니다. 은행과 계좌번호만 적는 것을 권합니다." : "";
    if (id) {
      const cur = await getPartner(id);
      if (!cur) redirect(withMsg(back, "이미 삭제된 업체입니다.", "error"));
      const moved = await updatePartner(id, v);
      await audit(me, { kind: "partner", action: "수정", num: id, title: v.company, before: cur, after: await getPartner(id), note: moved ? `견적 줄 ${moved}건의 업체명도 함께 바꿈` : undefined });
      redirect(withMsg(back, (moved ? `저장했습니다. 지급요청 전인 견적 줄 ${moved}건의 업체명도 새 이름으로 바꿨습니다.` : "저장했습니다.") + long));
    }
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    const made = await insertPartner(v);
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
    redirect(withMsg(back, used ? `삭제했습니다. 이 업체명을 쓰는 견적 줄 ${used}건은 그대로 남지만, 앞으로 지급요청서에 예금주·계좌가 자동으로 채워지지 않습니다.` : "삭제했습니다."));
  }, "/partners");
}
