"use server";
import { newRequestStop, nextToRequest } from "./newRequest";
import { afterSave } from "@/lib/afterSave";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor, projectOfPayment } from "@/lib/guards";
import { all, backOf, FormError, idOf, intOf, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { OTHER_REJECTED, rejectedByMe } from "@/lib/repo/projects";
import { dotOf, isoOf, parseYmd, showDate, toIso } from "@/lib/dates";
import { approverSubteam, canSeeProject, isAdminTeam, isCeo, sameId, type Member } from "@/lib/roles";
import {
  noLeaderText, isRejectAction, paymentActions, paymentStage, paymentStateReason, payoutPassed, payoutPassedText, paymentDueEditable, paymentEditable, payStatusKind, PAY_CONTACT_MAX, requestTransition,
  type PaymentAction,
} from "@/lib/rules";
import { holdMemberById, leaderIdForSubteam } from "@/lib/repo/members";
import {
  applyPaymentAction, CANNOT_WRITE, canSeePayment, canWritePayment, deletePayment, dropFrozenCalc, DUE_ADMIN_ONLY, execSum, getPayment, nextAwaiting, LINES_CHANGED, PAYMENT_VER, paymentForLine, saveDueChecked, savePayment, savePaymentAmount, type Payment, type RequestStep,
} from "@/lib/repo/payments";
import { sendRejectMail, type MailResult } from "@/lib/mail";
import { getSettings } from "@/lib/settings";
import { taxSaveBlock } from "@/lib/settingsRules";
import { QUO_NUM_LEN } from "@/lib/schema";
import { auditView } from "@/lib/audit";
import { josa } from "@/lib/josa";
import { readReason } from "@/lib/readReason";
import { reasonMissing, resolveReason } from "@/lib/reasons";
import { dateReasonOf, saveDateReason } from "@/lib/repo/paymentNotes";
import { accountDigits, joinAccount, matchAccount, normalizeAccountNo, normalizeBank } from "@/lib/bankAccount";
import { accountComplete, partnersByCompany, savePaymentAccount } from "@/lib/repo/accounts";
import { askNoDue, askOdd, taxPickProblem } from "@/lib/oddValues";
import { savePaymentPartner } from "@/lib/repo/paymentPartner";
import { getLines } from "@/lib/repo/lines";
import type { Project } from "@/lib/repo/projects";
import { MAX_BIG, toInt, won } from "@/lib/money";
import { yes } from "@/lib/flags";
import { sameVer, STALE_SAVE, verOf } from "@/lib/ver";
import { findRule, payAmountProblem, taxNameOf } from "@/lib/taxFormula";
import { logError } from "@/lib/log";
import { DUE_OLD_SCREEN, dueKeptText, dueLateText, type DueAsk } from "@/lib/payDue";
import { dueOf } from "@/lib/repo/paymentDue";
import { ROUND_FIELD } from "@/lib/round";
import { attachDrafts, checkFilesSeen } from "@/lib/repo/paymentFiles";
import type { Db } from "@/lib/db";

/**
 * 승인요청 때 어디까지 자동 통과할지는 "지급요청서 등록자"의 등급으로 정한다.
 * 관리팀·대표가 직원이 쓴 건을 대신 요청해도 그 직원 팀의 팀장 결재부터 시작한다.
 * 결재할 팀장은 roles.approverSubteam 의 팀장이다: 등록자가 그 프로젝트를 볼 수 있으면 등록자 팀,
 * 등록자 계정이 없어졌거나 다른 팀으로 옮겨 프로젝트를 볼 수 없으면 프로젝트 담당 팀 (2026-12-17 결정).
 * 결재할 팀장이 없으면 승인요청을 막는다. 다른 팀 팀장에게 보내지 않는다(프로젝트 승인요청과 같은 규칙, 2026-12-17 결정).
 */
async function stepFor(writerId: string | null, p: Project, actor: Member, c: Db): Promise<RequestStep> {
  // 저장 트랜잭션 안에서 정한다: p 는 잠근 프로젝트, actor 는 저장이 자격을 다시 본 사람(holdActorRole), 등록자는 줄을 잡고 읽는다.
  // 저장을 누른 뒤 등록자의 팀·역할이나 담당 팀·팀장이 바뀌어도 옛 자격으로 팀장 단계를 저절로 통과하지 않게
  const writer = writerId ? await holdMemberById(writerId.trim(), c) : undefined;
  const team = approverSubteam(writer, p);
  const leaderId = await leaderIdForSubteam(team, c);
  const t = { ...requestTransition(writer, leaderId, actor), managerName: writer?.neo_name };
  if (!t.REQ_MANAGER_ID) {
    throw new FormError(noLeaderText(team, "request"));
  }
  return t;
}

/** 지급요청서 저장 (옛 poppaymentsubmit). 세부사항(비고)은 꼭 적어야 한다 (10-23 결정). intent=request 면 저장하고 바로 승인요청. */
export async function savePaymentAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const payNum = num(fd, "num");
    const picked = [...new Set(all(fd, "line").map(idOf).filter((n) => n > 0))];
    // 같은 등록이 다시 온 것인지는 다른 검사보다 먼저 본다: 방금 내가 올린 것 때문에 막혔다고 알리지 않게
    if (!payNum && !(await firstTime(fd, { single: true }))) {
      const pro = num(fd, "pro_num");
      const made = picked.length ? await paymentForLine(pro, picked[0]) : undefined;
      redirect(withMsg(made ? `/payments/request?num=${made.num}` : `/projects/${pro}/lines`, "이미 저장되었습니다. 저장이 두 번 전송되어 한 장만 만들었습니다."));
    }
    const existing = payNum ? await getPayment(payNum) : undefined;
    if (payNum && !existing) redirect(withMsg("/payments", "페이먼트가 이미 삭제되었습니다.", "error"));
    const p = existing ? await projectOfPayment(me, existing) : await projectFor(me, num(fd, "pro_num"));
    const proNum = p.pro_num;
    const lineNums = existing ? existing.line_nums : picked;
    const linesPage = `/projects/${proNum}/lines`;
    if (!lineNums.length) redirect(withMsg(linesPage, "페이먼트로 올릴 항목을 선택해 주세요.", "error"));

    if (existing && !paymentEditable(existing)) throw new FormError("승인이 난 페이먼트는 수정할 수 없습니다.");
    if (existing && !canWritePayment(me, existing)) throw new FormError(CANNOT_WRITE);
    // 저장된 값과 견주는 칸(세금 구분·지급희망일 사유)이 막히면, 화면을 연 뒤 남이 고쳐서인지부터 가려 알린다. 여기서 바로 멈추지는 않는다:
    // 묶인 항목도 이 지문에 들어 있어, 실행가·업체가 바뀌었다는 더 자세한 안내(savePayment)를 가린다
    const changed = !!existing && !sameVer(str(fd, "_ver", 40), verOf(existing, PAYMENT_VER));
    if (!existing && lineNums.join(",").length > QUO_NUM_LEN)
      throw new FormError(`한 페이먼트에 묶은 항목이 너무 많습니다(${lineNums.length}건). 항목을 나눠 두 장으로 요청해 주세요.`);

    // 새로 쓸 수 없게 됐으면(다른 사람이 먼저 만듦·업체가 바뀜) 쓰던 요청서를 거치지 않고 갈 곳으로 바로 보낸다
    const stopNew = async () => {
      const to = existing ? null : await newRequestStop({ me, project: p, proNum, lineNums, lines: await getLines(proNum, lineNums), typed: true });
      if (to) redirect(to);
    };
    await stopNew();

    const dateRaw = str(fd, "pay_date", 45);
    const date = parseYmd(dateRaw);
    if (dateRaw && !date) throw new FormError("지급희망일이 달력에 없는 날짜입니다. 다시 선택해 주세요.");
    // 날짜로 읽을 수 없는 옛 지급희망일은 날짜 칸을 건드리지 않았으면 원문과 사유를 그대로 둔다. 저장된 글과 같을 때만 받는다
    const oldDate = date ? "" : str(fd, "pay_date_raw", 45);
    if (oldDate && (toIso(oldDate) || oldDate !== (existing?.pay_date ?? "").trim())) throw new FormError("저장된 지급희망일이 바뀌었습니다. 화면을 새로 불러온 뒤 다시 저장해 주세요.");
    const acc = {
      bank: normalizeBank(text(fd, "bank", 30, "은행")),
      account: normalizeAccountNo(text(fd, "account_no", 40, "계좌번호")),
      holder: text(fd, "holder", 100, "예금주"),
    };
    const typedNo = str(fd, "account_no", 40);
    if (typedNo && /[^0-9\s-]/.test(typedNo)) throw new FormError("계좌번호에는 숫자와 - 만 입력해 주세요.");
    if (!accountComplete(acc)) throw new FormError("은행·계좌번호·예금주를 모두 입력해 주세요. 셋 중 하나라도 비면 페이먼트를 저장할 수 없습니다.");
    if (accountDigits(acc.account) < 6) throw new FormError("계좌번호가 너무 짧습니다. 다시 확인해 주세요.");
    // 세금을 고르지 않으면 지급 금액을 셈할 수 없다: 금액보다 먼저 알린다
    const noTax = taxPickProblem(str(fd, "tax", 45));
    if (noTax) throw new FormError(noTax);
    const input = {
      pay_money: intOf(fd.get("pay_money"), "지급 금액", { max: MAX_BIG }).toLocaleString("ko-KR"),
      tax: str(fd, "tax", 45),
      pay_name: text(fd, "pay_name", PAY_CONTACT_MAX, "업체 담당자"),
      pay_phone: text(fd, "pay_phone", PAY_CONTACT_MAX, "연락처"),
      pay_date: date ? dotOf(date) : oldDate,
      // 옛 칸(45자)에는 「은행 계좌번호 예금주」를 한 줄로, 나눈 값은 app_payment_account 에 따로 둔다
      pay_account: joinAccount(acc).slice(0, 45),
      remark: text(fd, "pay_remark", 2000, "세부사항"),
    };
    if (input.pay_money === "0") throw new FormError("지급 금액을 입력해 주세요.");
    // 화면에서 확정한 공급가·세액도 함께 저장한다. 다시 열었을 때와 인쇄본이 같은 숫자를 쓴다
    const BIG = MAX_BIG;
    // 공급가·세액도 지급 금액처럼 0 이상 (돌려받는 돈은 견적 줄의 조정 줄로 적는다)
    const supply = intOf(fd.get("supply"), "공급가", { max: BIG });
    const taxAmount = intOf(fd.get("tax_amount"), "세액", { max: BIG });
    if (!input.remark) throw new FormError("세부사항을 입력해 주세요. 무엇에 대한 지급인지 알 수 있어야 합니다.");
    const st = await getSettings();
    const taxBlocked = taxSaveBlock(st);
    if (taxBlocked) throw new FormError(taxBlocked);
    // 지급희망일을 적으면 사유를 고른다. 사유 없이 저장된 옛 요청서는 날짜를 그대로 두는 동안 그냥 둔다.
    const prevReason = existing ? await dateReasonOf(existing.num) : "";
    let dateReason = oldDate ? prevReason : "";
    if (date) {
      const pick = str(fd, "date_reason_pick", 80);
      dateReason = resolveReason(pick, text(fd, "date_reason_text", 200, "지급희망일 사유"), st.payDateReasons);
      const untouchedOld = !!existing && !prevReason && toIso(existing.pay_date) === isoOf(date);
      if (!dateReason && !untouchedOld) throw new FormError(changed ? STALE_SAVE : pick ? reasonMissing(pick, "지급희망일 사유") : "지급희망일을 입력하면 사유를 선택해 주세요.");
    }
    // 세금 구분은 설정 목록에 있는 이름만 받는다. 옛 요청서는 저장돼 있던 이름(비어 있었으면 「없음」)을 그대로 둘 수 있다.
    const keptTax = existing ? taxNameOf(existing.tax) : null;
    if (!st.taxOptions.includes(input.tax) && input.tax !== keptTax) throw new FormError(changed ? STALE_SAVE : "세금 구분을 다시 선택해 주세요.");
    const amountProblem = payAmountProblem(findRule(st.taxRules, input.tax), supply, taxAmount, toInt(input.pay_money));
    if (amountProblem) throw new FormError(amountProblem);
    // 화면을 연 뒤에 줄의 실행가가 바뀌었으면 옛 금액으로 저장하지 않는다. 돌아간 화면은 금액만 새 실행가로 채우고, 적던 다른 칸은 그대로 되채운다(payments.LinesChanged)
    const lineSum = execSum(await getLines(proNum, lineNums));
    const seenSum = str(fd, "_line_sum", 20);
    // 빈 값(화면이 보내지 않음)은 「같음」이 아니다: 지문과 같은 규칙(ver.sameVer). 예전엔 빈 값이면 비교를 건너뛰어 옛 금액으로 저장됐다
    if (!sameVer(seenSum, String(lineSum))) throw new FormError(LINES_CHANGED);

    const wantRequest = str(fd, "intent") === "request";
    const waiting = !!existing && yes(existing.PAY_STATUS);
    const saved = wantRequest ? "저장하고 승인요청했습니다." : waiting ? "저장했습니다. 결재 대기 중인 페이먼트라 결재자는 수정한 내용을 보게 됩니다." : "저장했습니다. 아직 승인요청 전입니다. 「저장하고 승인요청」을 눌러야 결재가 시작됩니다.";
    let said = saved;
    const id = await savePayment({
      existing,
      proNum,
      lineNums,
      input,
      writer: me,
      leaderId: await leaderIdForSubteam(approverSubteam(me, p)),
      request: wantRequest ? (pay, project, c) => stepFor(pay.pay_wirteid, project, me, c) : undefined,
      taxRules: st.taxRules,
      actor: me,
      lineSum,
      // 입금 계좌를 고른 업체·화면을 열 때의 지문: 줄을 잠근 뒤 확인한다(업체가 바뀌었으면 화면을 다시 열어 새 업체 것으로 채운다)
      payeeCompany: str(fd, "_payee_company", 200),
      payeeSeen: str(fd, "_payee_seen", 40),
      ver: existing ? str(fd, "_ver", 40) : undefined,
      // 계좌·확정 금액·사유는 페이먼트 저장·승인요청과 한 번에 저장한다(하나라도 실패하면 모두 저장하지 않음)
      alsoSave: async (id, c) => {
        await savePaymentAccount(id, acc, c);
        await savePaymentPartner(id, async (co) => (await partnersByCompany([co], c)).get(co) ?? [], (x) => ["same", "holder"].includes(matchAccount(acc, [x.acc]) ?? ""), c);
        await savePaymentAmount(id, supply, taxAmount, lineSum, c);
        // 다시 저장한 페이먼트는 지금 세금 식으로 본다 (식을 바꾸기 전에 적어 둔 금액은 버린다)
        await dropFrozenCalc(id, c);
        if (dateReason !== prevReason) await saveDateReason(id, dateReason, c);
        // 저장하기 전에 올려 둔 증빙을 이 페이먼트에 붙인다
        const others = existing ? "" : (await attachDrafts(me, proNum, lineNums, id, c)).others;
        // 저장하는 사람이 본 증빙 그대로일 때만: 다른 기기에서 더하거나 제외한 것을 모르고 승인요청하지 않게
        await checkFilesSeen(id, str(fd, "_files", 1000), c);
        said = saved + (others ? ` 같은 항목에 ${others}는 이 페이먼트에 포함되지 않았습니다. 필요하면 다시 첨부해 주세요.` : "");
        // 새로 만든 페이먼트로 가는 길을 저장과 함께 적는다: 다시 보낸 사람도 그 페이먼트를 본다
        if (!existing) keepResult(said, `/payments/request?num=${id}`);
      },
    }).catch(async (e) => {
      // 줄을 잠근 뒤에야 다른 사람이 먼저 만든 것을 알았다
      if (e instanceof FormError) await stopNew();
      throw e;
    });
    // 같은 프로젝트에 더 올릴 항목이 있으면 안내 옆에 「다음 항목 올리기」. 저장은 끝났으므로 찾지 못해도 저장 안내는 그대로 보낸다
    const more = canSeeProject(me, p) ? await nextToRequest(me, p, proNum, lineNums).catch((e) => void logError("payment", "다음에 올릴 항목을 찾지 못함", e)) : undefined;
    redirect(afterSave(`/payments/request?num=${id}`, said, more ? { kind: "more", id: more } : undefined));
  }, "/payments");
}

