"use server";
/**
 * 사용촉진 문서의 저장(12-30 사용자 결정). 규칙은 lib/leavePromo.ts, 대상과 저장은 lib/repo/leavePromo.ts.
 * 메일은 저장이 끝난 뒤 보낸다: 메일이 실패해도 문서는 인트라넷에서 받고, 결과는 「보낸 문서」에 보인다.
 */
import { redirect } from "next/navigation";
import { run } from "@/lib/action";
import { audit } from "@/lib/audit";
import type { Db } from "@/lib/db";
import { isoOf, kstTodayIso, parseYmd } from "@/lib/dates";
import { all, backOf, FormError, num, str, withMsg } from "@/lib/form";
import { COMPANY_DAY, docNo, mailName, PAPER_TITLE, paperText, PLAN_TITLE, spansFrom, spansOf, type PromoStep } from "@/lib/leavePromo";
import { dotDate, periodText } from "@/lib/leaveText";
import { daysText } from "@/lib/leaveRules";
import { logError } from "@/lib/log";
import { sendLeavePaperMail, type MailResult } from "@/lib/mail";
import {
  beginMail, checkPlan, claimMail, getPaper, givePaper, noteMail, paperLog, parsePick, readPaper, saveCompanyDays, sendPapers, submitPlan, type FullPaper,
} from "@/lib/repo/leavePromo";
import type { Member } from "@/lib/roles";
import { requireAdminTeam, requireUser } from "@/lib/session";

const HOME = "/leave/promo";
/** 변경 기록 한 줄. title 에 한 일까지 적는다: 1차·2차 발송, 날짜 저장, 받은 확인이 목록에서 갈리게 */
const log = (me: Member, title: string, note?: (x: { before: FullPaper | null }) => string) => async (c: Db, x: { before: FullPaper | null; after: FullPaper }) =>
  audit(me, { kind: "leave", action: x.before ? "수정" : "추가", num: x.after.id, title: `${x.after.name} ${title}`, before: x.before ? paperLog(x.before) : undefined, after: paperLog(x.after), note: note?.(x) }, c);

/** 메일 한 통. 어떤 까닭으로든 던지지 않고 결과만 적는다: 문서는 이미 보낸 것으로 저장됐다 */
async function mail(p: FullPaper): Promise<MailResult> {
  let r: MailResult = "failed";
  try {
    if (!(await beginMail(p))) return "unknown";
    const { lead, law } = paperText({ ...p, first_date: p.other?.sent_at?.slice(0, 10) ?? null });
    r = await sendLeavePaperMail(p, PAPER_TITLE[p.step], [
      lead, "", `- 문서번호: ${docNo(p)}`, `- ${p.step === 1 ? "사용하지 않은 연차" : "회사가 정한 연차"}: ${daysText(p.q)}`, `- 사용 기한: ${dotDate(p.expires)}`,
      ...(p.step === 2 ? [`- ${COMPANY_DAY}: ${spansOf(p.days).map((s) => periodText(s.from, s.to)).join(", ")}`] : []), "", law, "", "인트라넷의 연차 화면에서 문서를 열어 받음을 확인해 주세요.",
    ], `/leave/papers/${p.id}`);
  } catch (e) {
    logError("mail", "사용촉진 메일을 보내지 못함", e);
  }
  try {
    await noteMail(p.id, r);
  } catch (e) {
    logError("mail", "사용촉진 메일 결과를 저장하지 못함", e);
  }
  return r;
}

