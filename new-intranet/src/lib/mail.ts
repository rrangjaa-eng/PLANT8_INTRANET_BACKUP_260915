import nodemailer from "nodemailer";
import { getMemberById } from "./repo/members";
import { logError } from "./log";
import { logMail as writeMailLog, type Payment } from "./repo/payments";
import { getProject } from "./repo/projects";
import { getSettings } from "./settings";
import { isMailPort, MAIL_PORTS, type Settings } from "./settingsRules";
import { won } from "./money";
import { showDate } from "./dates";
import { isRejectAction, PAYMENT_ACTION_LABEL, rejectLabel, REJECT_STEP } from "./rules";


/**
 * 반려 메일 본문. 값이 없는 줄은 빼고(「- 업체: 」만 남거나 「페이먼트가  단계에서」처럼 빈칸이 두 개 생겼다),
 * 여러 줄 반려 사유는 둘째 줄부터 들여 써 목록 모양을 지키고, 끝에 「바로가기:」 주소와 보낸 곳 한 줄을 붙인다.
 */
export function rejectMail(opts: {
  payment: Pick<Payment, "num" | "com_name" | "pay_money" | "pay_date">;
  projectName: string;
  step: string;
  actorName: string;
  reason: string;
  writerName: string;
  /** 제목 머리말 (시스템 설정) */
  prefix?: string;
  /** 본문에 넣을 인트라넷 주소 (시스템 설정, 없으면 넣지 않는다) */
  siteUrl?: string;
  /** 보낸 곳 이름 (시스템 설정 「화면 이름」) */
  siteName?: string;
}) {
  const stepName = isRejectAction(opts.step) ? REJECT_STEP[opts.step] : "";
  const label = isRejectAction(opts.step) ? PAYMENT_ACTION_LABEL[opts.step] : rejectLabel(null);
  const subject = `${(opts.prefix ?? "[PLANT8 인트라넷]").trim()} 페이먼트 P.NO ${opts.payment.num} ${label}`;
  const t = (v: string | null | undefined) => String(v ?? "").trim();
  // 금액·날짜는 화면과 같은 표기 함수로 (옛 자료의 「1,100,000원」이 「1,100,000원원」으로 나가지 않게)
  const money = won(opts.payment.pay_money) ? `${won(opts.payment.pay_money)}원` : t(opts.payment.pay_money);
  const indent = "  ";
  const items: [string, string][] = [
    ["페이먼트 번호", String(opts.payment.num)],
    ["프로젝트", t(opts.projectName)],
    ["업체", t(opts.payment.com_name)],
    ["금액", money],
    ["지급희망일", showDate(opts.payment.pay_date)],
    ["반려자", t(opts.actorName)],
    ["반려 사유", t(opts.reason).replace(/\r\n?/g, "\n").split("\n").map((x) => x.trimEnd()).join(`\n${indent}`)],
  ];
  const writer = t(opts.writerName);
  const site = t(opts.siteName);
  const text = [
    writer ? `${writer}님,` : "안녕하세요,",
    "",
    stepName ? `올리신 페이먼트가 ${stepName} 단계에서 반려되었습니다.` : "올리신 페이먼트가 반려되었습니다.",
    "",
    ...items.filter(([, v]) => v).map(([k, v]) => `- ${k}: ${v}`),
    "",
    "인트라넷의 페이먼트 화면에서 내용을 수정한 뒤 다시 승인요청해 주세요.",
    ...(opts.siteUrl ? [`바로가기: ${opts.siteUrl.replace(/\/+$/, "")}/payments/request?num=${opts.payment.num}`] : []),
    "",
    `${site || "인트라넷"}에서 자동으로 보낸 메일입니다.`,
  ].join("\n");
  return { subject, text };
}

export type MailResult = "sent" | "noaddr" | "nosmtp" | "off" | "failed" | "unknown";

/**
 * 갔는지 알 수 없는 실패인가: 서버가 거절한 것(응답 번호·로그인·주소)도, 연결조차 못 한 것도 아니면
 * 내용을 보낸 뒤 답만 끊긴 것일 수 있다. 실패라고 알리면 등록자가 이미 받은 메일을 못 받았다고 여긴다.
 */
export function mailUnsure(e: unknown): boolean {
  const x = e as { code?: string; responseCode?: number; message?: string } | null;
  if (!x || x.responseCode || !["ETIMEDOUT", "ECONNECTION", "ESOCKET"].includes(x.code ?? "")) return false;
  return !/connection timeout|greeting never|ECONNREFUSED|ENOTFOUND|EHOSTUNREACH|ENETUNREACH|certificate/i.test(x.message ?? "");
}
/** 발송 기록의 실패 원인 앞에 붙는 표시. 화면은 이것으로 실패와 확인하지 못한 것을 가른다 */
export const MAIL_UNSURE = "보냈는지 확인하지 못함: ";

/**
 * 메일 서버 설정: 시스템 설정 화면에 적은 값이 먼저, 비어 있으면 배포 환경 변수(SMTP_*)를 쓴다.
 * 서버 주소가 어디에도 없으면 null.
 */
export function smtpConfig(s: Settings) {
  const fromDb = !!s.smtpHost;
  const host = s.smtpHost || process.env.SMTP_HOST || "";
  if (!host) return null;
  const port = fromDb ? s.smtpPort : Number(process.env.SMTP_PORT || 587);
  const user = fromDb ? s.smtpUser : process.env.SMTP_USER || "";
  const pass = fromDb ? s.smtpPass : process.env.SMTP_PASS || "";
  const from = s.mailFrom || (fromDb ? "" : process.env.MAIL_FROM || "") || user;
  return { host, port, user, pass, from, source: fromDb ? ("설정 화면" as const) : ("배포 환경 변수" as const) };
}

