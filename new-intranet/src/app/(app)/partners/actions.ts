"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { deletePartner, getPartner, insertPartner, partnersByCompany, updatePartner } from "@/lib/repo/masters";
import { FormError, num, safePath, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { accountDigits, joinAccount, normalizeAccountNo, normalizeBank } from "@/lib/bankAccount";
import { partnerAccounts, payeesOf } from "@/lib/repo/accounts";
import { josa } from "@/lib/josa";

/** 전화 칸: 숫자와 - ( ) + , / ~ 빈칸만, 숫자 7자리 이상. 예전부터 들어 있던 값은 고치지 않으면 그대로 둔다 */
function checkPhone(v: string, label: string, was?: string | null) {
  if (!v || v === (was ?? "").trim()) return;
  if (/[^0-9\s()+,/~-]/.test(v) || v.replace(/\D/g, "").length < 7)
    throw new FormError(`${label} 칸에는 전화번호를 적어 주세요. (예: 02-1234-5678) 숫자와 - 만 쓸 수 있습니다.`);
}

/**
 * 같은 이름의 업체가 이미 있으면 막는다. 업체명은 지급요청서가 계좌를 찾는 기준이라,
 * 계좌 없이 같은 이름을 또 등록하면 어느 쪽을 써야 할지 알 수 없다.
 * 한 업체가 계좌를 여러 개 쓰는 경우만 허용한다: 은행·계좌번호·예금주를 모두 적었고, 같은 이름의 다른 등록과 계좌번호가 다를 때.
 */
async function checkSameName(company: string, acc: { bank: string; account: string; holder: string }, selfNum: number) {
  const same = (await partnersByCompany(company)).filter((p) => p.num !== selfNum);
  if (!same.length) return;
  const full = !!(acc.bank && acc.account && acc.holder);
  if (!full)
    throw new FormError(`「${company}」${josa(company, "은는")} 이미 등록된 업체입니다. 업체 목록에서 그 업체를 찾아 고쳐 주세요. 같은 업체의 다른 계좌를 더 등록하려면 은행·계좌번호·예금주를 모두 적어 주세요.`);
  const accs = await partnerAccounts(same.map((p) => p.num));
  const digits = (x: string | null | undefined) => (x ?? "").replace(/\D/g, "");
  const mine = digits(acc.account);
  if (same.some((p) => digits(accs.get(p.num)?.account ?? p.account_number) .includes(mine)))
    throw new FormError(`「${company}」${josa(company, "은는")} 같은 계좌번호로 이미 등록되어 있습니다. 업체 목록에서 그 업체를 찾아 고쳐 주세요.`);
}

export async function savePartner(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "num");
    const back = safePath(str(fd, "back", 1000), "/partners");
    // 은행·계좌번호·예금주는 따로 받는다. 셋 중 하나라도 비면 이 업체로 지급요청을 만들 수 없다.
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
    // 저장한 뒤에 부른다: 같은 이름의 다른 등록에 확인된 계좌가 있으면 그 계좌로 페이먼트를 만들 수 있다(입금 계좌 규칙 payeesOf)
    const blankNote = async () => {
      if (!missing.length) return "";
      const what = ` ${missing.join("·")}${josa(String(missing[missing.length - 1]), "이가")} 비어 있어`;
      return (await payeesOf(v.company)).payees.length
        ? `${what} 이 계좌는 페이먼트에 쓰이지 않습니다. 같은 업체명으로 등록된 다른 계좌로는 페이먼트를 만들 수 있습니다.`
        : `${what} 이 업체로는 페이먼트를 만들 수 없습니다.`;
    };
    if (id) {
      const cur = await getPartner(id);
      if (!cur) redirect(withMsg(back, "이미 삭제된 업체입니다.", "error"));
      checkPhone(v.contact_phone, "전화", cur.contact_phone);
      checkPhone(v.contact_hphone, "휴대폰", cur.contact_hphone);
      // 이름을 바꿔 다른 등록 업체와 같아질 때만 본다 (예전부터 이름이 같던 업체는 그대로 고칠 수 있게)
      if (v.company !== (cur.company ?? "").trim()) await checkSameName(v.company, acc, id);
      // 업체·계좌·변경 기록을 한 트랜잭션으로, 잠근 뒤 지문을 견주고 저장한다
      const { moved, locked } = await updatePartner(id, str(fd, "_ver", 40), v, acc, async (c, r) =>
        audit(me, { kind: "partner", action: "수정", num: id, title: v.company, before: r.before, after: await getPartner(id, c), note: [
          r.confirmed ? "예전 자료에서 자동으로 나눈 계좌를 확인함(이제 페이먼트 입금 계좌로 쓰임)" : "",
          r.moved || r.locked ? `견적 항목 ${r.moved}건의 업체명도 함께 바꿈` + (r.locked ? `, 승인이 끝난 프로젝트의 항목 ${r.locked}건은 그대로 둠` : "") : "",
        ].filter(Boolean).join(" · ") || undefined }, c));
      const lockedNote = locked ? ` 승인이 끝난 프로젝트의 항목 ${locked}건은 예전 업체명 그대로 두었습니다. 그 항목의 페이먼트를 올리려면 관리팀·대표가 실행가·페이먼트 등록 화면에서 업체명을 고쳐야 합니다.` : "";
      redirect(withMsg(back, (moved ? `저장했습니다. 페이먼트를 올리기 전인 견적 항목 ${moved}건의 업체명도 새 이름으로 바꿨습니다.` : "저장했습니다.") + lockedNote + (await blankNote())));
    }
    checkPhone(v.contact_phone, "전화");
    checkPhone(v.contact_hphone, "휴대폰");
    await checkSameName(v.company, acc, 0);
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    await insertPartner(v, acc, (c, made) => audit(me, { kind: "partner", action: "추가", num: made, title: v.company, after: v }, c));
    redirect(withMsg(back, "등록했습니다." + (await blankNote())));
  }, "/partners");
}

export async function removePartner(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = safePath(str(fd, "back", 1000), "/partners");
    // 잠금·계좌·업체·변경 기록을 한 트랜잭션으로 (repo masters.deletePartner)
    const r = await deletePartner(num(fd, "num"), (c, { before: p }) =>
      audit(me, { kind: "partner", action: "삭제", num: p.num, title: p.company ?? "", before: p }, c));
    if (!r) redirect(withMsg(back, "이미 삭제된 업체입니다."));
    const used = r.used;
    redirect(withMsg(back, used ? `삭제했습니다. 이 업체명을 쓰는 견적 항목 ${used}건은 그대로 남지만, 이 업체명으로는 새 페이먼트를 만들 수 없습니다(은행·계좌번호·예금주가 있는 업체 등록이 필요합니다).` : "삭제했습니다."));
  }, "/partners");
}