/** 고른 직원(pick)과, 줄마다 화면에서 본 남은 연차·날짜(_seen). 본 것을 고른 칸의 값에 넣으면 그 값이 바뀔 때 다른 칸이 되어, 저장이 거절돼 돌아온 화면에서 뺀 직원이 다시 골라진다 */
const picksOf = (fd: FormData) => { const seen = all(fd, "_seen"); return all(fd, "pick").map((k) => parsePick(seen.find((s) => s.startsWith(`${k}|`)) ?? k)); };
/** 고른 직원에게 1차 또는 2차를 보낸다 */
export async function sendPaperAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const step: PromoStep = str(fd, "step", 2) === "2" ? 2 : 1, record = log(me, `${PAPER_TITLE[step]} ${step}차 발송`);
    const { sent, already } = await sendPapers(me, step, picksOf(fd), record);
    const mails: MailResult[] = [];
    for (let i = 0; i < sent.length; i += 5) mails.push(...(await Promise.all(sent.slice(i, i + 5).map(mail))));
    const off = mails.filter((r) => r === "off").length, unsure = mails.filter((r) => r === "unknown").length, bad = mails.filter((r) => r !== "sent" && r !== "off").length - unsure;
    const msg = [sent.length ? `${sent.length}명에게 ${step}차를 보냈습니다.` : "", already ? `${already}명은 이미 보냈습니다.` : "", off ? `메일 발송이 꺼져 있어 ${off}명에게는 메일이 발송되지 않았습니다.` : "", bad ? `${bad}명에게는 메일이 발송되지 않았습니다.` : "", unsure ? `${unsure}명은 메일이 발송되었는지 확인하지 못했습니다.` : "", bad || unsure ? "「보낸 문서」에서 확인해 주세요." : ""].filter(Boolean).join(" ");
    redirect(withMsg(HOME, msg));
  }, HOME);
}
const REMAILED: Record<MailResult, string> = {
  sent: "메일을 다시 보냈습니다.", off: "메일 발송이 꺼져 있습니다.", noaddr: "직원 메일 주소가 없습니다.", nosmtp: "메일 서버가 정해지지 않았습니다.",
  failed: "메일을 보내지 못했습니다.", unknown: "메일이 발송되었는지 확인하지 못했습니다. 직원에게 직접 확인해 주세요.",
};
/** 메일만 다시 보낸다 */
export async function remailPaper(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam(), back = backOf(fd, HOME);
    const r = await mail(await claimMail(me, num(fd, "id"), str(fd, "_ver", 40), log(me, "메일 다시 보내기", (x) => `이전 결과: ${mailName(x.before!.mail)}`)));
    // 결과는 이미 문서에 적었다: 거절로 돌려보내지 않고 새 상태의 화면을 보인다
    redirect(withMsg(back, REMAILED[r], r === "sent" ? undefined : "error"));
  }, HOME);
}
/** 2차에 적을 회사 지정일 */
export async function saveCompanyDaysAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    await saveCompanyDays(me, parsePick(str(fd, "_pick", 200)), spansFrom(all(fd, "from"), all(fd, "to")), log(me, `${PAPER_TITLE[2]} ${COMPANY_DAY} 저장`));
    redirect(withMsg(HOME, "날짜를 저장했습니다."));
  }, HOME);
}
/** 종이로 전달하고 서명받은 날 */
export async function givePaperAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const id = num(fd, "id"), d = parseYmd(str(fd, "given_date", 20)), back = backOf(fd, HOME);
    if (!d) throw new FormError("「서명받은 날」 칸을 입력해 주세요.");
    const was = await getPaper(id);
    if (was?.given_date === isoOf(d)) redirect(withMsg(back, "저장했습니다."));
    await givePaper(me, id, isoOf(d), str(fd, "_ver", 40), log(me, was ? `${PAPER_TITLE[was.step]} 서명받은 날` : ""));
    redirect(withMsg(back, "저장했습니다."));
  }, HOME);
}
/** 관리팀의 사용계획서 확인 */
export async function checkPlanAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const done = await checkPlan(me, num(fd, "id"), str(fd, "_ver", 40), log(me, `${PLAN_TITLE} 확인`));
    redirect(withMsg(backOf(fd, HOME), done ? "확인했습니다." : "이미 확인했습니다."));
  }, HOME);
}

/* ───── 직원 ───── */

/** 받은 문서 확인 */
export async function readPaperAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id"), was = await getPaper(id);
    const done = await readPaper(me, id, log(me, was ? `${PAPER_TITLE[was.step]} 받음 확인` : ""));
    redirect(withMsg(`/leave/papers/${id}`, done ? "받음을 확인했습니다." : "이미 확인했습니다."));
  }, "/leave");
}
/** 사용계획서 제출과 날짜 변경. 연차 신청은 만들지 않는다 */
export async function submitPlanAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id");
    await submitPlan(me, id, spansFrom(all(fd, "from"), all(fd, "to")), str(fd, "_ver", 40), log(me, `${PLAN_TITLE} 제출`), kstTodayIso());
    redirect(withMsg(`/leave/papers/${id}?doc=plan`, "연차 사용계획서를 제출했습니다."));
  }, "/leave");
}
