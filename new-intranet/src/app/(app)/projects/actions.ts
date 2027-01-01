"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { all, backOf, backTo, checkLen, FormError, formErrors, intOf, num, qs, str, text, withMsg } from "@/lib/form";
import { bodySig, claimRow, firstTime, reply, run, usedRow, type Reply } from "@/lib/action";
import { keepResult } from "@/lib/once";
import { cmpYmd, dotOf, isoOf, kstYear, parseYmd, splitProjectDate, yearOfDate } from "@/lib/dates";
import { MAX_INVOICE, MAX_QUOTATION, splitInvoiceAmount } from "@/lib/money";
import { askEventYear, askOdd, cutSplit, INVOICE_DATE_NEEDED, invoiceDateMissing } from "@/lib/oddValues";
import { extraChange, INVOICE_MEMO_MAX, invoiceItems, ISSUER_MAX } from "@/lib/invoices";
import { cutoverDone } from "@/lib/cutover";
import { canSeeProject, commonValue, isAdminTeam, isMgmt, sameName, teamName, teamOfSubteam, type Member } from "@/lib/roles";
import { checkSeen } from "@/lib/fresh";
import { getSettings, menuLock, menuOpenIn } from "@/lib/settings";
import type { PoolConnection } from "mysql2/promise";
import { CUT_MANUAL, RESERVE_CLOSED, RESERVE_MAX } from "@/lib/reserveRules";
import { askSame, insertBillIn, isManualReserve } from "@/lib/repo/reserve";
import { audit } from "@/lib/audit";
import { allSubteamsOf } from "@/lib/settingsRules";
import { canEditProject, isProjectReject, lockedProject, noLeaderText, projectDeleteBlock, projectLocked, projectReturned, projectStateReason, projectWaits, stuckNoLeader, type ProjectAction, type ProjectRejectAction } from "@/lib/rules";
import { activeSubteams, leaderIdForSubteam } from "@/lib/repo/members";
import { TEAM_GONE } from "@/lib/repo/teamGate";
import {
  approvalLog, cancelProjectRequest, childCounts, copyProject, deleteProject, eventTimesOf, insertProject, NOT_SEEN, OTHER_REJECTED, projectReasonName, PROJECT_VER, projectRejectedText, rejectedByMe, REOPEN_NOTE, rejectProject, REQUEST_OFF_NOTE, setProjectFlag, updateProject, writerGone,
  type InvoiceItem, type Project, type ProjectInput,
} from "@/lib/repo/projects";
import { memberNames } from "@/lib/repo/eventExtra";
import { overnightEnd, readTimes } from "@/lib/eventTime";
import { clientByCode } from "@/lib/repo/masters";
import { copyStopNote, lineTitle } from "@/lib/repo/lines";
import { listCode, splitCode } from "@/lib/projectCode";
import { ROUND_FIELD } from "@/lib/round";
import { carryLog, getCarry, setCarry, type Carry } from "@/lib/repo/carry";
import { baseYearOf, carryReleased } from "@/lib/carryRules";
import { yes } from "@/lib/flags";
import { PO_REASON_AT, readReason } from "@/lib/readReason";
import { PO_MISSING, PO_NUMBER_LEN, PO_ONE_MAX, PO_REASON, poJoin, poList, poOf, type Po } from "@/lib/po";

/** 저장 하나의 잘못을 모두 모은다. 아래 read… 들은 틀린 칸을 담기만 하고, 부른 곳이 끝에 한 번 던진다(end). 화면이 옛것이라 고쳐 적어도 안 되는 것만 바로 던진다 */
type Bad = ReturnType<typeof formErrors>;

/** 행사 시작일·종료일: 달력에서 고른 날짜만. 등록·수정·복사가 같은 검사를 쓴다. mayEmpty: 시작일을 비워 둘 수 있는가 */
function readDates(fd: FormData, bad: Bad, mayEmpty = false): { start_date: string; end_date: string } {
  const startRaw = str(fd, "start_date", 20);
  const endRaw = str(fd, "end_date", 20);
  const start = parseYmd(startRaw);
  const end = parseYmd(endRaw);
  if (startRaw && !start) bad.add("행사 시작일이 달력에 없는 날짜입니다. 다시 선택해 주세요.", { name: "start_date" });
  else if (!start && end) bad.add("행사 종료일만 있습니다. 시작일도 선택해 주세요.", { name: "start_date" });
  else if (!start && !mayEmpty) bad.add("행사 시작일을 선택해 주세요.", { name: "start_date" });
  if (endRaw && !end) bad.add("행사 종료일이 달력에 없는 날짜입니다. 다시 선택해 주세요.", { name: "end_date" });
  if (start && end && cmpYmd(end, start) < 0) bad.add("행사 종료일이 시작일보다 앞섭니다. 날짜를 확인해 주세요.", { name: "end_date" });
  return { start_date: start ? dotOf(start) : "", end_date: end ? dotOf(end) : "" };
}

