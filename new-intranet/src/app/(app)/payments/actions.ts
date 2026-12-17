"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { all, FormError, idOf, intOf, num, safePath, str, text, withMsg } from "@/lib/form";
import { checkVer, comingFrom, firstTime, run, verOf } from "@/lib/action";
import { dotOf, isoOf, parseYmd, showDate, toIso } from "@/lib/dates";
import { isAdminTeam, isMgmt, type Member } from "@/lib/roles";
import {
  parseQuoNums, paymentActions, paymentDueEditable, paymentEditable, paymentTransition, requestTransition,
  type PaymentAction,
} from "@/lib/rules";
import { getMemberById, leaderIdForSubteam } from "@/lib/repo/members";
import {
  applyPaymentAction, deletePayment, dropFrozenCalc, execSum, getPayment, LINES_CHANGED, LinesChanged, PAYMENT_BODY, PAYMENT_VER, paymentForLine, paymentVisible, saveDueChecked, savePayment, savePaymentAmount, type Payment, type RequestStep,
} from "@/lib/repo/payments";
import { sendRejectMail, type MailResult } from "@/lib/mail";
import { getSettings } from "@/lib/settings";
import { QUO_NUM_LEN } from "@/lib/schema";
import { audit } from "@/lib/audit";
import { resolveReason } from "@/lib/reasons";
import { dateReasonOf, saveDateReason } from "@/lib/repo/paymentNotes";
import { accountDigits, joinAccount, normalizeAccountNo, normalizeBank } from "@/lib/bankAccount";
import { accountComplete, partnerAccounts, paymentAccount, savePaymentAccount } from "@/lib/repo/accounts";
import { getLines } from "@/lib/repo/lines";
import { partnersByCompany } from "@/lib/repo/masters";
import { MAX_BIG, toInt } from "@/lib/money";
import { findRule, payAmountProblem } from "@/lib/taxFormula";

const canWrite = (me: Member, p: Payment) => (p.pay_wirteid ?? "").trim() === me.neo_id || isMgmt(me);

/**
 * 승인요청 때 어디까지 자동 통과할지는 "지급요청서 작성자"의 등급으로 정한다.
 * 관리팀·대표가 직원이 쓴 건을 대신 요청해도 그 직원 팀의 팀장 결재부터 시작한다.
 * 작성자 계정이 없어졌으면 프로젝트 담당 팀의 팀장에게 올린다.
 * 결재할 팀장이 없으면 승인요청을 막는다. 다른 팀 팀장에게 보내지 않는다(프로젝트 승인요청과 같은 규칙, 2026-12-17 결정).
 */
async function stepFor(writerId: string | null, projectSubteam: string | null, actor: Member): Promise<RequestStep> {
  const writer = writerId ? await getMemberById(writerId.trim()) : undefined;
  const t = writer
    ? { ...requestTransition(writer, await leaderIdForSubteam(writer.neo_subteam), actor), managerName: writer.neo_name }
    : { REQ_MANAGER: "N", REQ_MANAGER_ID: await leaderIdForSubteam(projectSubteam), REQ_ADMIN: "N", REQ_CEO: "N", lineStatus: "팀장승인요청중" };
  if (!t.REQ_MANAGER_ID) {
    const team = (writer ? writer.neo_subteam : projectSubteam)?.trim();
    throw new FormError(`${team ? `「${team}」에` : "작성자 팀에"} 팀장이 없어 승인요청할 수 없습니다. 관리팀에 「직원현황」에서 팀장 지정을 요청해 주세요.`);
  }
  return t;
}