const DONE: Record<Exclude<PaymentAction, "delete">, string> = {
  leaderApprove: "팀장 승인했습니다.",
  leaderReject: "반려했습니다.",
  adminApprove: "관리팀 승인했습니다.",
  adminReject: "반려했습니다.",
  ceoApprove: "대표 승인했습니다.",
  ceoReset: "반려했습니다. 모든 단계의 승인이 해제되었습니다.",
  requestCancel: "승인요청을 취소했습니다. 수정한 뒤 다시 승인요청해 주세요.",
};
const MAIL: Record<MailResult, string> = {
  sent: " 등록자에게 반려 메일을 보냈습니다.",
  noaddr: " 등록자 메일 주소가 등록되어 있지 않아 메일은 보내지 못했습니다. 등록자에게 반려 사실을 직접 전달해 주세요.",
  nosmtp: " 메일 발송 설정이 아직 없어 메일은 보내지 않았습니다. 등록자에게 반려 사실을 직접 전달해 주세요.",
  off: " 반려 메일 발송이 꺼져 있어 메일은 보내지 않았습니다. 등록자에게 반려 사실을 직접 전달해 주세요.",
  unknown: " 메일 서버의 응답이 끊겨 반려 메일이 발송되었는지 확인하지 못했습니다. 등록자에게 반려 사실을 직접 전달해 주세요.",
  failed: " 메일 발송에 실패했습니다. 등록자에게 반려 사실을 직접 전달해 주세요.",
};
const already = (p: Payment, a: PaymentAction) =>
  a === "leaderApprove" ? yes(p.REQ_MANAGER) : a === "adminApprove" ? yes(p.REQ_ADMIN) : a === "ceoApprove" ? yes(p.REQ_CEO) : a === "requestCancel" ? payStatusKind(p.PAY_STATUS) === "" : payStatusKind(p.PAY_STATUS) === "R";