async function readProject(fd: FormData, me: Member, cur: Project | undefined, bad: Bad): Promise<ProjectInput> {
  /** 글자 칸 하나: 길이를 넘으면 그 칸의 잘못으로 담는다 */
  const words = (name: string, max: number, label: string) => bad.take({ name }, () => text(fd, name, max, label), "");
  const clientCode = words("client", 45, "클라이언트");
  const client = clientCode ? await clientByCode(clientCode) : undefined;
  if (!client) bad.add(clientCode ? "등록된 클라이언트를 선택해 주세요. 목록에 없으면 「클라이언트 등록」에서 먼저 등록합니다." : "클라이언트를 선택해 주세요.", { name: "client" });

  // 팀: 경영관리만 고를 수 있다. 다른 사람은 자기 팀으로 고정(잘못 골라 내 목록에서 사라지는 일을 막는다).
  let subteam: string;
  if (isMgmt(me)) {
    subteam = teamName(str(fd, "subteam", 45));
    // 고를 수 있는 팀은 고르는 칸(ProjectForm teamChoices)과 같은 규칙: 같은 팀(sameName)이면 글자 모양이 달라도 받는다
    const allowed = [...(await activeSubteams()), ...allSubteamsOf(await getSettings()), cur?.subteam];
    if (!subteam) bad.add("담당 팀을 선택해 주세요.", { name: "subteam" });
    else if (!allowed.some((t) => sameName(t, subteam))) throw new FormError(TEAM_GONE); // 골랐는데 목록에 없으면 그사이 없어진 팀이다
  } else if (cur) {
    subteam = teamName(cur.subteam);
  } else {
    subteam = teamName(me.neo_subteam);
    if (!subteam) throw new FormError("내 계정에 소속 팀이 없어 프로젝트를 등록할 수 없습니다. 관리팀에 팀 지정을 요청해 주세요.");
  }
  // 국은 늘 팀에서 계산해 적는다. 옛 국 칸 값은 이어 쓰지 않는다(권한은 팀 칸 하나: roles.roleOf)
  const team = teamOfSubteam(subteam);

  // 행사명 칸에 [26001]을 같이 적었으면 번호와 이름을 나눠 받는다
  // 고칠 때는 옛 3자리 번호([131])도 번호로 본다
  const typed = (cur ? listCode : splitCode)(String(fd.get("projectname") ?? "").trim());
  const name = bad.take({ name: "projectname" }, () => checkLen(typed.rest.trim(), 480, "행사명"), typed.rest);
  if (!name.trim()) bad.add("행사명을 입력해 주세요.", { name: "projectname" });
  const curCode = listCode(cur?.project_name).code;
  // 번호는 시스템만 정한다: 등록 때는 자동으로 매기고, 한 번 정해지면 누구도 바꿀 수 없다
  const sent = str(fd, "code", 30).replace(/[\[\]\s]/g, "") || typed.code;
  if (cur && sent && sent !== curCode) bad.add("프로젝트 번호는 한 번 정해지면 바꿀 수 없습니다. 행사명만 수정해 주세요.", { name: "projectname" });
  if (!cur && sent) bad.add("프로젝트 번호는 저장할 때 자동으로 부여됩니다. 행사명 앞의 [번호]는 제외하고 입력해 주세요.", { name: "projectname" });
  const code = "";

  // 옛 자료 중 행사일이 비어 있던 건을 고칠 때만 비워 둘 수 있다(시간을 적었으면 그 시간의 날짜가 있어야 한다).
  const dates = readDates(fd, bad, !!cur && !parseYmd(splitProjectDate(cur.project_date ?? null).start) && !str(fd, "start_time", 8));
  // 종료일을 비운 채 밤을 넘기면 다음 날까지로 저장한다(화면도 그렇게 채워 보인다: EventDates)
  if (!dates.end_date && dates.start_date) {
    const night = parseYmd(overnightEnd(isoOf(parseYmd(dates.start_date)!), str(fd, "start_time", 8), str(fd, "end_time", 8)));
    if (night) dates.end_date = dotOf(night);
  }
  const times = bad.take({ name: str(fd, "start_time", 8) ? "end_time" : "start_time" }, () => readTimes(fd, !dates.end_date || dates.end_date === dates.start_date, "행사 "), { start_time: "", end_time: "" });

  return {
    client: clientCode,
    client_kor: client?.partner_name ?? "",
    client_name: words("client_name", 45, "클라이언트 담당자"),
    team,
    subteam,
    project_quotation: bad.take({ name: "quotation" }, () => intOf(fd.get("quotation"), "사전견적", { max: MAX_QUOTATION }), 0),
    ...dates,
    project_place: words("place", 500, "장소"),
    project_target: words("targetsize", 500, "규모"),
    project_name: name,
    ...readPo(fd, bad),
    description: words("description", 5000, "설명"),
    common_project: commonValue(str(fd, "common_project")),
    event: times,
    code,
  };
}