/** 지급요청서 저장 (옛 poppaymentsubmit). 세부사항(비고)은 꼭 적어야 한다 (10-23 결정). intent=request 면 저장하고 바로 승인요청. */
export async function savePaymentAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const payNum = num(fd, "num");
    const existing = payNum ? await getPayment(payNum) : undefined;
    if (payNum && !existing) redirect(withMsg("/payments", "페이먼트가 이미 삭제되었습니다.", "error"));
    if (existing && !(await paymentVisible(me, existing))) throw new FormError("볼 수 없는 페이먼트입니다. 본인이 올린 것과 팀장은 자기 팀 것만 볼 수 있습니다.");
    const proNum = existing?.pro_num ?? num(fd, "pro_num");
    const p = await projectFor(me, proNum);
    const lineNums = existing ? parseQuoNums(existing.quo_num) : [...new Set(all(fd, "line").map(idOf).filter((n) => n > 0))];
    const linesPage = `/projects/${proNum}/lines`;
    if (!lineNums.length) redirect(withMsg(linesPage, "페이먼트로 올릴 줄을 골라 주세요.", "error"));

    if (existing && !paymentEditable(existing)) throw new FormError("승인이 난 페이먼트는 고칠 수 없습니다.");
    if (existing && !canWrite(me, existing)) throw new FormError("작성자와 경영관리만 고칠 수 있습니다.");
    if (!existing && lineNums.join(",").length > QUO_NUM_LEN)
      throw new FormError(`한 페이먼트에 묶은 줄이 너무 많습니다(${lineNums.length}줄). 줄을 나눠 두 장으로 요청해 주세요.`);

    const dateRaw = str(fd, "pay_date", 45);
    const date = parseYmd(dateRaw);
    if (dateRaw && !date) throw new FormError("지급희망일이 달력에 없는 날짜입니다. 다시 골라 주세요.");
    const acc = {
      bank: normalizeBank(text(fd, "bank", 30, "은행")),
      account: normalizeAccountNo(text(fd, "account_no", 40, "계좌번호")),
      holder: text(fd, "holder", 100, "예금주"),
    };
    const typedNo = str(fd, "account_no", 40);
    if (typedNo && /[^0-9\s-]/.test(typedNo)) throw new FormError("계좌번호에는 숫자와 - 만 적어 주세요.");
    if (!accountComplete(acc)) throw new FormError("은행·계좌번호·예금주를 모두 적어 주세요. 셋 중 하나라도 비면 페이먼트를 저장할 수 없습니다.");
    if (accountDigits(acc.account) < 6) throw new FormError("계좌번호가 너무 짧습니다. 다시 확인해 주세요.");
    const input = {
      pay_money: intOf(fd.get("pay_money"), "지급 금액", { max: MAX_BIG }).toLocaleString("ko-KR"),
      tax: str(fd, "tax", 45),
      pay_name: text(fd, "pay_name", 45, "업체 담당자"),
      pay_phone: text(fd, "pay_phone", 45, "연락처"),
      pay_date: date ? dotOf(date) : "",
      // 옛 칸(45자)에는 「은행 계좌번호 예금주」를 한 줄로, 나눈 값은 app_payment_account 에 따로 둔다
      pay_account: joinAccount(acc).slice(0, 45),
      remark: text(fd, "pay_remark", 2000, "세부사항"),
    };
    if (input.pay_money === "0") throw new FormError("지급 금액을 적어 주세요.");
    // 화면에서 확정한 공급가·세액도 함께 저장한다. 다시 열었을 때와 인쇄본이 같은 숫자를 쓴다
    const BIG = MAX_BIG;
    const supply = intOf(fd.get("supply"), "공급가", { min: -BIG, max: BIG });
    const taxAmount = intOf(fd.get("tax_amount"), "세액", { min: -BIG, max: BIG });
    if (!input.remark) throw new FormError("세부사항을 적어 주세요. 무엇에 대한 지급인지 알 수 있어야 합니다.");
    const st = await getSettings();
    // 지급희망일을 적으면 사유를 고른다. 사유 없이 저장된 옛 요청서는 날짜를 그대로 두는 동안 그냥 둔다.
    const prevReason = existing ? await dateReasonOf(existing.num) : "";
    let dateReason = "";
    if (date) {
      const pick = str(fd, "date_reason_pick", 80);
      dateReason = resolveReason(pick, text(fd, "date_reason_text", 200, "지급희망일 사유"), st.payDateReasons);
      const untouchedOld = !!existing && !prevReason && toIso(existing.pay_date) === isoOf(date);
      if (!dateReason && !untouchedOld) throw new FormError(pick ? "지급희망일 사유를 적어 주세요." : "지급희망일을 적으면 사유를 골라 주세요.");
    }
    // 세금 구분은 설정 목록에 있는 이름만 받는다. 옛 요청서는 저장돼 있던 이름(비어 있었으면 「없음」)을 그대로 둘 수 있다.
    const keptTax = existing ? (existing.tax ?? "").trim() || "없음" : null;
    if (!st.taxOptions.includes(input.tax) && input.tax !== keptTax) throw new FormError("세금 구분을 다시 골라 주세요.");
    const amountProblem = payAmountProblem(findRule(st.taxRules, input.tax), supply, taxAmount, toInt(input.pay_money));
    if (amountProblem) throw new FormError(amountProblem);
    if (existing) checkVer(fd, existing, PAYMENT_VER);
    // 화면을 연 뒤에 줄의 실행가가 바뀌었으면 옛 금액으로 저장하지 않는다. 화면을 다시 열어 새 실행가로 채운 금액을 보여 준다.
    // (오류가 아닌 안내로 돌려보낸다: 오류로 돌아가면 적던 옛 금액이 칸에 다시 채워진다)
    const lineSum = execSum(await getLines(proNum, lineNums));
    const seenSum = str(fd, "_line_sum", 20);
    const reopen = async () => redirect(withMsg(existing ? `/payments/request?num=${existing.num}` : await comingFrom(linesPage), LINES_CHANGED));
    if (seenSum !== "" && seenSum !== String(lineSum)) await reopen();
    // 줄의 업체가 그사이 바뀌었는데 받을 계좌를 이전 업체 것 그대로 보내면 받지 않는다
    if (existing) {
      const names = [...new Set((await getLines(proNum, lineNums)).map((l) => (l.quo_company ?? "").trim()))];
      const old = await paymentAccount(existing.num, existing.pay_account);
      const same = (a: { bank: string; account: string; holder: string }) => accountDigits(a.account) === accountDigits(acc.account) && normalizeAccountNo(a.account) === acc.account && a.holder.trim() === acc.holder.trim();
      if (names.length === 1 && names[0] && names[0] !== (existing.com_name ?? "").trim() && same(old)) {
        const reg = await partnersByCompany(names[0]);
        const regAcc = await partnerAccounts(reg.map((x) => x.num));
        if (![...regAcc.values()].some(same))
          throw new FormError(`줄의 업체가 「${names[0]}」(으)로 바뀌었는데 받을 계좌는 이전 업체(${existing.com_name ?? ""}) 것 그대로입니다. 은행·계좌번호·예금주를 새 업체 것으로 바꿔 주세요.`);
      }
    }

    const wantRequest = str(fd, "intent") === "request";
    const step = wantRequest ? await stepFor(existing ? existing.pay_wirteid : me.neo_id, p.subteam, me) : undefined;
    if (!existing && !(await firstTime(fd))) {
      const made = await paymentForLine(proNum, lineNums[0]);
      redirect(withMsg(made ? `/payments/request?num=${made.num}` : linesPage, "이미 저장되었습니다. 저장이 두 번 전송되어 한 장만 만들었습니다."));
    }
    const id = await savePayment({
      existing,
      proNum,
      lineNums,
      input,
      writer: me,
      leaderId: await leaderIdForSubteam(me.neo_subteam),
      request: step ? () => step : undefined,
      actor: me,
      lineSum,
      // 계좌·확정 금액·사유는 페이먼트 저장·승인요청과 한 번에 저장한다(하나라도 실패하면 모두 저장하지 않음)
      alsoSave: async (id, c) => {
        await savePaymentAccount(id, acc, c);
        await savePaymentAmount(id, supply, taxAmount, lineSum, c);
        // 다시 저장한 페이먼트는 지금 세금 식으로 본다 (식을 바꾸기 전에 적어 둔 금액은 버린다)
        await dropFrozenCalc(id, c);
        if (dateReason !== prevReason) await saveDateReason(id, dateReason, c);
      },
    }).catch(async (e) => {
      if (e instanceof LinesChanged) await reopen();
      throw e;
    });
    const saved = await getPayment(id);
    await audit(me, {
      kind: "payment", action: existing ? "수정" : "추가", num: id, pro: proNum,
      title: `P.NO ${id} · ${saved?.com_name ?? ""} · ${p.project_name ?? ""}`,
      ...(existing ? { before: existing, after: saved } : { after: saved }),
      note: dateReason !== prevReason ? `지급희망일 사유: ${dateReason || "(없음)"}` : undefined,
    });
    const waiting = !!existing && (existing.PAY_STATUS ?? "").trim() === "Y";
    redirect(withMsg(`/payments/request?num=${id}`, wantRequest ? "저장하고 승인요청했습니다." : waiting ? "저장했습니다. 결재 대기 중인 페이먼트라 결재자는 고친 내용을 보게 됩니다." : "저장했습니다. 아직 승인요청 전입니다. 「저장하고 승인요청」을 눌러야 결재가 시작됩니다."));
  }, "/payments");
}

