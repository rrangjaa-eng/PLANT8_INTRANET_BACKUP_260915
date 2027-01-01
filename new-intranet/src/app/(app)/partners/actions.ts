"use server";
import { ALONG_NOTE } from "@/lib/repo/paymentPartner";
import { PARTNER_NAME_MAX } from "@/lib/rules";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { deletePartner, getPartner, insertPartner, PARTNER_VER, partnersByCompany, renamedWith, setPartnerOff, similarPartners, updatePartner, type Partner, type PartnerOff } from "@/lib/repo/masters";
import { backOf, checkLen, FormError, formErrors, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { afterSave } from "@/lib/afterSave";
import { keepResult } from "@/lib/once";
import { checkSeen } from "@/lib/fresh";
import { accountDigits, joinAccount, normalizeAccountNo, normalizeBank } from "@/lib/bankAccount";
import { partnerAccounts, payeesOf } from "@/lib/repo/accounts";
import { PAY_COMPANY_MAX, PAY_CONTACT_MAX } from "@/lib/rules";
import { josa } from "@/lib/josa";
import { readBizNo, similarLeft, similarNote, similarOk } from "@/lib/partnerRules";
import type { Db } from "@/lib/db";

/** 전화 칸: 숫자와 - ( ) + , / ~ 빈칸만, 숫자 7자리 이상 */
function checkPhone(v: string, label: string) {
  if (!v) return;
  if (/[^0-9\s()+,/~-]/.test(v) || v.replace(/\D/g, "").length < 7)
    throw new FormError(`${label} 칸에는 전화번호를 입력해 주세요. (예: 02-1234-5678) 숫자와 - 만 사용할 수 있습니다.`);
}

/**
 * 같은 이름의 업체가 이미 있으면 막는다. 업체명은 지급요청서가 계좌를 찾는 기준이라,
 * 계좌 없이 같은 이름을 또 등록하면 어느 쪽을 써야 할지 알 수 없다.
 * 한 업체가 계좌를 여러 개 쓰는 경우만 허용한다: 은행·계좌번호·예금주를 모두 적었고, 같은 이름의 다른 등록과 계좌번호가 다를 때.
 * 저장한 뒤의 모습으로 본다: 이름이 함께 바뀌는 같은 사업자의 다른 계좌 등록(along)도 그 이름으로 옮겨 가는 등록이라 같은 검사를 거친다.
 * 이름을 그대로 두고 계좌만 바꿀 때도 같은 이름의 다른 등록과 계좌번호가 겹치는지 본다(예전부터 겹치던 것은 계좌를 고치지 않으면 그대로 둔다).
 */
async function checkSameName(company: string, acc: { bank: string; account: string; holder: string }, self: Partner | undefined, along: Partner[], db: Db) {
  const mine = new Set([self?.num, ...along.map((p) => p.num)]);
  const there = (await partnersByCompany(company, db)).filter((p) => !mine.has(p.num));
  const accs = await partnerAccounts([...(self ? [self] : []), ...along, ...there].map((p) => p.num), db);
  const digits = (x: string | null | undefined) => (x ?? "").replace(/\D/g, "");
  const noOf = (p: Partner) => digits(accs.get(p.num)?.account || p.account_number);
  const sureNo = (p: Partner) => { const a = accs.get(p.num); return !!(a?.sure && a.account); };
  // 계좌번호 칸이 확실한 등록은 번호가 똑같을 때만 같은 계좌다. 한 칸에 섞여 있던 예전 글자를 나눈 것(sure 아님)만 그 글자 안에 번호가 있는지 본다
  const has = (p: Partner, no: string) => !!no && (sureNo(p) ? noOf(p) === no : digits(p.account_number).includes(no));
  const taken = (no: string, list: Partner[]) => list.some((p) => has(p, no));
  const renamed = !self || company !== (self.company ?? "").trim();
  const no = digits(acc.account);
  const full = !!(acc.bank && acc.account && acc.holder);
  if (renamed && there.length && !full)
    throw new FormError(`「${company}」${josa(company, "은는")} 이미 등록된 업체입니다. 업체 목록에서 그 업체를 찾아 수정해 주세요. 같은 업체의 다른 계좌를 더 등록하려면 은행·계좌번호·예금주를 모두 입력해 주세요.`, { name: "company" });
  if ((renamed && taken(no, there)) || ((!self || no !== noOf(self)) && taken(no, [...there, ...along])))
    throw new FormError(`「${company}」${josa(company, "은는")} 같은 계좌번호로 이미 등록되어 있습니다. 업체 목록에서 그 업체를 찾아 수정해 주세요.`, { name: "account_no" });
  if (!there.length) return;
  for (const p of along) {
    const a = accs.get(p.num);
    const which = `이름이 함께 바뀌는 「${p.company}」의 다른 계좌 등록(${p.account_number || "계좌 없음"})`;
    if (!(a?.bank && a.account && a.holder))
      throw new FormError(`${which}에 은행·계좌번호·예금주가 모두 입력되어 있지 않아 이미 등록된 「${company}」${josa(company, "으로")} 바꿀 수 없습니다. 그 등록의 계좌를 먼저 채우거나, 사용하지 않으면 삭제해 주세요.`, { name: "company" });
    // 어느 쪽이 옮겨 가든 같은 답이 나오게 두 쪽에서 본다
    if (there.some((t) => has(t, noOf(p)) || has(p, noOf(t))))
      throw new FormError(`${which}${josa("등록", "이가")} 이미 등록된 「${company}」의 계좌번호와 같아 업체명을 바꿀 수 없습니다. 둘 가운데 하나를 먼저 삭제해 주세요.`, { name: "company" });
  }
}

/** 이름이 비슷한 업체가 있는데 저장하는 사람이 아직 보지 않았으면 멈추고 알린다 */
async function checkSimilar(company: string, selfNum: number, along: Partner[], ok: string, db: Db) {
  // 같은 사업자의 다른 계좌 등록은 이름이 함께 바뀌므로 묻지 않는다
  const own = new Set(along.map((p) => p.num));
  const left = similarLeft((await similarPartners(company, selfNum, db)).filter((p) => !own.has(p.num)), ok);
  if (left.length) throw new FormError(similarNote(left.map((p) => p.company), "업체"), { name: "company" });
}

/**
 * 사업자등록번호 칸과 「사업자 아님」. 새로 등록할 때는 둘 중 하나가 있어야 한다.
 * 번호도 표시도 없이 등록된 예전 업체는 비워 둔 채로 고칠 수 있다. 이미 적힌 번호나 표시를 함께 비울 수는 없고, 번호를 지우려면 「사업자 아님」에 표시한다
 */
function readBiz(fd: FormData, was?: { biz_no: string; no_biz: number }): { biz_no: string; no_biz: boolean } {
  const biz = readBizNo(text(fd, "biz_no", 30, "사업자등록번호"));
  const none = fd.get("no_biz") === "1";
  if (biz === null) throw new FormError("사업자등록번호가 맞지 않습니다. 숫자 10자리를 다시 확인해 주세요. (예: 123-45-67891)");
  if (biz && none) throw new FormError("사업자등록번호를 입력했으면 「사업자 아님」 체크를 해제해 주세요.");
  if (!biz && !none && (!was || was.biz_no || Number(was.no_biz)))
    throw new FormError(`사업자등록번호를 입력해 주세요. 사업자가 아니면(프리랜서 등) 「사업자 아님」에 체크해 주세요.`);
  return { biz_no: biz, no_biz: none };
}

export async function savePartner(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "num");
    const back = backOf(fd, "/partners");
    // 두 번째 전송인지, 그사이 지워졌거나 남이 고쳤는지를 적은 값보다 먼저 본다(5차 검토 54·80). 지문은 저장할 때 잠근 뒤 다시 본다
    if (!id && !(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    const cur = id ? await getPartner(id) : undefined;
    if (id && !cur) redirect(withMsg(back, "이미 삭제된 업체입니다.", "error"));
    if (cur) checkSeen(str(fd, "_ver", 40), cur, PARTNER_VER);
    // 은행·계좌번호·예금주는 따로 받는다. 셋 중 하나라도 비면 이 업체로 지급요청을 만들 수 없다.
    const acc = {
      bank: normalizeBank(text(fd, "bank", 30, "은행")),
      account: normalizeAccountNo(text(fd, "account_no", 40, "계좌번호")),
      holder: text(fd, "holder", 100, "예금주"),
    };
    const typedNo = str(fd, "account_no", 40);
    /** 틀린 칸을 모아 한 번에 알린다 */
    const bad = formErrors();
    const v = {
      company: text(fd, "company", PARTNER_NAME_MAX, "업체명"),
      contact_name: text(fd, "contact_name", 100, "담당자"),
      contact_phone: text(fd, "contact_phone", 100, "전화"),
      contact_hphone: text(fd, "contact_hphone", 100, "휴대폰"),
      account_number: joinAccount(acc).slice(0, 100),
    };
    if (!v.company) bad.add("업체명을 입력해 주세요.", { name: "company" });
    /** 화면에 놓인 차례대로 본다. was: 고치는 업체 */
    const check = (was?: Partner) => {
      // 페이먼트의 업체명 칸보다 긴 이름은 견적 항목에 적어도 페이먼트를 올릴 수 없다. 예전부터 긴 이름은 고치지 않으면 그대로 둔다
      if (v.company.length > PAY_COMPANY_MAX && v.company !== (was?.company ?? "").trim())
        bad.add(`업체명은 ${PAY_COMPANY_MAX}자까지 입력할 수 있습니다. 지금 ${v.company.length}자입니다. 페이먼트의 업체명에 그 길이까지만 저장됩니다.`, { name: "company" });
      const biz = bad.take({ name: "biz_no" }, () => readBiz(fd, was), { biz_no: "", no_biz: false });
      // 담당자·전화도 페이먼트에 채워지는 값이라 같은 규칙이다
      for (const [k, label] of [["contact_name", "담당자"], ["contact_phone", "전화"], ["contact_hphone", "휴대폰"]] as const)
        if (v[k] !== (was?.[k] ?? "").trim()) bad.take({ name: k }, () => {
          checkLen(v[k], PAY_CONTACT_MAX, label);
          if (k !== "contact_name") checkPhone(v[k], label);
        }, undefined);
      if (typedNo && /[^0-9\s-]/.test(typedNo)) bad.add("계좌번호에는 숫자와 - 만 입력해 주세요. 은행과 예금주는 각자 칸에 입력합니다.", { name: "account_no" });
      else if (acc.account && accountDigits(acc.account) < 6) bad.add("계좌번호가 너무 짧습니다. 다시 확인해 주세요.", { name: "account_no" });
      bad.end();
      return biz;
    };
    const okd = similarOk(fd);
    /** 이름 검사는 업체 저장 차례를 잡은 뒤에 한다: 두 사람이 같은 업체를 동시에 등록해도 뒤 사람이 앞 사람 것을 본다 */
    const checkName = (id: number, biz_no?: string) => async (c: Db) => {
      const self = id ? await getPartner(id, c) : undefined;
      const along = self ? await renamedWith(self, { company: v.company, biz_no }, c) : [];
      await checkSameName(v.company, acc, self, along, c);
      // 이름을 그대로 두면 비슷한 이름은 묻지 않는다 (예전부터 있던 업체는 그대로 고칠 수 있게)
      if (!self || v.company !== (self.company ?? "").trim()) await checkSimilar(v.company, id, along, okd, c);
    };
    const missing = [!acc.bank && "은행", !acc.account && "계좌번호", !acc.holder && "예금주"].filter(Boolean);
    /** 저장한 뒤 계좌 안내. 페이먼트를 만들 수 있는지는 이 등록이 아니라 그 업체명 전체로 정해진다(같은 업체명의 다른 등록에 계좌가 있으면 만들 수 있다) */
    const accNoteOf = async (c: Db) => {
      if (!missing.length) return "";
      const blank = ` ${missing.join("·")}${josa(String(missing[missing.length - 1]), "이가")} 비어 있어 `;
      return blank + ((await payeesOf(v.company, c)).problem ? "이 업체로는 페이먼트를 만들 수 없습니다." : "이 등록의 계좌는 페이먼트에 사용하지 못합니다. 같은 업체명의 다른 등록에 있는 계좌는 사용할 수 있습니다.");
    };
    if (cur) {
      const biz = check(cur);
      // 업체·계좌·변경 기록을 한 트랜잭션으로, 잠근 뒤 지문을 견주고 저장한다
      let payNote = "";
      const { moved, locked, accounts } = await updatePartner(id, str(fd, "_ver", 40), { ...v, ...biz }, acc, async (c, r) => {
        for (const x of r.accounts) await audit(me, { kind: "partner", action: "수정", num: x.num, title: v.company, before: x, after: await getPartner(x.num, c), note: ALONG_NOTE }, c);
        await audit(me, { kind: "partner", action: "수정", num: id, title: v.company, before: r.before, after: await getPartner(id, c), note: [
          r.moved || r.locked ? `견적 항목 ${r.moved}건의 업체명도 함께 바꿈` + (r.locked ? `, 승인이 끝난 프로젝트의 항목 ${r.locked}건은 그대로 둠` : "") : "",
          r.confirmed ? "자동으로 나눈 예전 계좌를 확인함" : "",
        ].filter(Boolean).join(". ") || undefined }, c);
        payNote = await accNoteOf(c);
      }, checkName(id, biz.biz_no));
      const accNote = accounts.length ? ` 같은 사업자등록번호의 다른 계좌 등록 ${accounts.length}건의 업체명도 함께 바꿨습니다.` : "";
      const lockedNote = locked ? ` 승인이 끝난 프로젝트의 항목 ${locked}건은 예전 업체명 그대로 두었습니다. 그 가운데 페이먼트를 올릴 항목은 관리팀·대표가 실행가·페이먼트 등록 화면에서 업체명을 수정해야 합니다(조정 항목은 그대로 두면 됩니다).${Number(cur.stopped) ? " 사용 중지한 업체라 그 전에 「다시 사용」을 눌러야 합니다." : ""}` : "";
      redirect(withMsg(back, (moved ? `저장했습니다. 페이먼트를 올리기 전인 견적 항목 ${moved}건의 업체명도 새 이름으로 바꿨습니다.` : "저장했습니다.") + accNote + lockedNote + payNote));
    }
    const biz = check();
    let said = "", newId = 0;
    await insertPartner({ ...v, ...biz }, acc, async (c, made) => {
      await audit(me, { kind: "partner", action: "추가", num: made, title: v.company, after: await getPartner(made, c) }, c);
      newId = made;
      said = keepResult("등록했습니다." + (await accNoteOf(c)), back);
    }, checkName(0));
    // 계좌가 비었으면 안내 줄에서 바로 그 업체의 계좌 칸으로 간다
    redirect(afterSave(back, said, missing.length ? { kind: "account", id: newId } : undefined));
  }, "/partners");
}