/** PO 번호(여러 칸)와 「없음」. 둘 다 없으면 받지 않는다(사용자 결정 2026-12-31) */
function readPo(fd: FormData, bad: Bad): Po {
  const typed = all(fd, "po_number"), nos = poList(typed.join(","));
  typed.forEach((v, i) => poList(v).forEach((n) => bad.take({ name: "po_number", i }, () => checkLen(n, PO_ONE_MAX, "PO 번호"), "")));
  const po = poOf(str(fd, "po_gbn", 1) || "Y", poJoin(nos));
  if (yes(po.po_gbn) && !po.po_number) bad.add(PO_MISSING, { name: "po_number", i: 0 });
  if (po.po_number.length > PO_NUMBER_LEN) bad.add(`PO 번호가 너무 많습니다(${nos.length}개). 모두 합해 ${PO_NUMBER_LEN}자까지 입력할 수 있습니다.`, { name: "po_number", i: 0 });
  return po;
}

/** 계산서 줄에서 「리저브로 전환할 금액」: 줄에는 남은 금액만 적고, 이 금액은 「리저브」에 계산서 한 장으로 등록한다 */
type Cut = { issue_date: string; amount: number; po_no: string; once: string; /** 이미 등록된 금액이 아니라고 표시한 값(reserveRules.sameMark) */ ok: string; /** 변경 기록에만 적는 원래 계산서: 리저브는 모두 조회하지만 이 내용은 그 프로젝트를 볼 수 있는 사람만 본다 */ from: string };
const CUT_AGAIN = "앞서 보낸 저장이 완료되어 리저브가 이미 등록되었습니다. 두 번 등록하지 않도록 이번 저장은 반영하지 않았습니다. 화면을 새로 불러와 확인해 주세요.";
/** 전환할 금액을 적은 줄의 표. 줄마다 하나이고, 적은 값과 함께 보관되어 응답이 끊긴 뒤 다시 저장할 때도 같은 표가 온다 */
const cutTokens = (fd: FormData) => all(fd, "invoice_once").filter((_, i) => (all(fd, "invoice_cut")[i] ?? "").trim());

/**
 * 계산서 줄. 금액 칸에는 옛 자료처럼 "22,629,017(카결 28,999,000)" 같은 메모를 뒤에 붙일 수 있고,
 * 합계에는 맨 앞 숫자만 더한다. 발행일은 옛 형식(2026.06.16)으로 저장한다.
 * 날짜로 읽을 수 없는 옛 발행일(invoice_raw)은 날짜 칸을 건드리지 않은 줄이면 원문 그대로 둔다. 저장된 글과 같을 때만 받는다.
 * amountOnly(전환이 끝난 뒤): 금액 칸은 숫자만 받는다. 이미 메모가 적힌 채 저장된 금액은 그대로 다시 저장할 수 있다(저장된 개수만큼. 사용자 결정 2026-12-30).
 * 발행처·메모 칸은 늘 함께 온다: 그 칸이 없던 옛 화면에서 저장하면 적어 둔 발행처·메모가 말없이 지워지므로 받지 않는다.
 */
