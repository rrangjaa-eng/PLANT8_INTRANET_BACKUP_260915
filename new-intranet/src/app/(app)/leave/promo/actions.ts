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
import { docNo, PAPER_TITLE, paperText, PLAN_TITLE, spansFrom, spansOf, type PromoStep } from "@/lib/leavePromo";
import { dotDate, periodText } from "@/lib/leaveText";
import { daysText } from "@/lib/leaveRules";
import { logError } from "@/lib/log";
import { sendLeavePaperMail, type MailResult } from "@/lib/mail";
import {
  checkPlan, getPaper, givePaper, noteMail, PAPER_GONE, paperLog, parsePick, readPaper, saveCompanyDays, sendPapers, submitPlan, type FullPaper,
} from "@/lib/repo/leavePromo";
import type { Member } from "@/lib/roles";
import { requireAdminTeam, requireUser } from "@/lib/session";

const HOME = "/leave/promo";
const log = (me: Member, title: string) => async (c: Db, x: { before: FullPaper | null; after: FullPaper }) =>
  audit(me, { kind: "leave", action: x.before ? "수정" : "추가", num: x.after.id, title: `${x.after.name} ${title}`, before: x.before ? paperLog(x.before) : undefined, after: paperLog(x.after) }, c);

/** 메일 한 통. 어떤 까닭으로든 던지지 않고 결과만 적는다: 문서는 이미 보낸 것으로 저장됐다 */
async function mail(p: FullPaper): Promise<MailResult> {
  let r: MailResult = "failed";
  try {
    const { lead, law } = paperText({ ...p, first_date: p.other?.sent_at?.slice(0, 10) ?? null });
    r = await sendLeavePaperMail(p, PAPER_TITLE[p.step], [
      lead, "", `- 문서번호: ${docNo(p)}`, `- ${p.step === 1 ? "사용하지 않은 연차" : "회사가 정한 연차"}: ${daysText(p.q)}`, `- 사용 기한: ${dotDate(p.expires)}`,
      ...(p.step === 2 ? [`- 회사가 정한 날짜: ${spansOf(p.days).map((s) => periodText(s.from, s.to)).join(", ")}`] : []), "", law, "", "인트라넷의 연차 화면에서 문서를 열어 받음을 확인해 주세요.",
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

/** 고른 직원에게 1차 또는 2차를 보낸다 */
export async function sendPaperAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const step: PromoStep = str(fd, "step", 2) === "2" ? 2 : 1, record = log(me, PAPER_TITLE[step]);
    const { sent, already } = await sendPapers(me, step, all(fd, "pick").map(parsePick), (c, after) => record(c, { before: null, after }));
    let bad = 0;
    for (let i = 0; i < sent.length; i += 5) bad += (await Promise.all(sent.slice(i, i + 5).map(mail))).filter((r) => r !== "sent" && r !== "off").length;
    const msg = [sent.length ? `${sent.length}명에게 ${step}차를 보냈습니다.` : "", already ? `${already}명은 이미 보냈습니다.` : "", bad ? `${bad}명에게는 메일이 가지 않았습니다. 「보낸 문서」에서 확인해 주세요.` : ""].filter(Boolean).join(" ");
    redirect(withMsg(HOME, msg));
  }, HOME);
}
/** 메일만 다시 보낸다 */
export async function remailPaper(fd: FormData) {
  return run(fd, async () => {
    await requireAdminTeam();
    const back = backOf(fd, HOME), p = await getPaper(num(fd, "id"));
    if (!p?.sent_at) throw new FormError(PAPER_GONE);
    const r = await mail(p);
    if (r !== "sent") throw new FormError(r === "off" ? "메일 발송이 꺼져 있습니다." : r === "noaddr" ? "직원 메일 주소가 없습니다." : "메일을 보내지 못했습니다.");
    redirect(withMsg(back, "메일을 다시 보냈습니다."));
  }, HOME);
}
/** 2차에 적을, 회사가 정한 날짜 */
export async function saveCompanyDaysAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    await saveCompanyDays(me, parsePick(str(fd, "_pick", 200)), spansFrom(all(fd, "from"), all(fd, "to")), log(me, PAPER_TITLE[2]));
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
    await givePaper(me, id, isoOf(d), str(fd, "_ver", 40), log(me, was ? PAPER_TITLE[was.step] : ""));
    redirect(withMsg(back, "저장했습니다."));
  }, HOME);
}
/** 관리팀의 사용계획서 확인 */
export async function checkPlanAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const done = await checkPlan(me, num(fd, "id"), str(fd, "_ver", 40), log(me, PLAN_TITLE));
    redirect(withMsg(backOf(fd, HOME), done ? "확인했습니다." : "이미 확인했습니다."));
  }, HOME);
}

/* ───── 직원 ───── */

/** 받은 문서 확인 */
export async function readPaperAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id"), was = await getPaper(id);
    const done = await readPaper(me, id, log(me, was ? PAPER_TITLE[was.step] : ""));
    redirect(withMsg(`/leave/papers/${id}`, done ? "받음을 확인했습니다." : "이미 확인했습니다."));
  }, "/leave");
}
/** 사용계획서 제출과 날짜 변경. 연차 신청은 만들지 않는다 */
export async function submitPlanAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const id = num(fd, "id");
    await submitPlan(me, id, spansFrom(all(fd, "from"), all(fd, "to")), str(fd, "_ver", 40), log(me, PLAN_TITLE), kstTodayIso());
    redirect(withMsg(`/leave/papers/${id}?doc=plan`, "연차 사용계획서를 제출했습니다."));
  }, "/leave");
}