/** 처리 안내 끝에 붙이는 이름: 여러 건을 잇달아 처리할 때 방금 것이 무엇인지 알게 */
const nameOf = (p: Payment) => ` (P.NO ${p.num} · ${p.com_name ?? ""} · ${won(p.pay_money ?? "")}원)`;

/** 누른 결재를 지금 할 수 없는 까닭. 상태를 말하는 글은 rules.paymentStateReason 하나이고, 상태로는 알 수 없는 두 가지만 여기서 더한다 */
function refusal(me: Member, p: Payment, a: PaymentAction): string {
  if (a === "ceoReset" && isCeo(me) && payoutPassed(p)) return payoutPassedText(p.due_date);
  if (a === "requestCancel" && paymentStage(p) === "open")
    return sameId(p.pay_wirteid, me.neo_id)
      ? "이미 승인되어 요청을 취소할 수 없습니다. 수정할 것이 있으면 결재자에게 반려를 요청해 주세요."
      : "본인이 올린 페이먼트만 요청을 취소할 수 있습니다.";
  // 다음 결재를 기다리는 중이면 내가 누른 것이 이미 처리됐다는 말부터 한다(나머지 상태는 까닭이 스스로 말한다)
  const done = already(p, a) && paymentStage(p) === "open" ? "이미 처리된 결재입니다. " : "";
  return `${done}${paymentStateReason(p)} 화면을 새로 불러왔습니다.`;
}