function readInvoices(fd: FormData, cur: Project | undefined, amountOnly: boolean, canCut: boolean, bad: Bad): { items: InvoiceItem[]; cuts: Cut[] } {
  const money = all(fd, "invoice_money");
  const dates = all(fd, "invoice_date");
  const raws = all(fd, "invoice_raw");
  const issuers = all(fd, "invoice_issuer");
  const memos = all(fd, "invoice_memo");
  const cutTexts = all(fd, "invoice_cut"), cutPos = all(fd, "invoice_po"), onces = all(fd, "invoice_once"), oks = all(fd, "invoice_ok");
  const cuts: Cut[] = [];
  if ([...cutTexts, ...cutPos].some((x) => x.trim())) {
    if (!canCut) throw new FormError("지금은 계산서 금액을 리저브로 전환할 수 없습니다. 화면을 새로 불러와 주세요.");
    if (cutTexts.length !== money.length || cutPos.length !== money.length || onces.length !== money.length || oks.length !== money.length) throw new FormError("계산서 입력 칸 수가 일치하지 않습니다. 화면을 새로 불러온 뒤 다시 저장해 주세요.");
  }
  const shown = (hit: { amount: string; memo: string }) => Number(hit.amount.replace(/,/g, "")).toLocaleString("ko-KR") + hit.memo;
  const withMemo = (cur ? invoiceItems(cur) : []).map((x) => splitInvoiceAmount(x.money)).filter((h) => h?.memo).map((h) => shown(h!));
  const odd = new Set(cur ? invoiceItems(cur).map((x) => x.date).filter((d) => d && !parseYmd(d)) : []);
  // 칸 수가 어긋난 전송은 발행일이 다른 줄에 붙으므로 저장하지 않는다
  if (dates.length !== money.length || (raws.length && raws.length !== money.length) || issuers.length !== money.length || memos.length !== money.length) throw new FormError("계산서 입력 칸 수가 일치하지 않습니다. 화면을 새로 불러온 뒤 다시 저장해 주세요.");
  const noDate = new Set(invoiceDateMissing(money.map((m, i) => ({ money: m, date: dates[i] ?? "", raw: raws[i] })), cur ? invoiceItems(cur) : []));
  const out: InvoiceItem[] = [];
  let total = 0;
  money.forEach((m, i) => {
    const d = dates[i] ?? "";
    const raw = d ? "" : raws[i] ?? "";
    const label = `계산서 ${i + 1}번째 항목`;
    const words = (name: string, v: string | undefined, max: number, what: string) => bad.take({ name, i }, () => checkLen((v ?? "").trim(), max, `${label} ${what}`), "");
    const issuer = words("invoice_issuer", issuers[i], ISSUER_MAX, "발행처");
    let memo = words("invoice_memo", memos[i], INVOICE_MEMO_MAX, "메모");
    const cutText = (cutTexts[i] ?? "").trim(), po = words("invoice_po", cutPos[i], 60, "리저브 PO 번호");
    if (po && !cutText) bad.add(`${label}: 리저브로 전환할 금액을 입력해 주세요.`, { name: "invoice_cut", i });
    if (!m && !d && !raw) {
      if (issuer || memo || cutText) bad.add(`${label}: 금액을 입력해 주세요. 항목을 삭제하려면 발행처와 메모도 비워 주세요.`, { name: "invoice_money", i });
      return;
    }
    let amount = "", whole = 0, tail = "";
    if (m) bad.take({ name: "invoice_money", i }, () => {
      const hit = splitInvoiceAmount(m);
      if (!hit)
        throw new FormError(`${label}: 금액은 숫자로만 입력해 주세요. 소수점이나 「만원」 같은 글자는 사용할 수 없고, ${amountOnly ? "메모는 「메모」 칸에" : "메모는 22,629,017(카결 28,999,000)처럼 숫자 뒤 괄호 안에"} 입력합니다. (입력한 값: ${m.slice(0, 30)})`);
      if (amountOnly && hit.memo) {
        const k = withMemo.indexOf(shown(hit));
        if (k < 0) throw new FormError(`${label}: 금액 칸에는 금액만 입력해 주세요. 메모는 「메모」 칸에 입력합니다. (입력한 값: ${m.slice(0, 30)})`);
        withMemo.splice(k, 1);
      }
      const n = intOf(hit.amount, `${label} 금액`, { min: -MAX_INVOICE, max: MAX_INVOICE });
      total += n;
      whole = n;
      tail = hit.memo;
      amount = n.toLocaleString("ko-KR") + tail;
    }, undefined);
    const p = parseYmd(d);
    if (raw && !odd.has(raw)) throw new FormError(`${label}: 저장된 발행일이 바뀌었습니다. 화면을 새로 불러온 뒤 다시 저장해 주세요.`);
    if (d && !p) bad.add(`${label}: 발행일이 달력에 없는 날짜입니다.`, { name: "invoice_date", i });
    else if (cutText && !p) bad.add(`${label}: 리저브로 전환하려면 발행일이 필요합니다. 발행일을 선택해 주세요.`, { name: "invoice_date", i });
    else if (noDate.has(i)) bad.add(`${label}: ${INVOICE_DATE_NEEDED}`, { name: "invoice_date", i });
    if (cutText) {
      const cut = bad.take({ name: "invoice_cut", i }, () => intOf(cutText, `${label} 리저브로 전환할 금액`, { min: 1, max: RESERVE_MAX }), 0);
      if (!p || !cut || (m && !amount)) return; // 위에서 담은 잘못이 있다
      const over = cutSplit(whole, cut).problem;
      if (over) return bad.add(`${label}: ${over}`, { name: "invoice_cut", i });
      const split = `계산서 ${whole.toLocaleString("ko-KR")}원 중 ${cut.toLocaleString("ko-KR")}원 리저브 전환`;
      cuts.push({ issue_date: isoOf(p), amount: cut, po_no: po, once: onces[i], ok: oks[i], from: [split, issuer && `발행처 ${issuer}`, memo].filter(Boolean).join(" · ") });
      total -= cut;
      if (cut === whole) return; // 전액이면 프로젝트에 남는 줄이 없다
      amount = (whole - cut).toLocaleString("ko-KR") + tail;
      memo = words("invoice_memo", [memo, split].filter(Boolean).join(" · "), INVOICE_MEMO_MAX, `메모(「${split}」 포함)`);
    }
    out.push({ money: amount, date: p ? dotOf(p) : raw, ...(issuer && { issuer }), ...(memo && { memo }) });
  });
  if (Math.abs(total) > MAX_INVOICE) bad.add(`계산서 합계가 너무 큽니다. ${MAX_INVOICE.toLocaleString("ko-KR")}원까지 입력할 수 있습니다.`, { name: "invoice_money", i: 0 });
  if (JSON.stringify(out.map((x) => x.money)).length > 500 || JSON.stringify(out.map((x) => x.date)).length > 1000)
    bad.add("계산서 항목이 너무 많거나 메모가 깁니다. 메모를 줄여 주세요.", { name: "invoice_money", i: 0 });
  return { items: out, cuts };
}