const DONE: Record<Exclude<PaymentAction, "delete">, string> = {
  leaderApprove: "팀장 승인했습니다.",
  leaderReject: "반려했습니다.",
  adminApprove: "관리팀 승인했습니다.",
  adminReject: "반려했습니다.",
  ceoApprove: "대표 승인했습니다.",
  ceoReset: "반려했습니다. 모든 단계의 승인이 풀렸습니다.",
};
const MAIL: Record<MailResult, string> = {
  sent: " 작성자에게 반려 메일을 보냈습니다.",
  noaddr: " 작성자 메일 주소가 등록되어 있지 않아 메일은 보내지 못했습니다. 작성자에게 직접 알려 주세요.",
  nosmtp: " 메일 발송 설정이 아직 없어 메일은 보내지 않았습니다. 작성자에게 직접 알려 주세요.",
  off: " 반려 메일을 꺼 두어 메일은 보내지 않았습니다. 작성자에게 직접 알려 주세요.",
  failed: " 메일 발송에 실패했습니다. 작성자에게 직접 알려 주세요.",
};
const yes = (v: string | null) => (v ?? "").trim() === "Y";
const already = (p: Payment, a: PaymentAction) =>
  a === "leaderApprove" ? yes(p.REQ_MANAGER) : a === "adminApprove" ? yes(p.REQ_ADMIN) : a === "ceoApprove" ? yes(p.REQ_CEO) : (p.PAY_STATUS ?? "").trim() === "R";