/**
 * 처리한 뒤 돌아갈 화면. 요청서 화면이면 지금도 볼 수 있는지 다시 본다: 등록자가 팀을 옮긴 건은 결재가 끝나는 순간 팀장이 볼 수 없게 되어,
 * 승인은 됐는데 오류 화면이 떴다. 볼 수 없으면 결재 대기로 간다.
 */
async function landing(me: Member, back: string, num: number): Promise<string> {
  if (!back.startsWith("/payments/request")) return back;
  const p = await getPayment(num);
  return p && canSeePayment(me, p) ? back : "/inbox";
}

/** 화면의 지급예정일 칸(components/PayDueField): 날짜와, 화면이 본 값(round.dueSeenOf 「차례/날짜」)·칸에 미리 넣어 준 날짜 */
function readDue(fd: FormData): DueAsk {
  const seen = str(fd, "_due_seen", 40);
  // 차례 없이 날짜만 보내는 화면도 배포 전에 열어 둔 것이다
  if (!/^\d+\//.test(seen) || !fd.has("_due_shown")) throw new FormError(DUE_OLD_SCREEN);
  const raw = str(fd, "due_date", 20);
  const due = parseYmd(raw);
  if (raw && !due) throw new FormError("지급예정일이 달력에 없는 날짜입니다. 다시 선택해 주세요.");
  return { iso: due ? isoOf(due) : "", seen, shown: str(fd, "_due_shown", 20) };
}

export async function decidePayment(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = backOf(fd, "/payments");
    const p = await getPayment(num(fd, "num"));
    if (!p) redirect(withMsg(back.startsWith("/payments/request") ? "/payments" : back, "페이먼트가 이미 삭제되었습니다.", "error"));
    await projectOfPayment(me, p);
    const action = str(fd, "action") as PaymentAction;
    if (action === "delete" || !(action in DONE)) throw new FormError("알 수 없는 결재입니다.");
    const needsReason = isRejectAction(action);
    // 반려 사유는 시스템 설정에 등록된 목록에서 고른다. 「기타(직접 입력)」일 때만 적은 글을 쓴다
    const reason = needsReason ? readReason(fd, "반려 사유", (await getSettings()).rejectReasons) : "";
    // 관리팀 승인 때 함께 보내는 지급예정일. 칸이 있는 화면에서 승인하면 칸의 값이 그대로 지급예정일이 된다
    // (비워서 승인하면 미리 저장해 둔 날짜도 지운다). 칸이 없는 승인은 저장해 둔 날짜를 건드리지 않는다.
    const due = action === "adminApprove" && fd.has("due_date") ? readDue(fd) : undefined;
    // 이 결재를 저장하지 않았다. 하려던 결재가 이미 되어 있고(두 번 누름 등) 잃는 것이 없을 때만 안내로, 아니면 오류로 까닭을 알린다.
    // 함께 보낸 날짜나 고른 반려 사유가 저장되지 않았으면 오류로 돌려보낸다(완료 안내로 보내면 저장된 줄 알고 버린다)
    const refuse = async (now: Payment) => {
      const lost = due ? dueLateText(await dueOf(now.num), due) : "";
      if (lost) throw new FormError(lost);
      const done = already(now, action);
      if (done && needsReason && !(await rejectedByMe("payment", now.num, me, reason))) throw new FormError(OTHER_REJECTED);
      return redirect(withMsg(await landing(me, back, now.num), refusal(me, now, action), done ? undefined : "error"));
    };
    const mine = paymentActions(me, p);
    if (!mine.includes(action)) return refuse(p);
    askOdd(fd, askNoDue(action, due ? due.iso : p.due_date));
    // 결재자가 본 내용의 지문. 비어 있으면 승인을 받지 않는다(applyPaymentAction 이 잠근 뒤 지금 내용과 견준다)
    const done = await applyPaymentAction(p.num, action, me, reason, str(fd, "_seen", 40), due, str(fd, ROUND_FIELD, 20));
    if (!done) {
      const now = await getPayment(p.num);
      if (now) return refuse(now);
      return redirect(withMsg(back.startsWith("/payments/request") ? "/payments" : back, "페이먼트가 이미 삭제되었습니다.", "error"));
    }
    let dueMsg = "";
    if (due) {
      const after = done.dueAfter ?? "";
      // 보낸 날짜와 다르면 다른 사람이 바꾼 날짜를 그대로 둔 것이다(payDue.decideDue)
      if (after !== due.iso) dueMsg = ` ${dueKeptText(after)}`;
      else if (after) dueMsg = ` 지급예정일 ${showDate(after)}.`;
    }
    // 시키지 않은 조정 항목이 생겼으니 승인한 사람에게 알린다. 사람이 이미 넣은 조정이 있으면 같은 차이가 두 번 들어갔을 수 있다
    const auto = done.auto ? ` 승인한 금액이 실행가와 달라 조정 항목 ${won(done.auto.amount)}원이 자동으로 추가되었습니다.${done.auto.own ? " 이 프로젝트에 직접 입력한 조정 항목과 겹치는지 확인해 주세요. 겹치면 관리팀이 「조정 항목 추가」로 반대 금액을 입력해야 합니다." : ""}` : "";
    let mail = "";
    if (needsReason) {
      try {
        mail = MAIL[await sendRejectMail(done, action, me.neo_name, reason)];
      } catch (e) {
        logError("mail", "반려 메일을 보내지 못함", e);
        mail = MAIL.failed;
      }
    }
    // 요청서에서 내 차례의 결재를 마쳤으면 다음 결재 건을 바로 연다(결재 대기와 같은 차례). 목록에서 눌렀거나 다음 건이 없으면 있던 화면 그대로
    const next = back.startsWith("/payments/request") && mine.some((a) => a.endsWith("Approve")) ? await nextAwaiting(done.num, me) : null;
    const to = next ? `/payments/request?num=${next.num}` : await landing(me, back, done.num);
    redirect(withMsg(to, DONE[action] + (done.ceoPassed ? " 대표가 올린 페이먼트라 결재가 모두 끝났습니다." : "") + auto + dueMsg + mail + nameOf(done) + (next ? " 다음 결재 건을 열었습니다." : "")));
  }, "/payments");
}