/** 계산서 줄에서 뺀 금액을 「리저브」에 등록한다. 프로젝트 저장과 같은 트랜잭션이라 한쪽만 저장되는 일이 없다. 발생 프로젝트는 이 프로젝트다 */
async function addCuts(me: Member, fd: FormData, cuts: Cut[], pro: Project, c: PoolConnection) {
  // 같은 저장이 두 번 와도 한 번만: 줄 금액이 저장 전과 같을 수 있어 프로젝트 지문만으로는 못 막는다
  for (const x of cuts) if (!(await claimRow(x.once, c, bodySig({ date: x.issue_date, amount: x.amount, po: x.po_no }))).first) throw new FormError(CUT_AGAIN);
  // 예전 리저브 프로젝트의 줄은 「이관」으로만 옮긴다: 두 길을 다 열어 두면 같은 계산서가 두 번 등록되고, 일부만 전환하면 이관 상태를 알 수 없다
  if (await isManualReserve(pro.pro_num, c)) throw new FormError(CUT_MANUAL);
  const client = await clientByCode(pro.client ?? "", 0, c);
  if (!client) throw new FormError("리저브로 전환하려면 등록된 클라이언트가 필요합니다. 클라이언트를 다시 선택해 주세요.");
  // 등록하기 전에 모두 본다: 한 번에 전환하는 줄끼리는 발행일과 금액이 같아도 다른 계산서다. 다른 창·다른 사람이 먼저 등록한 것도 여기서 걸린다
  await askSame(c, cuts.map((x) => ({ at: { client_num: Number(client.num), date: x.issue_date, pros: [pro.pro_num] }, ok: x.ok })));
  for (const x of cuts) {
    const bill = { client_num: Number(client.num), issue_date: x.issue_date, total: x.amount, memo: "프로젝트 계산서에서 전환", moved_from: null };
    const one = { po_no: x.po_no, amount: x.amount, from_pro_num: pro.pro_num, memo: "" };
    await insertBillIn(c, me, bill, [one], async (_, billId, ids) => {
      await audit(me, { kind: "reserve", action: "추가", num: billId, pro: pro.pro_num, title: "리저브 계산서", after: bill, note: `프로젝트 계산서 발행에서 리저브로 전환: ${x.from}` }, c);
      await audit(me, { kind: "reserve", action: "추가", num: ids[0], pro: pro.pro_num, title: `PO별 리저브 ${x.po_no}`.trim(), after: { bill_id: billId, ...one } }, c);
    });
  }
}