export async function decidePayment(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = safePath(str(fd, "back", 1000), "/payments");
    const p = await getPayment(num(fd, "num"));
    if (!p) redirect(withMsg(back.startsWith("/payments/request") ? "/payments" : back, "페이먼트가 이미 삭제되었습니다.", "error"));
    if (!(await paymentVisible(me, p))) throw new FormError("볼 수 없는 페이먼트입니다. 본인이 올린 것과 팀장은 자기 팀 것만 볼 수 있습니다.");
    await projectFor(me, p.pro_num);
    const action = str(fd, "action") as PaymentAction;
    if (action === "delete" || !(action in DONE)) throw new FormError("알 수 없는 결재입니다.");
    const t = paymentTransition(action);
    // 반려 사유는 시스템 설정에 등록된 목록에서 고른다. 「기타(직접 입력)」일 때만 적은 글을 쓴다
    const reasonPick = str(fd, "reason_pick", 80);
    const reason = t.needsReason ? resolveReason(reasonPick, text(fd, "reason", 1000, "반려 사유"), (await getSettings()).rejectReasons) : "";
    if (t.needsReason && !reason) throw new FormError(reasonPick ? "반려 사유를 적어 주세요." : "반려 사유를 골라 주세요.");
    // 관리팀 승인 때 함께 보내는 지급예정일. 칸이 있는 화면에서 승인하면 칸의 값이 그대로 지급예정일이 된다
    // (비워서 승인하면 미리 저장해 둔 날짜도 지운다). 칸이 없는 승인은 저장해 둔 날짜를 건드리지 않는다.
    const withDue = action === "adminApprove" && fd.has("due_date");
    const dueRaw = withDue ? str(fd, "due_date", 20) : "";
    const due = parseYmd(dueRaw);
    if (dueRaw && !due) throw new FormError("지급예정일이 달력에 없는 날짜입니다. 다시 골라 주세요.");
    const stale = "이미 처리된 결재입니다. 화면을 새로 불러왔습니다.";
    if (!paymentActions(me, p).includes(action)) {
      if (already(p, action)) redirect(withMsg(back, stale));
      throw new FormError("지금은 이 결재를 할 수 없습니다. 앞 단계 결재가 끝났는지 확인해 주세요.");
    }
    const sent = str(fd, "_seen", 40);
    const after = withDue ? (due ? isoOf(due) : "") : undefined;
    const done = await applyPaymentAction(p.num, action, me, reason, sent ? (cur) => verOf(cur, PAYMENT_BODY) === sent : undefined, after);
    if (!done) redirect(withMsg(back, stale));
    let dueMsg = "";
    if (withDue) {
      const before = done.dueBefore ?? "";
      if (before !== after) {
        await audit(me, { kind: "payment", action: "수정", num: done.num, pro: done.pro_num, title: `P.NO ${done.num} · ${done.com_name ?? ""}`, before: { pay_due: showDate(before) }, after: { pay_due: showDate(after) } });
      }
      if (due) dueMsg = ` 지급예정일 ${dotOf(due)}.`;
    }
    let mail = "";
    if (t.needsReason) {
      try {
        mail = MAIL[await sendRejectMail(done, action, me.neo_name, reason)];
      } catch (e) {
        console.error("[mail]", e);
        mail = MAIL.failed;
      }
    }
    redirect(withMsg(back, DONE[action] + dueMsg + mail));
  }, "/payments");
}