export async function removePartner(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = backOf(fd, "/partners");
    // 잠금·계좌·업체·변경 기록을 한 트랜잭션으로 (repo masters.deletePartner)
    const r = await deletePartner(num(fd, "num"), str(fd, "_ver", 40), (c, { before: p }) =>
      audit(me, { kind: "partner", action: "삭제", num: p.num, title: p.company ?? "", before: p }, c));
    if (!r) redirect(withMsg(back, "이미 삭제된 업체입니다."));
    redirect(withMsg(back, "삭제했습니다."));
  }, "/partners");
}

/** 업체 「사용 중지」·「다시 사용」 */
export async function togglePartner(fd: FormData) {
  return run(fd, async () => {
    const back = backOf(fd, "/partners");
    const me = await requireUser();
    const id = num(fd, "num");
    const on = fd.get("stop") === "1";
    /** 새 견적 항목에서 고를 수 있는지는 업체명으로 정해진다: 같은 업체명의 다른 등록이 사용 중이면 이 등록만 중지된다 */
    const pick = ({ live }: PartnerOff) => live ? `같은 업체명의 다른 등록 ${live}건이 사용 중이라 새 견적 항목에서 계속 선택할 수 있습니다.` : "새 견적 항목에서만 선택할 수 없습니다.";
    const { done, ...r } = await setPartnerOff(id, on, me.neo_id, (c, r) =>
      audit(me, { kind: "partner", action: on ? "사용 중지" : "다시 사용", num: id, title: r.name, note: !on ? "새 견적 항목에서 다시 선택할 수 있음" : r.live ? `같은 업체명의 다른 등록 ${r.live}건이 사용 중이라 새 견적 항목에서 계속 선택할 수 있음` : "새 견적 항목에서 선택할 수 없음(이미 입력된 항목·페이먼트는 그대로)" }, c));
    const name = r.name;
    if (!done) redirect(withMsg(back, on ? `「${name}」${josa(name, "은는")} 이미 사용 중지되어 있습니다.` : `「${name}」${josa(name, "은는")} 이미 사용 중입니다.`));
    redirect(withMsg(back, on
      ? `「${name}」${josa(name, "을를")} 사용 중지했습니다. 이미 입력된 견적 항목과 페이먼트는 그대로 유지되고, ${pick(r)}`
      : `「${name}」${josa(name, "을를")} 다시 사용할 수 있게 했습니다.`));
  }, "/partners");
}