export async function saveProject(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const proNum = num(fd, "pro_num");
    // 새 등록은 이미 저장한 전송인지부터 본다: 첫 저장 뒤 클라이언트가 지워지거나 팀이 바뀌었다고 등록 안 된 것처럼 알리지 않게
    if (!proNum && !(await firstTime(fd))) redirect(withMsg("/projects", "이미 등록되었습니다. 저장이 두 번 전송되어 한 번만 등록했습니다."));
    const cur = proNum ? await projectFor(me, proNum) : undefined;
    if (cur && !canEditProject(me, cur))
      throw new FormError(`${lockedProject(cur)}는 관리팀·대표만 수정할 수 있습니다. 수정해야 하면 관리팀에 요청해 주세요.`);
    // 화면을 연 뒤 바뀌었는지부터 본다: 아래 검사들은 지금 저장된 값과 견주므로, 남이 먼저 고친 자료면 손대지 않은 칸이 잘못되었다고 알리게 된다(잠근 뒤 lockFresh 가 다시 본다)
    // 응답이 끊긴 뒤 다시 보낸 저장이면 「다른 사람이 고침」이 아니라 이미 등록되었다고 알린다
    if (cur) for (const t of cutTokens(fd)) if (await usedRow(t, "")) throw new FormError(CUT_AGAIN);
    if (cur) checkSeen(str(fd, "_ver", 40), cur, PROJECT_VER);
    const bad = formErrors();
    const v = await readProject(fd, me, cur, bad);
    const old = splitProjectDate(cur?.project_date ?? null);
    const after = await cutoverDone();
    const read = isMgmt(me) && fd.has("invoice_money") ? readInvoices(fd, cur, after, !!cur && after && isAdminTeam(me), bad) : null;
    bad.end();
    askOdd(fd, askEventYear(v.start_date, v.end_date, kstYear(), old));
    const invoices = read?.items ?? null, cuts = read?.cuts ?? [];
    const year = String(yearOfDate(v.start_date) ?? "all");
    // 행사의 해가 바뀌면 그 프로젝트가 보이도록 그 행사 연도의 목록으로 간다. 아니면 보던 목록 그대로다
    const list = "/projects" + qs({ gyear: year });
    if (cur) {
      // 이월은 관리팀이 정한 것이라, 이월이 풀리는 행사일 변경도 관리팀만 한다
      // 이월된 프로젝트: 이월된 해의 목록으로 돌아간다. 행사일을 이월된 해나 그 뒤로 옮기면 이월이 풀리므로(carryReleased)
      // 관리팀만 그렇게 옮길 수 있고, 프로젝트 저장과 같은 트랜잭션에서 이월을 지운다 (중간에 실패해 이월 표시만 남지 않게)
      const eventYear = Number(year) || 0;
      let carry: Carry | undefined;
      let uncarry = false;
      let title = ""; // 저장한 뒤의 이름: 안내와 변경 기록 제목이 옛 이름이 되지 않게
      // 이월 지우기·변경 기록은 저장과 같은 트랜잭션에서, 저장한 바로 그 모습으로 남긴다(동시-16: 예전엔 트랜잭션 밖에서 다시 읽었다)
      const { reopened, requestOff } = await updateProject(cur.pro_num, str(fd, "_ver", 40), v, invoices, me, async (c, r) => {
        title = r.after?.project_name ?? "";
        // 이월은 프로젝트를 잠근 뒤에 읽는다(이월 확정도 같은 행을 먼저 잠근다, repo/carry.withCarry). 예전엔 잠그기 전에 읽어 그사이 확정된 이월이 남았다
        carry = await getCarry(cur.pro_num, c);
        uncarry = carryReleased(carry?.to_year, eventYear);
        if (uncarry && !isAdminTeam(me))
          throw new FormError(`${carry?.to_year}년으로 이월된 프로젝트입니다. 행사 시작일을 ${carry?.to_year}년 이후로 옮기면 이월이 해제되므로 관리팀만 바꿀 수 있습니다. 관리팀에 요청해 주세요.`);
        const [was, is] = extraChange(r.before?.invoice_extra, r.after?.invoice_extra);
        if (uncarry) await setCarry(cur.pro_num, null, me, c);
        await audit(me, { kind: "project", action: "수정", num: cur.pro_num, pro: cur.pro_num, title, before: { ...r.before, invoice_extra: was, ...eventTimesOf(r.before) }, after: { ...r.after, invoice_extra: is, ...eventTimesOf(r.after) } }, c);
        if (uncarry)
          await audit(me, { kind: "project", action: "수정", num: cur.pro_num, pro: cur.pro_num, title, before: carryLog(carry), after: carryLog(undefined), note: `행사 시작일이 ${eventYear}년으로 바뀌어 이월(${carry?.to_year}년)을 해제함` }, c);
        if (cuts.length && r.after) await addCuts(me, fd, cuts, r.after, c as PoolConnection);
      }, cuts.length ? { lock: menuLock("reserve"), gate: async (c) => { if (!(await menuOpenIn("reserve", c))) throw new FormError(RESERVE_CLOSED); } } : undefined);
      const note = (cuts.length ? ` 리저브 ${cuts.reduce((s, x) => s + x.amount, 0).toLocaleString("ko-KR")}원을 「리저브」에 등록했습니다.` : "") + (reopened ? REOPEN_NOTE : requestOff ? REQUEST_OFF_NOTE : "");
      if (carry?.to_year && uncarry) {
        redirect(withMsg(list, `프로젝트를 수정했습니다. 행사일이 ${eventYear}년으로 바뀌어 이월 표시는 해제했습니다. (${title})${note}`));
      }
      // 행사일을 다른 해로 옮겼으면 번호는 그대로이고 목록의 해만 바뀐다는 것을 알려 준다 (번호는 한 번 받으면 못 바꾼다)
      const beforeYear = baseYearOf(cur.project_edate, cur.project_name);
      const moved = !carry?.to_year && eventYear && beforeYear && eventYear !== beforeYear;
      const shown = moved ? list : fd.get("back") ? backTo(fd, "/projects") : carry?.to_year ? "/projects" + qs({ gyear: String(carry.to_year) }) : list;
      const { code } = splitCode(cur.project_name);
      redirect(withMsg(shown, moved
        ? `프로젝트를 수정했습니다. 행사일이 ${eventYear}년으로 바뀌어 ${eventYear}년 목록에 표시됩니다.${code ? ` 프로젝트 번호 [${code}]는 그대로입니다.` : ""} (${title})${note}`
        : `프로젝트를 수정했습니다. (${title})${note}`));
    }
    // 등록한 다음 할 일은 견적 등록이라 그 프로젝트의 견적서를 연다
    const quote = (id: number) => `/projects/${id}/quotation`;
    const done = (code: string) => `프로젝트를 등록했습니다. 번호 [${code}]`;
    const made = await insertProject(v, me.neo_id, invoices, undefined, async (c, neo) => {
      await audit(me, { kind: "project", action: "추가", num: neo?.pro_num ?? 0, pro: neo?.pro_num, title: neo?.project_name ?? v.project_name, after: { ...neo, ...eventTimesOf(neo) } }, c);
      keepResult(done(splitCode(neo?.project_name).code), neo ? quote(neo.pro_num) : list);
    });
    redirect(withMsg(quote(made.id), done(made.code)));
  }, "/projects");
}