export async function removePayment(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = backOf(fd, "/payments");
    const p = await getPayment(num(fd, "num"));
    let linesOpen = false; // 팀을 옮긴 등록자는 본인 페이먼트만 볼 수 있어, 지운 뒤 프로젝트 화면으로 보내면 「권한이 없습니다」가 나온다
    const after = (proNum?: number) => (back.startsWith("/payments/request") ? (proNum && linesOpen ? `/projects/${proNum}/lines` : "/payments") : back);
    if (!p) redirect(withMsg(after(), "이미 삭제된 페이먼트입니다."));
    linesOpen = canSeeProject(me, await projectOfPayment(me, p));
    if (!paymentActions(me, p).includes("delete")) throw new FormError("삭제할 수 없습니다. 등록자는 어느 단계든 승인이 나기 전까지, 관리팀·대표는 대표 승인 전까지 삭제할 수 있습니다.");
    const done = await deletePayment(p.num, me, str(fd, "_ver", 40), str(fd, "_files", 1000));
    if (!done) redirect(withMsg(after(p.pro_num), "이미 삭제되었거나 그사이 승인이 나서 삭제할 수 없습니다.", "error"));
    redirect(withMsg(after(p.pro_num), `페이먼트를 삭제했습니다.${Number(p.lines_gone) ? "" : " 항목은 다시 '페이먼트등록' 상태가 됐습니다."}${done.undone ? ` 금액 정정으로 추가된 조정 항목을 되돌려 실행금액이 ${won(Math.abs(done.undone))}원 ${done.undone > 0 ? "늘었습니다" : "줄었습니다"}.` : ""}`));
  }, "/payments");
}

