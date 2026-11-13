"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { all, num, str, withMsg } from "@/lib/form";
import { isMgmt, type Member } from "@/lib/roles";
import {
  LINE_STATUS, parseQuoNums, paymentActions, paymentEditable, paymentTransition, projectLocked, requestTransition, TAX_OPTIONS,
  type PaymentAction,
} from "@/lib/rules";
import { getLines } from "@/lib/repo/lines";
import { leaderIdForSubteam } from "@/lib/repo/members";
import {
  applyPaymentAction, deletePayment, getPayment, paymentForLine, requestPayment, savePayment, type Payment,
} from "@/lib/repo/payments";
import { sendRejectMail } from "@/lib/mail";

const canWrite = (me: Member, p: Payment) => (p.pay_wirteid ?? "").trim() === me.neo_id || isMgmt(me);

/** 지급요청서 저장 (옛 poppaymentsubmit). 세부사항(비고)은 꼭 적어야 한다 (10-23 결정). */
export async function savePaymentAction(fd: FormData) {
  const me = await requireUser();
  const existing = num(fd, "num") ? await getPayment(num(fd, "num")) : undefined;
  const proNum = existing?.pro_num ?? num(fd, "pro_num");
  const p = await projectFor(me, proNum);
  const lineNums = existing ? parseQuoNums(existing.quo_num) : [...new Set(all(fd, "line").map(Number).filter((n) => n > 0))];
  const back = existing
    ? `/payments/request?num=${existing.num}`
    : `/payments/request?pro_num=${proNum}${lineNums.map((n) => `&line=${n}`).join("")}`;

  if (existing && !paymentEditable(existing)) redirect(withMsg(back, "팀장 승인이 난 지급요청서는 고칠 수 없습니다.", "error"));
  if (existing && !canWrite(me, existing)) redirect(withMsg(back, "작성자만 고칠 수 있습니다.", "error"));
  if (!existing && projectLocked(p)) redirect(withMsg(back, "관리팀·대표 승인이 끝난 프로젝트입니다.", "error"));
  const lines = await getLines(proNum, lineNums);
  if (!lines.length || lines.length !== lineNums.length) redirect(withMsg(back, "지급요청할 줄을 찾을 수 없습니다.", "error"));
  const companies = [...new Set(lines.map((l) => (l.quo_company ?? "").trim()))];
  if (companies.length !== 1 || !companies[0]) redirect(withMsg(back, "묶음 지급요청은 업체명이 같은 줄끼리만 할 수 있습니다. 업체명이 빈 줄은 먼저 채워 주세요.", "error"));
  if (!existing) {
    for (const l of lines) {
      if ((l.pay_status ?? LINE_STATUS.registered).trim() !== LINE_STATUS.registered)
        redirect(withMsg(back, `${l.num}번 줄은 이미 지급요청 중입니다.`, "error"));
      if (await paymentForLine(proNum, l.num)) redirect(withMsg(back, `${l.num}번 줄은 이미 지급요청서가 있습니다.`, "error"));
    }
  }

  const input = {
    pay_money: str(fd, "pay_money", 45),
    tax: str(fd, "tax", 45),
    pay_name: str(fd, "pay_name", 45),
    pay_phone: str(fd, "pay_phone", 45),
    pay_date: str(fd, "pay_date", 45),
    pay_account: str(fd, "pay_account", 200),
    remark: str(fd, "pay_remark", 2000),
  };
  if (!input.pay_money.replace(/[^0-9]/g, "")) redirect(withMsg(back, "금액을 입력해 주세요.", "error"));
  if (!input.remark) redirect(withMsg(back, "세부사항을 적어 주세요. 무엇에 대한 지급인지 알 수 있어야 합니다.", "error"));
  if (input.tax && !(TAX_OPTIONS as readonly string[]).includes(input.tax)) redirect(withMsg(back, "세금 구분이 올바르지 않습니다.", "error"));

  const leaderId = await leaderIdForSubteam(me.neo_subteam);
  const id = await savePayment({ existing, proNum, lineNums, company: companies[0], input, writer: me, leaderId });
  redirect(withMsg(`/payments/request?num=${id}`, "저장했습니다. 내용을 확인한 뒤 승인요청을 눌러 주세요."));
}

/** 승인요청 (옛 payrequest): 요청자 등급에 따라 본인 단계까지 자동 통과 */
export async function requestPaymentAction(fd: FormData) {
  const me = await requireUser();
  const p = await getPayment(num(fd, "num"));
  if (!p) redirect(withMsg("/payments", "지급요청서를 찾을 수 없습니다.", "error"));
  await projectFor(me, p.pro_num);
  const back = `/payments/request?num=${p.num}`;
  if (!paymentEditable(p)) redirect(withMsg(back, "이미 팀장 승인이 났습니다.", "error"));
  if (!canWrite(me, p)) redirect(withMsg(back, "작성자만 승인요청할 수 있습니다.", "error"));
  if (!(p.remark ?? "").trim()) redirect(withMsg(back, "세부사항을 적어 저장한 뒤 요청해 주세요.", "error"));
  const t = requestTransition(me, await leaderIdForSubteam(me.neo_subteam));
  if (!t.REQ_MANAGER_ID) redirect(withMsg(back, "팀장을 찾을 수 없습니다. 직원 현황에서 팀장을 지정해 주세요.", "error"));
  await requestPayment(p, t, me);
  redirect(withMsg(back, "승인요청했습니다."));
}

const DONE: Record<Exclude<PaymentAction, "delete">, string> = {
  leaderApprove: "팀장 승인했습니다.",
  leaderReject: "반려했습니다.",
  adminApprove: "관리팀 승인했습니다.",
  adminReject: "반려했습니다.",
  ceoApprove: "대표 승인했습니다.",
  ceoReset: "승인을 되돌리고 반려했습니다.",
};

export async function decidePayment(fd: FormData) {
  const me = await requireUser();
  const p = await getPayment(num(fd, "num"));
  const back = str(fd, "back", 1000) || "/payments";
  if (!p) redirect(withMsg(back, "지급요청서를 찾을 수 없습니다.", "error"));
  await projectFor(me, p.pro_num);
  const action = str(fd, "action") as PaymentAction;
  if (action === "delete" || !paymentActions(me, p).includes(action)) redirect(withMsg(back, "지금 이 결재를 할 수 없습니다.", "error"));
  const reason = str(fd, "reason", 1000);
  const t = paymentTransition(action);
  if (t.needsReason && !reason) redirect(withMsg(back, "반려 사유를 적어 주세요.", "error"));
  await applyPaymentAction(p, action, me, reason);
  if (t.needsReason) await sendRejectMail(p, action, me.neo_name, reason);
  redirect(withMsg(back, DONE[action]));
}

export async function removePayment(fd: FormData) {
  const me = await requireUser();
  const p = await getPayment(num(fd, "num"));
  const back = str(fd, "back", 1000) || "/payments";
  if (!p) redirect(withMsg(back, "지급요청서를 찾을 수 없습니다.", "error"));
  await projectFor(me, p.pro_num);
  if (!paymentActions(me, p).includes("delete")) redirect(withMsg(back, "삭제할 권한이 없습니다.", "error"));
  await deletePayment(p, me);
  redirect(withMsg(back.startsWith("/payments/request") ? `/projects/${p.pro_num}/lines` : back, "지급요청서를 삭제했습니다. 줄은 다시 '페이먼트등록' 상태가 됐습니다."));
}