const STEP: Record<Exclude<ProjectAction, ProjectRejectAction>, "manager" | "leader" | "admin" | "ceo"> = {
  manager: "manager",
  leader: "leader",
  admin: "admin",
  ceo: "ceo",
};
/** 누른 결재가 이미 되어 있는가 (다른 창·다른 사람이 먼저 누른 경우). 반려는 반려되어 돌아온 때만이다: 승인요청 칸이 비어 있기만 해도 된 것으로 보면, 반려되지 않았는데 완료 안내가 나온다 */
const already = (p: Project & { last_action?: string | null }, a: ProjectAction) =>
  a === "manager" ? yes(p.confirm_manager) : a === "leader" ? yes(p.confirm_kuckjang) : a === "admin" ? yes(p.confirm_admin) : a === "ceo" ? yes(p.confirm_ceo) : projectReturned(p);

/** 승인요청 취소를 못 했을 때의 안내(페이먼트 refusal 과 같은 말) */
const cancelRefusal = (p: Project & { last_action?: string | null }): { text: string; done: boolean } =>
  yes(p.confirm_kuckjang) || projectLocked(p) ? { text: "이미 승인되어 요청을 취소할 수 없습니다. 수정할 것이 있으면 결재자에게 반려를 요청해 주세요.", done: false }
    : yes(p.confirm_manager) ? { text: "승인요청은 담당자만 취소할 수 있습니다.", done: false }
      : p.last_action === "requestCancel" ? { text: "이미 승인요청이 취소된 프로젝트입니다.", done: true } : { text: projectStateReason(p), done: false };

/** 프로젝트 결재 단추 모두(승인요청·승인·반려·승인 취소)와 「요청 취소」(action=requestCancel) */
export async function projectApprove(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const proNum = num(fd, "pro_num");
    const action = str(fd, "action") as ProjectAction;
    const back = backOf(fd, "/projects");
    const p = await projectFor(me, proNum);
    let name = `(${p.project_name ?? ""})`;
    const seen = (x: Project) => void (name = `(${x.project_name ?? ""})`); // 잠근 뒤의 이름
    if (str(fd, "action") === "requestCancel") {
      if (await cancelProjectRequest(proNum, me, str(fd, ROUND_FIELD, 20), seen)) return redirect(withMsg(back, `승인요청을 취소했습니다. 수정한 뒤 다시 승인요청해 주세요. ${name}`));
      const no = cancelRefusal({ ...(await projectFor(me, proNum)), last_action: (await approvalLog("project", proNum)).at(-1)?.action });
      return redirect(withMsg(back, `${no.text} ${name}`, no.done ? "msg" : "error"));
    }
    // 할 수 있는 승인인지(차례·지금 팀장·행사일·팀장 없음)는 저장하는 함수가 프로젝트를 잠그고 본다. 못 했으면 지금 상태를 그대로 알린다
    let ok: boolean, reason = "";
    if (isProjectReject(action)) {
      // 반려·승인 취소: 사유는 프로젝트 반려 사유 목록에서 고른다.
      // 반려 창이 아직 페이먼트 반려 사유를 보여 주므로 그 목록에서 고른 것도 받는다. 창이 projectRejectReasons 를 쓰게 바꾸면 rejectReasons 를 뺀다
      const st = await getSettings();
      reason = readReason(fd, projectReasonName(action), [...st.projectRejectReasons, ...st.rejectReasons]);
      ok = await rejectProject(proNum, action, me, reason, str(fd, ROUND_FIELD, 20), seen);
    } else {
      // PO 없음 사유: 고르는 칸이 있는 화면은 목록에서, 직접 적는 칸만 있는 화면은 적은 글로
      const po = action !== "manager" ? "" : fd.has(PO_REASON_AT.pick) ? readReason(fd, PO_REASON, (await getSettings()).poReasons, PO_REASON_AT) : text(fd, "po_reason", 1000, PO_REASON);
      ok = await setProjectFlag(proNum, STEP[action], me, str(fd, "_seen", 40), str(fd, ROUND_FIELD, 20), seen, po);
    }
    if (!ok) {
      const now = { ...(await projectFor(me, proNum)), last_action: (await approvalLog("project", proNum)).at(-1)?.action };
      if (action === "admin" && stuckNoLeader(now, await leaderIdForSubteam(now.subteam))) throw new FormError(noLeaderText(now.subteam, "stuck"));
      // 차례는 맞는데 못 했으면 그사이 담당이 바뀐 것(팀장이 바뀜, 등록자가 아님)
      const waits = projectWaits(now);
      const denied = action === "manager" ? !yes(now.confirm_manager) : waits[action.replace("Reject", "") as "leader" | "admin" | "ceo"];
      // 이미 그렇게 처리돼 있을 때만 안내로, 아니면 오류로 알린다. 다음 결재를 기다리는 중이면 이미 처리됐다는 말부터 한다(페이먼트 refusal 과 같다)
      const done = already(now, action);
      if (done && isProjectReject(action) && !(await rejectedByMe("project", proNum, me, reason))) throw new FormError(OTHER_REJECTED);
      const first = done && (waits.leader || waits.admin || waits.ceo) ? "이미 처리된 결재입니다. " : "";
      redirect(withMsg(back, `${first}${projectStateReason(now)}${denied ? " 지금 이 단계를 맡은 사람만 할 수 있습니다." : ""} 화면을 새로 불러왔습니다. ${name}`, done ? "msg" : "error"));
    }
    redirect(withMsg(back, `${isProjectReject(action) ? projectRejectedText(action, await writerGone(proNum)) : action === "manager" ? "승인요청했습니다." : "승인했습니다."} ${name}`));
  }, "/projects");
}

