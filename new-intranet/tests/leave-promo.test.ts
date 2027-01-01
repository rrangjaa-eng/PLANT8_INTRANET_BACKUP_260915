/**
 * 사용촉진 문서(repo/leavePromo): 보낼 직원, 두 번 보내지 않기, 그사이 바뀐 남은 연차, 받음 확인·사용계획서·2차, 메일 실패.
 * 로컬 DB 에 닿지 않으면 건너뛴다. 메일은 보내지 않는다(nodemailer 를 가짜로 바꾼다). 날짜는 모두 정해 준다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const sendMail = vi.hoisted(() => vi.fn());
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail }) } }));

import { renderToStaticMarkup } from "react-dom/server";
import { PromoNotice } from "@/app/(app)/leave/PromoNotice";
import { audit, diffRows } from "@/lib/audit";
import { addDaysIso, kstTodayIso } from "@/lib/dates";
import { exec, one, pool, rows } from "@/lib/db";
import { DAY } from "@/lib/leaveRules";
import { sendLeavePaperMail } from "@/lib/mail";
import { bookVer, dueOf, leaveBook, startLeave } from "@/lib/repo/leave";
import {
  paperLog,
  beginMail, checkPlan, claimMail, getPaper, gotDate, givePaper, MAIL_BUSY, mailing, mailVer, myPapers, noteMail, paperPage, paperVer, parsePick, planDaysIn, promoBoard, readPaper, rowKey, saveCompanyDays, seesPaper, sendPapers, sentPapers, submitPlan, type PromoRow,
} from "@/lib/repo/leavePromo";
import { RESTORE_LOST_MARK } from "@/lib/restoreHold";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { forgetSettings } from "@/lib/settings";
import { dbUp } from "./dbUp";
import { likeStart, likeText } from "./likeStart";

const who = (id: string, sub: string): Member => ({ neo_no: 0, neo_id: `__t_pm_${id}`, neo_name: id, neo_team: "", neo_subteam: sub, neo_manager: "", neo_auth: 1, neo_mail: null });
const a = who("a", "__t촉진"), b = who("b", "__t촉진"), adm = who("adm", "관리팀"), adm2 = who("adm2", "관리팀"), ceo = who("ceo", "대표"), all = [a, b, adm, adm2, ceo];
const none = async () => undefined, ids = (r: PromoRow[]) => r.filter((x) => x.neo_id.startsWith("__t_pm_")).map((x) => x.neo_id.slice(7));
const pick = (r: PromoRow) => parsePick(`${rowKey(r)}|${r.seen}`);
const OPEN = "2027-07-02", END = "2027-12-31";
const start = async (m: Member, d: number, to = END) => startLeave(adm, m.neo_id, { hire_date: "2020-03-02", start_date: "2027-01-01", lefts: [{ to, q: d * DAY }] }, bookVer(await leaveBook(m.neo_id)), none);
const leave = async (m: Member, day: string, status = "승인", q = DAY) => {
  const { insertId } = await exec("INSERT INTO app_leave_request (neo_id, name, kind, start_date, end_date, status, created_at, updated_at) VALUES (?, '', '연차', ?, ?, ?, NOW(), NOW())", [m.neo_id, day, day, status]);
  await exec("INSERT INTO app_leave_day (request_id, day, q) VALUES (?, ?, ?)", [insertId, day, q]);
};
const mine = async (step: 1 | 2, today: string, m = a) => { const x = await promoBoard(pool(), today); return (step === 1 ? x.first : x.second).rows.find((r) => r.neo_id === m.neo_id); };
const send1 = async (m = a, today = OPEN) => (await sendPapers(adm, 1, [pick((await mine(1, today, m))!)], none, today)).sent[0];
const ver = async (id: number, today: string) => paperVer((await getPaper(id, pool(), today))!);
const plan = async (id: number, spans: [string, string][], today: string, m = a) => submitPlan(m, id, spans.map(([from, to]) => ({ from, to })), await ver(id, today), none, today);

let up = false;
async function clean() {
  await exec("DELETE D FROM app_leave_paper_day D JOIN app_leave_paper P ON P.id = D.paper_id WHERE P.neo_id LIKE ?", [likeStart("__t_pm_")]);
  await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id LIKE ?", [likeStart("__t_pm_")]);
  for (const t of ["app_leave_paper", "app_leave_request", "app_leave_lot", "app_leave_member", "fone_member"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart("__t_pm_")]);
}
const set = async (k: string, v: string) => { await exec("INSERT INTO app_setting (k, v, updated_at) VALUES (?, ?, NOW()) AS n ON DUPLICATE KEY UPDATE v = n.v", [k, v]); forgetSettings(); };
const KEYS = ["leaveOn", "mailOn", "smtpHost", "smtpPort"];

describe("사용촉진 문서", () => {
  let was: { k: string; v: string }[] = [];
  beforeAll(async () => { up = await dbUp(); if (up) { await applySchema(pool()); was = await rows("SELECT k, v FROM app_setting WHERE k IN (?)", [KEYS]); } });
  beforeEach(async (ctx) => {
    if (!up) return ctx.skip();
    sendMail.mockReset();
    await clean();
    await set("leaveOn", "Y");
    for (const m of all) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, '', 1)", [m.neo_id, m.neo_name, m.neo_subteam])).insertId;
  });
  afterAll(async () => {
    if (up) { await clean(); await exec("DELETE FROM app_setting WHERE k IN (?)", [KEYS]); for (const s of was) await set(s.k, s.v); }
    await pool().end();
  });

  it("보낼 때에만 남은 연차가 있는 직원이 나오고, 대표와 다 쓴 직원은 빠진다", async () => {
    await start(a, 2); await start(b, 1); await start(ceo, 5);
    await leave(b, "2027-03-02");
    await leave(a, "2027-08-02", "대기");
    expect(ids((await promoBoard(pool(), "2027-06-30")).first.rows)).toEqual([]);
    const x = await promoBoard(pool(), OPEN);
    expect(ids(x.first.rows)).toEqual(["a"]);
    expect([x.first.window, (await mine(1, OPEN))!.q]).toEqual([{ from: "2027-07-01", to: "2027-07-10", by: "2027-07-09" }, 2 * DAY]);
    const late = await promoBoard(pool(), "2027-07-11");
    expect([ids(late.first.rows), ids(late.first.missed)]).toEqual([[], ["a"]]);
  });

  it("두 관리팀이 함께 눌러도 한 번만 보낸다", async () => {
    await start(a, 2); await start(b, 3);
    const picks = [pick((await mine(1, OPEN))!), pick((await mine(1, OPEN, b))!)], log = vi.fn(none);
    const r = await Promise.all([adm, adm2].map((m) => sendPapers(m, 1, picks, log, OPEN)));
    expect(r.map((x) => [x.sent.length, x.already]).sort()).toEqual([[0, 2], [2, 0]]);
    expect(log).toHaveBeenCalledTimes(2);
    const sent = (await sentPapers(2027, pool(), OPEN)).filter((p) => p.neo_id.startsWith("__t_pm_"));
    expect(new Set(sent.map((p) => p.doc_no)).size).toBe(2);
    expect(sent.every((p) => p.next === "종이로 전달" && p.ceo_name !== "")).toBe(true);
    // 표의 열쇠도 같은 문서를 두 번 받지 않는다
    await expect(exec("INSERT INTO app_leave_paper (neo_id, hire_date, grp, expires, step, q, doc_year, doc_no, sent_at) VALUES (?, '2020-03-02', '정기', ?, 1, 4, 2027, 9999, NOW())", [a.neo_id, END])).rejects.toThrow("uq_once");
  });

  it("화면을 연 뒤 남은 연차가 바뀌었으면 아무에게도 보내지 않는다", async () => {
    await start(a, 2); await start(b, 3);
    const picks = [pick((await mine(1, OPEN, b))!), pick((await mine(1, OPEN))!)];
    await leave(a, "2027-08-02");
    await expect(sendPapers(adm, 1, picks, none, OPEN)).rejects.toThrow("바뀌었습니다");
    expect(await one("SELECT id FROM app_leave_paper WHERE neo_id LIKE ?", [likeStart("__t_pm_")])).toBeUndefined();
    await expect(sendPapers(a, 1, picks, none, OPEN)).rejects.toThrow("관리팀만");
    await expect(sendPapers(adm, 1, [], none, OPEN)).rejects.toThrow("선택해");
    await set("leaveOn", "N");
    await expect(sendPapers(adm, 1, picks, none, OPEN)).rejects.toThrow("닫혀");
  });

  it("받음을 확인해야 계획서를 내고, 일부만 내면 10일 뒤 2차 대상이 된다", async () => {
    await start(a, 5);
    const p = await send1();
    await expect(plan(p.id, [["2027-08-02", "2027-08-04"]], OPEN)).rejects.toThrow("먼저 확인");
    expect(seesPaper(b, p)).toBe(false);
    await expect(readPaper(b, p.id, none, OPEN)).rejects.toThrow("문서가 없습니다");
    expect([await readPaper(a, p.id, none, OPEN), await readPaper(a, p.id, none, OPEN)]).toEqual([true, false]);
    const old = await ver(p.id, OPEN);
    await expect(plan(p.id, [["2027-08-02", "2027-08-04"]], OPEN, b)).rejects.toThrow("문서가 없습니다");
    await plan(p.id, [["2027-08-02", "2027-08-04"]], OPEN);
    await expect(submitPlan(a, p.id, [{ from: "2027-08-02", to: "2027-08-02" }], old, none, OPEN)).rejects.toThrow();
    // 남은 연차는 그대로다: 계획서는 신청이 아니다
    expect((await rows("SELECT id FROM app_leave_request WHERE neo_id = ?", [a.neo_id])).length).toBe(0);
    expect((await planDaysIn(a, "2027-08-01", "2027-08-31", pool(), OPEN)).map((d) => [d.from, d.to, d.state])).toEqual([["2027-08-02", "2027-08-04", "예정"]]);
    expect(await planDaysIn(b, "2027-08-01", "2027-08-31", pool(), OPEN)).toEqual([]);
    const next = async (day: string) => (await sentPapers(2027, pool(), day)).find((x) => x.id === p.id)!;
    // 직원이 낸 계획서는 관리팀이 확인할 차례다. 확인하면 나머지 날짜를 기다리고, 기한이 지나면 발송 기한이 있는 2차가 먼저다
    expect(await next("2027-07-12")).toMatchObject({ next: "사용계획서 확인", reply: "2027-07-12", undecided: 2 * DAY });
    expect((await next("2027-07-13")).next).toBe("2차 발송");
    await checkPlan(adm, p.id, await ver(p.id, "2027-07-12"), none, "2027-07-12");
    expect((await next("2027-07-12")).next).toBe("제출 대기");
    expect(await mine(2, "2027-07-12")).toBeUndefined();

    // 2차: 정하지 않은 2일을 회사가 모두 정해야 보낼 수 있다
    const T2 = "2027-07-13";
    let r = (await mine(2, T2))!;
    expect([r.q, r.ready]).toEqual([2 * DAY, false]);
    await expect(sendPapers(adm, 2, [pick(r)], none, T2)).rejects.toThrow("바뀌었습니다");
    const day = (from: string, to: string) => saveCompanyDays(adm, pick(r), [{ from, to }], none, T2);
    await expect(day("2027-11-22", "2027-11-22")).rejects.toThrow("2일을 모두");
    await expect(day("2027-08-03", "2027-08-05")).rejects.toThrow("이미 신청했거나 정한");
    await day("2027-11-22", "2027-11-23");
    await expect(day("2027-11-24", "2027-11-25")).rejects.toThrow("바뀌었습니다");
    expect([(await myPapers(a, pool(), T2)).length, await paperPage((await mine(2, T2))!.draft!.id, pool(), T2)]).toEqual([1, null]);
    r = (await mine(2, T2))!;
    const both = await Promise.all([adm, adm2].map((m) => sendPapers(m, 2, [pick(r)], none, T2)));
    expect(both.map((x) => x.sent.length).sort()).toEqual([0, 1]);
    expect(await mine(2, T2)).toBeUndefined();
    const two = both.flatMap((x) => x.sent)[0];
    expect([two.q, two.days.map((d) => d.date), two.other!.id]).toEqual([2 * DAY, ["2027-11-22", "2027-11-23"], p.id]);
    // 회사가 정한 몫은 계획서로 다시 정하지 못한다
    await expect(plan(p.id, [["2027-08-02", "2027-08-06"]], T2)).rejects.toThrow("3일까지");
  });

  it("종이로 전달한 날부터 세고, 받지 않은 직원은 2차 대상이 아니다", async () => {
    await start(a, 2);
    const p = await send1();
    expect(await mine(2, "2027-08-02")).toBeUndefined();
    await expect(givePaper(adm, p.id, "2027-07-01", await ver(p.id, "2027-07-05"), none, "2027-07-05")).rejects.toThrow("보낸 날부터");
    await givePaper(adm, p.id, "2027-07-05", await ver(p.id, "2027-07-05"), none, "2027-07-05");
    expect(await mine(2, "2027-07-15")).toBeUndefined();
    expect((await mine(2, "2027-07-16"))!.q).toBe(2 * DAY);
    // 종이 계획서는 관리팀이 입력하고, 관리팀이 확인한다
    await plan(p.id, [["2027-08-02", "2027-08-03"]], "2027-07-06", adm);
    expect(await checkPlan(adm, p.id, await ver(p.id, "2027-07-06"), none, "2027-07-06")).toBe(true);
    expect(await getPaper(p.id, pool(), "2027-07-06")).toMatchObject({ plan_name: "adm", check_name: "adm" });
    expect(await mine(2, "2027-07-16")).toBeUndefined();
  });

  it("계획한 날에 못 쉬면 미사용이고, 날짜를 바꾸면 확인을 다시 받는다", async () => {
    await start(a, 2);
    const p = await send1();
    await readPaper(a, p.id, none, OPEN);
    await plan(p.id, [["2027-08-02", "2027-08-03"]], OPEN);
    await checkPlan(adm, p.id, await ver(p.id, OPEN), none, OPEN);
    await leave(a, "2027-08-02");
    const later = "2027-09-01";
    expect((await myPapers(a, pool(), later))[0]).toMatchObject({ missed: DAY, undecided: 0, next: "날짜 변경 대기" });
    await plan(p.id, [["2027-10-05", "2027-10-05"]], later);
    const now = (await getPaper(p.id, pool(), later))!;
    const next = async (day: string) => (await sentPapers(2027, pool(), day)).find((x) => x.id === p.id)!.next;
    // 다시 낸 계획서도 확인할 차례이고, 사용 기한이 끝난 문서에는 할 일이 없다
    expect([await next(later), await next("2028-01-01")]).toEqual(["사용계획서 확인", ""]);
    expect([now.days.map((d) => [d.date, d.state]), now.check_at]).toEqual([[["2027-08-02", "사용"], ["2027-10-05", "예정"]], null]);
    await expect(plan(p.id, [["2027-10-05", "2027-10-06"]], later)).rejects.toThrow("1일까지");
  });

  it("「내 연차」에 얹는 안내는 본인의 할 일만 보인다", async () => {
    const now = kstTodayIso(), show = async (m: Member) => renderToStaticMarkup(await PromoNotice({ me: m }));
    await start(a, 2, addDaysIso(now, 200));
    const { insertId } = await exec("INSERT INTO app_leave_paper (neo_id, hire_date, grp, expires, step, q, doc_year, doc_no, sent_at) VALUES (?, '2020-03-02', '정기', ?, 1, 8, 1999, 1, ?)", [a.neo_id, addDaysIso(now, 200), `${now} 09:00`]);
    expect(await show(a)).toMatch(new RegExp(`연차 사용 촉구서.*받은 문서.*/leave/papers/${insertId}"`));
    await readPaper(a, insertId, none);
    expect(await show(a)).toMatch(/연차 사용계획서.*2일 · .*까지.*doc=plan.*작성/);
    expect(await show(b)).toBe("");
  });

  it("정한 날짜 옆에 「이 날짜로 신청」이 있고, 신청한 날은 없어진다. 받음을 확인하기 전에는 없다(1-1 점검 33번)", async () => {
    await start(a, 5);
    const { id } = await send1();
    expect((await myPapers(a, pool(), OPEN))[0].asks).toEqual([]);
    await readPaper(a, id, none, OPEN);
    await plan(id, [["2027-08-02", "2027-08-04"]], OPEN);
    expect((await myPapers(a, pool(), OPEN))[0].asks).toEqual([{ from: "2027-08-02", to: "2027-08-04", q: 3 * DAY, kind: "연차" }]);
    await leave(a, "2027-08-03", "대기");
    expect((await paperPage(id, pool(), OPEN))!.asks.map((s) => s.from)).toEqual(["2027-08-02", "2027-08-04"]);
    // 정한 날이 지나도 신청할 수 있다
    expect((await paperPage(id, pool(), "2027-08-05"))!.asks.map((s) => s.from)).toEqual(["2027-08-02", "2027-08-04"]);
  });
  it("메일이 실패해도 문서는 남고, 결과를 적어 다시 보낼 수 있다", async () => {
    await start(a, 2);
    const p = await send1(), go = () => sendLeavePaperMail(p, "연차 사용 촉구서", ["본문"], `/leave/papers/${p.id}`);
    await set("mailOn", "Y"); await set("smtpHost", "mail.invalid"); await set("smtpPort", "587");
    expect(await go()).toBe("noaddr");
    await exec("UPDATE fone_member SET neo_mail = 'a@example.com' WHERE neo_id = ?", [a.neo_id]);
    sendMail.mockRejectedValueOnce(Object.assign(new Error("Mailbox full"), { responseCode: 552 }));
    const r = await go();
    await noteMail(p.id, r);
    expect([r, (await getPaper(p.id, pool(), OPEN))!.mail]).toEqual(["failed", "failed"]);
    expect(await go()).toBe("sent");
    expect(sendMail.mock.lastCall![0]).toMatchObject({ to: "a@example.com", text: expect.stringContaining("본문") });
    await set("mailOn", "N");
    expect(await go()).toBe("off");
    await exec("DELETE FROM app_mail_log WHERE to_addr = 'a@example.com' OR subject LIKE ?", [`%${likeText("연차 사용 촉구서")}`]);
  });

  const T2 = "2027-07-13";
  /** 받음 확인까지 한 1차와, 날짜를 정해 두고 아직 보내지 않은 2차 */
  const drafted = async (d = 2) => {
    await start(a, d);
    const p = await send1();
    await readPaper(a, p.id, none, OPEN);
    await saveCompanyDays(adm, pick((await mine(2, T2))!), [{ from: "2027-11-22", to: "2027-11-23" }], none, T2);
    return p;
  };
  /** 다른 묶음에서 이미 보낸 문서에 정한 날 */
  const other = async (day: string) => {
    const { insertId } = await exec("INSERT INTO app_leave_paper (neo_id, hire_date, grp, expires, step, q, doc_year, doc_no, sent_at) VALUES (?, '2020-03-02', '첫해 9일', '2027-12-30', 1, 4, 1999, 2, '2027-07-01 09:00')", [a.neo_id]);
    await exec("INSERT INTO app_leave_paper_day (paper_id, day, q) VALUES (?, ?, ?)", [insertId, day, DAY]);
  };

  it("보내지 않은 2차의 날짜는 직원에게 보이지 않고 계획서도 막지 않는다", async () => {
    const p = await drafted();
    const x = (await paperPage(p.id, pool(), T2))!;
    expect([x.paper.other, x.paper.undecided, x.rule?.limit]).toEqual([null, 2 * DAY, 2 * DAY]);
    expect(await planDaysIn(a, "2027-11-01", "2027-11-30", pool(), T2)).toEqual([]);
    await plan(p.id, [["2027-11-22", "2027-11-23"]], T2);
    // 직원이 모두 정했으니 2차 대상에서 빠진다
    expect(await mine(2, T2)).toBeUndefined();
  });

  it("2차 발송은 날짜를 정해 둔 기록과 구분되게 전·후를 넘긴다", async () => {
    await drafted();
    const log = vi.fn(async (_c: unknown, _x: { before: unknown; after: unknown }) => undefined);
    await sendPapers(adm, 2, [pick((await mine(2, T2))!)], log, T2);
    expect(log.mock.lastCall![1]).toMatchObject({ before: { sent_at: null, doc_no: null }, after: { sent_at: expect.stringContaining(T2), step: 2 } });
  });

  it("종이로 받은 날은 나중에 인트라넷에서 확인해도 그대로다", async () => {
    await start(a, 2);
    const p = await send1();
    await givePaper(adm, p.id, "2027-07-05", await ver(p.id, "2027-07-05"), none, "2027-07-05");
    expect(await readPaper(a, p.id, none, "2027-07-20")).toBe(false);
    const now = (await getPaper(p.id, pool(), "2027-07-20"))!;
    expect([gotDate(now), now.read_at]).toEqual(["2027-07-05", null]);
    expect((await mine(2, "2027-07-20"))!.window.from).toBe("2027-07-16");
  });

  it("연차를 부여하지 않은 직원은 보이기만 하고, 부여한 뒤에 보낸다", async () => {
    await start(a, 2);
    const day = "2028-07-04", r = (await mine(1, day))!;
    expect(r).toMatchObject({ grp: "정기", expires: "2028-12-31", due: true, ready: false });
    await expect(sendPapers(adm, 1, [pick(r)], none, day)).rejects.toThrow("바뀌었습니다");
    // 부여는 진짜 오늘을 보므로, 그 뒤의 연차는 직접 넣는다
    for (const g of dueOf(await leaveBook(a.neo_id), day))
      await exec("INSERT INTO app_leave_lot (neo_id, kind, grant_key, from_date, to_date, q, reason, by_id, by_name, created_at) VALUES (?, '부여', ?, ?, ?, ?, '', '', '', NOW())", [a.neo_id, g.key, g.from, g.to, g.q]);
    const ok = (await mine(1, day))!;
    expect([ok.due, ok.ready, (await sendPapers(adm, 1, [pick(ok)], none, day)).sent.length]).toEqual([false, true, 1]);
  });

  it("다른 문서에 정한 날은 계획서와 회사 지정일에 다시 정하지 않는다", async () => {
    await start(a, 2);
    const p = await send1();
    await readPaper(a, p.id, none, OPEN);
    await other("2027-11-22");
    await expect(plan(p.id, [["2027-11-22", "2027-11-22"]], OPEN)).rejects.toThrow("이미 신청했거나 정한");
    const r = (await mine(2, T2))!, day = (from: string, to: string) => saveCompanyDays(adm, pick(r), [{ from, to }], none, T2);
    await expect(day("2027-11-22", "2027-11-23")).rejects.toThrow("이미 신청했거나 정한");
    await day("2027-11-23", "2027-11-24");
    expect((await mine(2, T2))!.ready).toBe(true);
    // 정해 둔 뒤 다른 문서가 같은 날을 가지면 보내지 못한다
    await exec("UPDATE app_leave_paper_day SET day = '2027-11-23' WHERE day = '2027-11-22' AND paper_id IN (SELECT id FROM app_leave_paper WHERE neo_id = ?)", [a.neo_id]);
    expect((await mine(2, T2))!.ready).toBe(false);
  });

  it("메일 다시 보내기는 한 번만 맡고, 메뉴가 닫혀 있으면 맡지 않는다", async () => {
    await start(a, 2);
    const p = await send1();
    await noteMail(p.id, "failed");
    const seen = mailVer((await getPaper(p.id, pool(), OPEN))!);
    await expect(claimMail(a, p.id, seen, none, OPEN)).rejects.toThrow("관리팀만");
    await set("leaveOn", "N");
    await expect(claimMail(adm, p.id, seen, none, OPEN)).rejects.toThrow("닫혀");
    await set("leaveOn", "Y");
    const log = vi.fn(async (_c: unknown, _x: { before: { mail: string } | null; after: { mail: string } }) => undefined);
    const two = await Promise.allSettled([adm, adm2].map((m) => claimMail(m, p.id, seen, log, OPEN)));
    expect(two.map((x) => x.status).sort()).toEqual(["fulfilled", "rejected"]);
    // 변경 기록은 맡은 쪽만, 이전 결과와 함께 남긴다
    expect(log.mock.calls.map(([, x]) => [x.before!.mail, x.after.mail])).toEqual([["failed", ""]]);
    await noteMail(p.id, "sent");
    await noteMail(p.id, "failed");
    const now = (await getPaper(p.id, pool(), OPEN))!;
    expect(now.mail).toBe("sent");
    await expect(claimMail(adm, p.id, mailVer(now), none, OPEN)).rejects.toThrow("이미 메일을 보냈습니다");
  });

  it("메일을 보내는 중에는 다시 보내지 않고, 보내다 끊긴 것은 시간이 지나면 다시 보낸다. 그사이 맡긴 앞 발송은 보내지 않는다", async () => {
    await start(a, 2);
    const p = await send1(), now = async () => (await getPaper(p.id, pool(), OPEN))!, claim = async () => claimMail(adm, p.id, mailVer(await now()), none, OPEN);
    expect(mailing(await now())).toBe(true);
    await expect(claim()).rejects.toThrow(MAIL_BUSY);
    await exec("UPDATE app_leave_paper SET mail_at = DATE_SUB(mail_at, INTERVAL 6 MINUTE) WHERE id = ?", [p.id]);
    const old = await now();
    expect(mailing(old)).toBe(false);
    const again = await claim();
    // 앞 발송이 차례를 기다리다 뒤늦게 시작해도 보내지 않는다
    expect([await beginMail(old), await beginMail(again)]).toEqual([false, true]);
    await expect(claim()).rejects.toThrow(MAIL_BUSY);
    await noteMail(p.id, "off");
    expect((await claim()).mail).toBe("");
  });

  it("회신 기한이 지나면 지났다고 보인다", async () => {
    await start(a, 2);
    const p = await send1();
    await readPaper(a, p.id, none, OPEN);
    const late = async (day: string) => (await myPapers(a, pool(), day))[0].late;
    expect([await late("2027-07-12"), await late("2027-07-13")]).toEqual([false, true]);
    await plan(p.id, [["2027-08-02", "2027-08-03"]], "2027-07-13");
    expect(await late("2027-07-14")).toBe(false);
  });

  it("되살리기로 사라진 문서의 번호는 다시 쓰지 않는다", async () => {
    await start(a, 2);
    const title = `${RESTORE_LOST_MARK}__t_pm 촉구서`;
    await exec("INSERT INTO app_audit_log (created_at, actor_id, kind, action, title, detail) VALUES (NOW(), '__t_pm_adm', 'leave', '추가', ?, ?)", [title, JSON.stringify({ values: { doc_no: "촉진 27-0777" } })]);
    try { expect((await send1()).doc_no).toBe(778); }
    finally { await exec("DELETE FROM app_audit_log WHERE title = ?", [title]); }
  });

  it("신청 사유·메모에 적힌 문서번호는 세지 않고, 고친 기록의 문서번호는 센다", async () => {
    await start(a, 2);
    const title = "__t_pm 사유", add = (detail: object) => exec("INSERT INTO app_audit_log (created_at, actor_id, kind, action, title, detail) VALUES (NOW(), '__t_pm_adm', 'leave', '수정', ?, ?)", [title, JSON.stringify(detail)]);
    try {
      await add({ values: { doc_no: "촉진 27-0500", reason: '사용촉진 27-99999999999, "doc_no":"촉진 27-0900"' } });
      await add({ changes: diffRows({ doc_no: null, memo: null }, { doc_no: "촉진 27-0600", memo: "촉진 27-1231 대상" }) });
      expect((await send1()).doc_no).toBe(601);
    } finally { await exec("DELETE FROM app_audit_log WHERE title = ?", [title]); }
  });

  it("전환이 보낸 문서를 비워도 변경 기록에 남은 번호는 다시 쓰지 않는다", async () => {
    await start(a, 2);
    const send = async () => (await sendPapers(adm, 1, [pick((await mine(1, OPEN))!)], (c, x) => audit(adm, { kind: "leave", action: "추가", num: x.after.id, title: "__t_pm 전환 앞 발송", after: paperLog(x.after) }, c), OPEN)).sent[0];
    try {
      const old = await send();
      await exec("DELETE FROM app_leave_paper WHERE id = ?", [old.id]);
      expect((await send()).doc_no).toBe(old.doc_no! + 1);
    } finally { await exec("DELETE FROM app_audit_log WHERE title = '__t_pm 전환 앞 발송'"); }
  });
});
