import nodemailer from "nodemailer";
import { getMemberById } from "./repo/members";
import { logMail, type Payment } from "./repo/payments";
import { getProject } from "./repo/projects";

const STEP_NAME: Record<string, string> = {
  leaderReject: "팀장",
  adminReject: "관리팀",
  ceoReset: "대표",
};

export function rejectMail(opts: {
  payment: Pick<Payment, "num" | "com_name" | "pay_money" | "pay_date">;
  projectName: string;
  step: string;
  actorName: string;
  reason: string;
  writerName: string;
}) {
  const stepName = STEP_NAME[opts.step] ?? "";
  const subject = `[PLANT8 인트라넷] 지급요청 P.NO ${opts.payment.num} ${stepName} 반려`;
  const text = [
    `${opts.writerName}님,`,
    "",
    `올리신 지급요청이 ${stepName} 단계에서 반려되었습니다.`,
    "",
    `- 지급요청 번호: ${opts.payment.num}`,
    `- 프로젝트: ${opts.projectName}`,
    `- 업체: ${opts.payment.com_name ?? ""}`,
    `- 금액: ${opts.payment.pay_money ?? ""}원`,
    `- 지급희망일: ${opts.payment.pay_date ?? ""}`,
    `- 반려한 사람: ${opts.actorName}`,
    `- 반려 사유: ${opts.reason}`,
    "",
    "인트라넷의 페이먼트 화면에서 내용을 고친 뒤 다시 승인요청해 주세요.",
  ].join("\n");
  return { subject, text };
}

export type MailResult = "sent" | "noaddr" | "nosmtp" | "failed";

/** 반려 메일. SMTP가 설정되지 않았거나 받는 사람 메일이 없으면 보내지 않고 기록만 남긴다. 결과를 돌려줘 화면에 알린다. */
export async function sendRejectMail(p: Payment, step: string, actorName: string, reason: string): Promise<MailResult> {
  const writer = p.pay_wirteid ? await getMemberById(p.pay_wirteid.trim()) : undefined;
  const project = await getProject(p.pro_num);
  const { subject, text } = rejectMail({
    payment: p,
    projectName: project?.project_name ?? "",
    step,
    actorName,
    reason,
    writerName: writer?.neo_name ?? p.pay_wirteid ?? "",
  });
  const to = (writer?.neo_mail ?? "").trim();
  if (!to) {
    await logMail(p.num, null, subject, "skipped", "작성자 메일 주소가 비어 있음");
    return "noaddr";
  }
  if (!process.env.SMTP_HOST) {
    await logMail(p.num, to, subject, "skipped", "SMTP 설정 없음");
    return "nosmtp";
  }
  try {
    const t = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      // 메일 서버가 대답하지 않아도 결재 화면이 오래 멈추지 않게 한다
      connectionTimeout: 8000,
      greetingTimeout: 8000,
      socketTimeout: 15000,
    });
    await t.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, text });
    await logMail(p.num, to, subject, "sent");
    return "sent";
  } catch (e) {
    await logMail(p.num, to, subject, "failed", (e instanceof Error ? e.message : String(e)).slice(0, 500));
    return "failed";
  }
}