export async function removeProject(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const proNum = num(fd, "pro_num");
    const back = backOf(fd, "/projects");
    const p = await projectFor(me, proNum);
    const why = projectDeleteBlock(me, p, await childCounts(proNum));
    if (why) throw new FormError(why);
    // 잠근 최신 행과 다시 센 수에 같은 규칙을 적용한다: 그사이 승인요청·페이먼트가 생기면 견적 줄까지 지우지 않게
    let lines = 0;
    await deleteProject(proNum, { guard: (now, n) => (canSeeProject(me, now) ? projectDeleteBlock(me, now, n) : NOT_SEEN), seen: str(fd, "_ver", 40) }, async (c, b, events) => {
      lines = b.lines.length;
      // 함께 지운 것도 하나하나 남긴다: 예전엔 건수만 적어, 잘못 지운 견적·이월·대조표 값을 기록에서 되살릴 수 없었다
      const { carry, ledger } = b.side;
      await audit(me, {
        kind: "project", action: "삭제", num: proNum, pro: proNum, title: b.project.project_name ?? "",
        before: { ...b.project, carry_year: carry?.to_year, kept_year: carry?.kept_year, ...b.side.event, members: await memberNames(b.side.event.members, c), ...(ledger.length ? { ledger_rows: ledger } : {}) },
        note: lines ? `견적 항목 ${lines}건도 함께 삭제함` : undefined,
      }, c);
      for (const [i, l] of b.lines.entries())
        await audit(me, { kind: "line", action: "삭제", num: l.num, pro: proNum, title: lineTitle(l), before: l, note: `프로젝트 삭제로 함께 삭제함 (${i + 1}번째 항목)` }, c);
      for (const e of events)
        await audit(me, { kind: "calendar", action: "수정", num: e.id, pro: proNum, title: e.title, before: { pro_num: proNum, project: b.project.project_name ?? "" }, after: { pro_num: null, project: "" }, note: "프로젝트 삭제로 관련 행사 연결을 해제함" }, c);
    });
    redirect(withMsg(back, lines ? `삭제했습니다. 견적 항목 ${lines}건도 함께 삭제했습니다.` : "삭제했습니다."));
  }, "/projects");
}

/**
 * 프로젝트 복사 (옛 「프로젝트 복사」): 내용과 견적 항목을 새 행사일의 프로젝트로 복사한다.
 * 번호의 해가 행사 시작일로 정해지므로 새 행사일을 먼저 받는다(CopyProject 창). 화면은 답의 주소로 옮긴다.
 */
export async function copyProjectAction(fd: FormData): Promise<Reply> {
  return reply([...fd.values()], async () => {
    const me = await requireUser();
    // 이미 복사한 전송인지부터 본다: 그사이 원본이 지워지거나 볼 수 없게 됐어도 만들어 둔 복사본으로 간다(그 화면이 권한을 다시 본다)
    if (!(await firstTime(fd))) return { ok: true, msg: "이미 복사했습니다." };
    const p = await projectFor(me, num(fd, "pro_num"));
    let msg = "";
    const bad = formErrors(), dates = readDates(fd, bad);
    bad.end();
    askOdd(fd, askEventYear(dates.start_date, dates.end_date, kstYear()));
    const made = await copyProject(p.pro_num, me, dates, undefined, async (c, r) => {
      const left = r.noReason.length;
      await audit(me, {
        kind: "project", action: "복사", num: r.id, pro: r.id, title: r.name, after: r.after,
        note: `원본: ${r.from} (번호 ${p.pro_num}), 견적 항목 ${r.lines}건 복사` + (left ? `, 사유 없는 조정 항목 ${left}건 제외 (항목 번호 ${r.noReason.join(", ")})` : "") +
          (r.stoppedPartners.length ? `, 사용 중지한 업체 ${r.stoppedPartners.join(", ")}의 업체명은 비움` : ""),
      }, c);
      const skipped = left ? ` 비고에 사유가 없는 조정 항목 ${left}건은 제외했습니다.` : "";
      msg = keepResult(`복사했습니다. 새 번호 [${r.code}], 견적 항목 ${r.lines}건(금액·실행가·업체명 포함).${skipped}${copyStopNote(r)} 행사명을 확인하고, 수정한 내용이 있으면 저장해 주세요. 잘못 복사했으면 목록에서 바로 삭제할 수 있습니다.`, `/projects/${r.id}/edit`);
    });
    // 목록에서 복사한 뒤 뒤로 가면 새 프로젝트가 빠진 옛 목록이 보이지 않게
    revalidatePath("/projects");
    return { ok: true, msg, href: withMsg(`/projects/${made.id}/edit`, msg) };
  }, fd.get("_once"));
}