async function deliver(s: Settings, to: string, subject: string, text: string) {
  const c = smtpConfig(s);
  if (!c) throw new Error("SMTP 설정 없음");
  if (!isMailPort(c.port)) throw new Error(`메일 포트는 ${MAIL_PORTS.join("·")} 가운데 하나만 사용할 수 있습니다. (지금 ${c.port})`);
  const t = nodemailer.createTransport({
    host: c.host,
    port: c.port,
    secure: c.port === 465,
    auth: c.user ? { user: c.user, pass: c.pass } : undefined,
    // 메일 서버가 대답하지 않아도 결재 화면이 오래 멈추지 않게 한다
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
  });
  await t.sendMail({ from: c.from, to, subject, text });
}

/**
 * 발송 기록. 기록에 실패해도 던지지 않는다: 메일은 이미 갔는데(또는 안 보내기로 했는데) 기록 때문에 「보내지 못했다」고 알리면 같은 메일을 다시 보내게 된다.
 * 못 남긴 기록은 서버 오류 기록에 남는다.
 */
async function logMail(...a: Parameters<typeof writeMailLog>) {
  try {
    await writeMailLog(...a);
  } catch (e) {
    logError("mail", `메일 발송 기록을 남기지 못함 (P.NO ${a[0]}, 결과 ${a[3]})`, e);
  }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

/** 반려 메일. 꺼 두었으면 아무것도 하지 않는다. SMTP가 설정되지 않았거나 받는 사람 메일이 없으면 보내지 않고 기록만 남긴다. 결과를 돌려줘 화면에 알린다. */
export async function sendRejectMail(p: Payment, step: string, actorName: string, reason: string): Promise<MailResult> {
  const s = await getSettings();
  const writer = p.pay_wirteid ? await getMemberById(p.pay_wirteid.trim()) : undefined;
  const project = await getProject(p.pro_num);
  const { subject, text } = rejectMail({
    payment: p,
    projectName: project?.project_name ?? "",
    step,
    actorName,
    reason,
    writerName: writer?.neo_name ?? p.pay_wirteid ?? "",
    prefix: s.mailPrefix,
    siteUrl: s.siteUrl,
    siteName: s.siteName,
  });
  const to = (writer?.neo_mail ?? "").trim();
  // 꺼 두었으면 기록도 남기지 않는다 (꺼 둔 동안 「안 보냄」 줄이 쌓이지 않게)
  if (!s.mailOn) return "off";
  if (!to) {
    await logMail(p.num, null, subject, "skipped", "등록자 메일 주소가 비어 있음");
    return "noaddr";
  }
  if (!smtpConfig(s)) {
    await logMail(p.num, to, subject, "skipped", "SMTP 설정 없음");
    return "nosmtp";
  }
  try {
    await deliver(s, to, subject, text);
    await logMail(p.num, to, subject, "sent");
    return "sent";
  } catch (e) {
    await logMail(p.num, to, subject, "failed", (mailUnsure(e) ? MAIL_UNSURE : "") + errText(e));
    return mailUnsure(e) ? "unknown" : "failed";
  }
}

/** 연차 사용촉진 문서를 보냈다는 메일. 반려 메일과 같은 설정·기록을 쓴다(기록의 페이먼트 번호는 0). 결과는 문서에도 적는다(repo/leavePromo.noteMail) */
export async function sendLeavePaperMail(p: { neo_id: string; name: string }, title: string, lines: readonly string[], path: string): Promise<MailResult> {
  const s = await getSettings();
  if (!s.mailOn) return "off";
  const subject = `${s.mailPrefix.trim()} ${title}`.trim(), to = ((await getMemberById(p.neo_id))?.neo_mail ?? "").trim();
  if (!to) {
    await logMail(0, null, subject, "skipped", "직원 메일 주소가 비어 있음");
    return "noaddr";
  }
  if (!smtpConfig(s)) {
    await logMail(0, to, subject, "skipped", "SMTP 설정 없음");
    return "nosmtp";
  }
  const text = [`${p.name}님,`, "", ...lines, ...(s.siteUrl ? ["", `바로가기: ${s.siteUrl.replace(/\/+$/, "")}${path}`] : []), "", `${s.siteName.trim() || "인트라넷"}에서 자동으로 보낸 메일입니다.`].join("\n");
  try {
    await deliver(s, to, subject, text);
    await logMail(0, to, subject, "sent");
    return "sent";
  } catch (e) {
    await logMail(0, to, subject, "failed", (mailUnsure(e) ? MAIL_UNSURE : "") + errText(e));
    return mailUnsure(e) ? "unknown" : "failed";
  }
}

/** 시스템 설정 화면의 시험 발송. 실패하면 메일 서버가 돌려준 까닭을 그대로 돌려준다. (기록의 지급요청 번호는 0) */
export async function sendTestMail(to: string, actorName: string): Promise<{ ok: boolean; error: string }> {
  const s = await getSettings();
  const subject = `${s.mailPrefix.trim()} 메일 발송 시험`.trim();
  const text = [`${actorName}님이 시스템 설정 화면에서 보낸 시험 메일입니다.`, "", "이 메일을 받았다면 인트라넷의 다른 메일도 같은 설정으로 발송됩니다."].join("\n");
  try {
    await deliver(s, to, subject, text);
    await logMail(0, to, subject, "sent");
    return { ok: true, error: "" };
  } catch (e) {
    await logMail(0, to, subject, "failed", (mailUnsure(e) ? MAIL_UNSURE : "") + errText(e));
    return { ok: false, error: (mailUnsure(e) ? MAIL_UNSURE : "") + errText(e) };
  }
}