export async function removePayment(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = safePath(str(fd, "back", 1000), "/payments");
    const p = await getPayment(num(fd, "num"));
    const after = (proNum?: number) => (back.startsWith("/payments/request") ? (proNum ? `/projects/${proNum}/lines` : "/payments") : back);
    if (!p) redirect(withMsg(after(), "이미 삭제된 페이먼트입니다."));
    if (!(await paymentVisible(me, p))) throw new FormError("볼 수 없는 페이먼트입니다. 본인이 올린 것과 팀장은 자기 팀 것만 볼 수 있습니다.");
    await projectFor(me, p.pro_num);
    if (!paymentActions(me, p).includes("delete")) throw new FormError("삭제할 수 없습니다. 작성자는 어느 단계든 승인이 나기 전까지, 경영관리는 대표 승인 전까지 지울 수 있습니다.");
    const done = await deletePayment(p.num, me);
    if (!done) redirect(withMsg(after(p.pro_num), "이미 삭제되었거나 그사이 승인이 나서 지울 수 없습니다.", "error"));
    await audit(me, { kind: "payment", action: "삭제", num: done.num, pro: done.pro_num, title: `P.NO ${done.num} · ${done.com_name ?? ""}`, before: done });
    redirect(withMsg(after(p.pro_num), "페이먼트를 삭제했습니다. 줄은 다시 '페이먼트등록' 상태가 됐습니다."));
  }, "/payments");
}

/**
 * 지급예정일만 저장 (관리팀만). 승인요청이 올라와 관리팀이 승인할 수 있을 때부터, 승인한 뒤에도 고친다.
 * 비워서 저장하면 지운다. 바꾼 내용은 변경 기록에 남는다.
 */
export async function savePayDue(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = safePath(str(fd, "back", 1000), "/payments");
    if (!isAdminTeam(me)) throw new FormError("지급예정일은 관리팀만 정할 수 있습니다.");
    const p = await getPayment(num(fd, "num"));
    if (!p) redirect(withMsg(back.startsWith("/payments/request") ? "/payments" : back, "페이먼트가 이미 삭제되었습니다.", "error"));
    const raw = str(fd, "due_date", 20);
    const due = parseYmd(raw);
    if (raw && !due) throw new FormError("지급예정일이 달력에 없는 날짜입니다. 다시 골라 주세요.");
    const no = "지급예정일은 승인요청이 올라온 뒤부터 저장할 수 있습니다. 화면을 새로 불러왔습니다.";
    if (!paymentDueEditable(me, p)) throw new FormError(no);
    const after = due ? isoOf(due) : "";
    const saved = await saveDueChecked(p.num, after, me);
    if (!saved) throw new FormError(no);
    if (saved.before === after) redirect(withMsg(back, after ? `지급예정일이 그대로입니다: ${showDate(after)} (P.NO ${p.num})` : "지급예정일이 그대로입니다."));
    await audit(me, { kind: "payment", action: "수정", num: p.num, pro: p.pro_num, title: `P.NO ${p.num} · ${p.com_name ?? ""}`, before: { pay_due: showDate(saved.before) }, after: { pay_due: showDate(after) } });
    redirect(withMsg(back, after ? `지급예정일을 저장했습니다: ${showDate(after)} (P.NO ${p.num})` : `지급예정일을 지웠습니다. (P.NO ${p.num})`));
  }, "/payments");
}