/**
 * 지급예정일만 저장 (관리팀만). 승인요청이 올라와 관리팀이 승인할 수 있을 때부터, 승인한 뒤에도 고친다.
 * 비워서 저장하면 지운다. 바꾼 내용은 변경 기록에 남는다.
 */
export async function savePayDue(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = backOf(fd, "/payments");
    if (!isAdminTeam(me)) throw new FormError(DUE_ADMIN_ONLY);
    const p = await getPayment(num(fd, "num"));
    if (!p) redirect(withMsg(back.startsWith("/payments/request") ? "/payments" : back, "페이먼트가 이미 삭제되었습니다.", "error"));
    const ask = readDue(fd);
    const no = "지급예정일은 승인요청이 올라온 뒤부터 저장할 수 있습니다. 화면을 새로 불러왔습니다.";
    if (!paymentDueEditable(me, p)) throw new FormError(no);
    const saved = await saveDueChecked(p.num, ask, me);
    if (!saved) throw new FormError(no);
    const { after } = saved;
    if (saved.kept) redirect(withMsg(back, `${dueKeptText(after)} (P.NO ${p.num})`));
    if (saved.before === after) redirect(withMsg(back, after ? `지급예정일이 그대로입니다: ${showDate(after)} (P.NO ${p.num})` : "지급예정일이 그대로입니다."));
    redirect(withMsg(back, after ? `지급예정일을 저장했습니다: ${showDate(after)} (P.NO ${p.num})` : `지급예정일을 삭제했습니다. (P.NO ${p.num})`));
  }, "/payments");
}

/**
 * 페이먼트 인쇄 기록(「열람」). 인쇄 단추와 브라우저 인쇄(Ctrl+P) 모두 화면의 PrintSeen 이 부른다.
 * 볼 수 없는 페이먼트면 남기지 않는다. 실패해도 인쇄는 그대로 된다.
 */
export async function notePaymentPrint(payNum: number) {
  const me = await requireUser();
  const p = Number.isInteger(payNum) && payNum > 0 ? await getPayment(payNum) : undefined;
  if (!p || !canSeePayment(me, p)) return;
  await auditView(me, { kind: "payment", num: p.num, pro: p.pro_num, title: `P.NO ${p.num} · ${p.com_name ?? ""}`, note: "인쇄" });
}
