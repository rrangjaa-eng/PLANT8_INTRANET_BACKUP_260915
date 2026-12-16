"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { all, checkLen, FormError, INT_MAX, intOf, num, qs, safePath, str, text, withMsg } from "@/lib/form";
import { checkVer, firstTime, run } from "@/lib/action";
import { cmpYmd, dotOf, parseYmd } from "@/lib/dates";
import { MAX_QUOTATION, splitInvoiceAmount } from "@/lib/money";
import { isAdminTeam, isMgmt, teamOfSubteam, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { audit } from "@/lib/audit";
import { allSubteamsOf } from "@/lib/settingsRules";
import { canDeleteProject, canEditProject, projectActions, stuckNoLeader, type ProjectAction } from "@/lib/rules";
import { activeSubteams, leaderIdForSubteam } from "@/lib/repo/members";
import {
  childCounts, copyProject, deleteProject, getProject, insertProject, ledgerCount, PROJECT_VER, REOPEN_NOTE, resetProjectFlags, setProjectFlag, splitProjectDate, updateProject, writerGone,
  type InvoiceItem, type Project, type ProjectInput,
} from "@/lib/repo/projects";
import { clientByCode } from "@/lib/repo/masters";
import { listCode, splitCode } from "@/lib/projectCode";
import { getCarry, setCarry } from "@/lib/repo/carry";
import { baseYearOf } from "@/lib/carryRules";

async function readProject(fd: FormData, me: Member, cur: Project | undefined): Promise<ProjectInput> {
  const clientCode = text(fd, "client", 45, "클라이언트");
  if (!clientCode) throw new FormError("클라이언트를 골라 주세요.");
  const client = await clientByCode(clientCode);
  if (!client) throw new FormError("등록된 클라이언트를 골라 주세요. 목록에 없으면 「클라이언트 등록」에서 먼저 등록합니다.");

  // 팀: 경영관리만 고를 수 있다. 다른 사람은 자기 팀으로 고정(잘못 골라 내 목록에서 사라지는 일을 막는다).
  let team: string, subteam: string;
  if (isMgmt(me)) {
    subteam = str(fd, "subteam", 45);
    const allowed = new Set<string>([...(await activeSubteams()), ...allSubteamsOf(await getSettings()), cur?.subteam ?? ""]);
    if (!subteam || !allowed.has(subteam)) throw new FormError("담당 팀을 골라 주세요.");
    team = cur && (cur.subteam ?? "") === subteam && cur.team ? cur.team : teamOfSubteam(subteam);
  } else if (cur) {
    team = cur.team ?? "";
    subteam = cur.subteam ?? "";
  } else {
    team = (me.neo_team ?? "").trim();
    subteam = (me.neo_subteam ?? "").trim();
    if (!team || !subteam) throw new FormError("내 계정에 소속 팀이 없어 프로젝트를 등록할 수 없습니다. 경영관리에 팀 지정을 요청해 주세요.");
  }

  // 행사명 칸에 [26001]을 같이 적었으면 번호와 이름을 나눠 받는다
  // 고칠 때는 옛 3자리 번호([131])도 번호로 본다
  const typed = (cur ? listCode : splitCode)(String(fd.get("projectname") ?? "").trim());
  const name = checkLen(typed.rest.trim(), 480, "행사명");
  if (!name) throw new FormError("행사명을 적어 주세요.");
  const curCode = listCode(cur?.project_name).code;
  // 번호는 시스템만 정한다: 등록 때는 자동으로 매기고, 한 번 정해지면 누구도 바꿀 수 없다 (사용자 결정 2026-11-25)
  const sent = str(fd, "code", 30).replace(/[\[\]\s]/g, "") || typed.code;
  if (cur && sent && sent !== curCode) throw new FormError("프로젝트 번호는 한 번 정해지면 바꿀 수 없습니다. 행사명만 고쳐 주세요.");
  if (!cur && sent) throw new FormError("프로젝트 번호는 저장할 때 자동으로 매깁니다. 행사명 앞의 [번호]는 빼고 적어 주세요.");
  const code = "";

  // 행사일: 달력에서 고른 날짜만. 옛 자료 중 행사일이 비어 있던 건을 고칠 때만 비워 둘 수 있다.
  const startRaw = str(fd, "start_date", 20);
  const endRaw = str(fd, "end_date", 20);
  const start = parseYmd(startRaw);
  const end = parseYmd(endRaw);
  const hadDate = !!parseYmd(splitProjectDate(cur?.project_date ?? null).start);
  if (startRaw && !start) throw new FormError("행사 시작일이 달력에 없는 날짜입니다. 다시 골라 주세요.");
  if (endRaw && !end) throw new FormError("행사 종료일이 달력에 없는 날짜입니다. 다시 골라 주세요.");
  if (!start && (!cur || hadDate)) throw new FormError("행사 시작일을 골라 주세요.");
  if (!start && end) throw new FormError("행사 종료일만 있습니다. 시작일도 골라 주세요.");
  if (start && end && cmpYmd(end, start) < 0) throw new FormError("행사 종료일이 시작일보다 앞섭니다. 날짜를 확인해 주세요.");

  const poGbn = str(fd, "po_gbn", 1) === "Y" ? "Y" : "N";
  return {
    client: clientCode,
    client_kor: client.partner_name ?? "",
    client_name: text(fd, "client_name", 45, "클라이언트 담당자"),
    team,
    subteam,
    project_quotation: intOf(fd.get("quotation"), "사전견적 금액", { max: MAX_QUOTATION }),
    start_date: start ? dotOf(start) : "",
    end_date: end ? dotOf(end) : "",
    project_place: text(fd, "place", 500, "장소"),
    project_target: text(fd, "targetsize", 500, "규모"),
    project_name: name,
    po_gbn: poGbn,
    // PO 「없음」이면 번호를 남기지 않는다 (PO번호 검색에 잘못 걸리지 않게)
    po_number: poGbn === "Y" ? text(fd, "po_number", 45, "PO 번호") : "",
    description: text(fd, "description", 5000, "설명"),
    common_project: str(fd, "common_project") === "common" ? "common" : "team",
    code,
  };
}

/**
 * 계산서 줄. 금액 칸에는 옛 자료처럼 "22,629,017(카결 28,999,000)" 같은 메모를 뒤에 붙일 수 있고,
 * 합계에는 맨 앞 숫자만 더한다. 발행일은 옛 형식(2026.06.16)으로 저장한다.
 */
function readInvoices(fd: FormData): InvoiceItem[] {
  const money = all(fd, "invoice_money");
  const dates = all(fd, "invoice_date");
  const out: InvoiceItem[] = [];
  let total = 0;
  money.forEach((m, i) => {
    const d = dates[i] ?? "";
    if (!m && !d) return;
    const label = `계산서 ${i + 1}번째 줄`;
    let amount = "";
    if (m) {
      const hit = splitInvoiceAmount(m);
      if (!hit)
        throw new FormError(`${label}: 금액은 숫자로만 적어 주세요. 소수점이나 「만원」 같은 글자는 쓸 수 없고, 메모는 22,629,017(카결 28,999,000)처럼 숫자 뒤 괄호 안에 적습니다. (입력한 값: ${m.slice(0, 30)})`);
      const n = intOf(hit.amount, `${label} 금액`, { min: -INT_MAX, max: INT_MAX });
      total += n;
      amount = n.toLocaleString("ko-KR") + hit.memo;
    }
    const p = parseYmd(d);
    if (d && !p) throw new FormError(`${label}: 발행일이 달력에 없는 날짜입니다.`);
    out.push({ money: amount, date: p ? dotOf(p) : "" });
  });
  if (Math.abs(total) > INT_MAX) throw new FormError(`계산서 합계가 너무 큽니다. ${INT_MAX.toLocaleString("ko-KR")}원까지 넣을 수 있습니다.`);
  if (JSON.stringify(out.map((x) => x.money)).length > 500 || JSON.stringify(out.map((x) => x.date)).length > 1000)
    throw new FormError("계산서 줄이 너무 많거나 메모가 깁니다. 메모를 줄여 주세요.");
  return out;
}

export async function saveProject(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const proNum = num(fd, "pro_num");
    const cur = proNum ? await projectFor(me, proNum) : undefined;
    if (cur && !canEditProject(me, cur))
      throw new FormError("관리팀·대표 승인이 끝난 프로젝트는 경영관리만 고칠 수 있습니다. 고쳐야 하면 관리팀에 요청해 주세요.");
    const v = await readProject(fd, me, cur);
    const invoices = isMgmt(me) && fd.has("invoice_money") ? readInvoices(fd) : null;
    const year = v.start_date ? v.start_date.slice(0, 4) : "all";
    // 등록·수정한 프로젝트가 바로 보이도록 그 행사 연도의 목록으로 돌아간다
    const list = "/projects" + qs({ gyear: year });
    if (cur) {
      checkVer(fd, cur, PROJECT_VER);
      // 이월은 관리팀이 정한 것이라, 이월이 풀리는 행사일 변경도 관리팀만 한다
      const carry = await getCarry(cur.pro_num);
      if (carry?.to_year && Number(year) >= carry.to_year && !isAdminTeam(me))
        throw new FormError(`${carry.to_year}년으로 이월된 프로젝트입니다. 행사 시작일을 ${carry.to_year}년 이후로 옮기면 이월이 풀리므로 관리팀만 바꿀 수 있습니다. 관리팀에 요청해 주세요.`);
      // 이월된 프로젝트: 이월된 해의 목록으로 돌아간다. 행사일을 이월된 해나 그 뒤로 옮겼으면 이월은 뜻이 없어지므로
      // 프로젝트 저장과 같은 트랜잭션에서 지운다 (점검 B-15: 중간에 실패해 이월 표시만 남지 않게)
      const eventYear = Number(year) || 0;
      const uncarry = !!(carry?.to_year && eventYear && carry.to_year <= eventYear);
      const { reopened } = await updateProject(cur.pro_num, v, invoices, me, uncarry ? (c) => setCarry(cur.pro_num, null, me, c) : undefined);
      const note = reopened ? REOPEN_NOTE : "";
      await audit(me, { kind: "project", action: "수정", num: cur.pro_num, pro: cur.pro_num, title: cur.project_name ?? "", before: cur, after: await getProject(cur.pro_num) });
      if (carry?.to_year && uncarry) {
        await audit(me, { kind: "project", action: "수정", num: cur.pro_num, pro: cur.pro_num, title: cur.project_name ?? "", before: { carry_year: carry.to_year }, after: { carry_year: "" }, note: `행사 시작일이 ${eventYear}년으로 바뀌어 이월(${carry.to_year}년)을 지움` });
        redirect(withMsg(list, `프로젝트를 수정했습니다. 행사일이 ${eventYear}년으로 바뀌어 이월 표시는 지웠습니다. (${cur.project_name ?? ""})${note}`));
      }
      const shown = carry?.to_year ? "/projects" + qs({ gyear: String(carry.to_year) }) : list;
      // 행사일을 다른 해로 옮겼으면 번호는 그대로이고 목록의 해만 바뀐다는 것을 알려 준다 (번호는 한 번 받으면 못 바꾼다)
      const beforeYear = baseYearOf(cur.project_edate, cur.project_name);
      const moved = !carry?.to_year && eventYear && beforeYear && eventYear !== beforeYear;
      const { code } = splitCode(cur.project_name);
      redirect(withMsg(shown, moved
        ? `프로젝트를 수정했습니다. 행사일이 ${eventYear}년으로 바뀌어 ${eventYear}년 목록에 나옵니다.${code ? ` 프로젝트 번호 [${code}]는 그대로입니다.` : ""} (${cur.project_name ?? ""})${note}`
        : `프로젝트를 수정했습니다. (${cur.project_name ?? ""})${note}`));
    }
    if (!(await firstTime(fd))) redirect(withMsg(list, "이미 등록되었습니다. 저장이 두 번 전송되어 한 번만 등록했습니다."));
    const made = await insertProject(v, me.neo_id, invoices);
    const neo = await getProject(made.id);
    await audit(me, { kind: "project", action: "추가", num: made.id, pro: made.id, title: neo?.project_name ?? v.project_name, after: neo });
    redirect(withMsg(list, `프로젝트를 등록했습니다. 번호 [${made.code}]`));
  }, "/projects");
}

const STEP: Record<Exclude<ProjectAction, "ceoCancel">, "manager" | "leader" | "admin" | "ceo"> = {
  manager: "manager",
  leader: "leader",
  admin: "admin",
  ceo: "ceo",
};
const yes = (v: string | null) => (v ?? "").trim() === "Y";
/** 그 승인이 이미 되어 있는가 (다른 창·다른 사람이 먼저 누른 경우) */
const already = (p: Project, a: ProjectAction) =>
  a === "manager" ? yes(p.confirm_manager) : a === "leader" ? yes(p.confirm_kuckjang) : a === "admin" ? yes(p.confirm_admin) : a === "ceo" ? yes(p.confirm_ceo) : !yes(p.confirm_ceo);

export async function projectApprove(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const proNum = num(fd, "pro_num");
    const action = str(fd, "action") as ProjectAction;
    const back = safePath(str(fd, "back", 1000), "/projects");
    const p = await projectFor(me, proNum);
    const leader = await leaderIdForSubteam(p.subteam);
    if (!projectActions(me, p, leader, await writerGone(proNum)).includes(action)) {
      if (action in STEP || action === "ceoCancel") {
        if (already(p, action)) redirect(withMsg(back, "이미 처리된 승인입니다. 화면을 새로 불러왔습니다."));
      }
      if (action === "admin" && stuckNoLeader(p, leader))
        throw new FormError(`담당 팀(${(p.subteam ?? "").trim() || "팀 없음"})에 팀장이 없어 팀장 승인에서 멈춰 있습니다. 「직원현황」에서 그 팀의 팀장을 지정하면 팀장 승인부터 이어집니다.`);
      throw new FormError("지금은 이 승인을 할 수 없습니다. 앞 단계 승인이 끝났는지 확인해 주세요.");
    }
    // 팀장이 없는 팀은 승인요청부터 막는다 (페이먼트와 같게. 사용자 결정 2026-12-10)
    if (action === "manager" && !leader)
      throw new FormError(`담당 팀(${(p.subteam ?? "").trim() || "팀 없음"})에 결재할 팀장이 없어 승인요청할 수 없습니다. 관리팀에 「직원현황」에서 팀장 지정을 요청해 주세요.`);
    const ok =
      action === "ceoCancel"
        ? await resetProjectFlags(proNum, me)
        : await setProjectFlag(proNum, STEP[action], me, action === "manager" && leader === me.neo_id);
    if (!ok) redirect(withMsg(back, "이미 처리됐거나 그사이 앞 단계 승인이 바뀌었습니다. 화면을 새로 불러왔습니다."));
    redirect(withMsg(back, action === "ceoCancel" ? "승인을 취소했습니다. 담당 승인요청부터 다시 진행합니다." : action === "manager" ? "승인요청했습니다." : "승인했습니다."));
  }, "/projects");
}

export async function removeProject(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const proNum = num(fd, "pro_num");
    const back = safePath(str(fd, "back", 1000), "/projects");
    const p = await projectFor(me, proNum);
    if (!canDeleteProject(me, p)) throw new FormError("삭제할 권한이 없습니다. 등록한 사람이 승인요청 전에만 지울 수 있습니다.");
    // 관리팀이 적은 회계 원장 대조표가 함께 지워지므로, 적힌 프로젝트는 관리팀만 지운다
    if ((await ledgerCount(proNum)) > 0 && !isAdminTeam(me))
      throw new FormError("회계 원장 대조표에 적힌 프로젝트입니다. 지우면 대조표 값도 함께 지워지므로 관리팀만 삭제할 수 있습니다.");
    const c = await childCounts(proNum);
    // 지급요청·법인카드가 있으면 막는다. 견적 줄만 있는 프로젝트(잘못 만든 복사본 등)는 줄까지 함께 지운다 (확인 창에 줄 수를 알린다)
    if (c.payments || c.cards)
      throw new FormError(`페이먼트 ${c.payments}건, 법카 ${c.cards}건이 남아 있어 삭제할 수 없습니다. 먼저 정리해 주세요.`);
    // 승인요청이 올라갔거나 승인된 프로젝트는 예전처럼 줄을 먼저 정리해야 한다 (승인된 견적이 한 번에 사라지지 않게)
    if (c.lines && [p.confirm_manager, p.confirm_admin, p.confirm_ceo].some((v) => (v ?? "").trim() === "Y"))
      throw new FormError(`승인요청했거나 승인된 프로젝트입니다. 견적 줄 ${c.lines}건을 먼저 지운 뒤 삭제해 주세요.`);
    await deleteProject(proNum, {
      ledgerOk: isAdminTeam(me),
      // 잠근 최신 행에 같은 규칙을 다시 적용한다: 그사이 승인요청이 올라가면 견적 줄까지 지우지 않게 (검토 12-16)
      recheck: (now, lines) =>
        !canDeleteProject(me, now)
          ? "승인요청이 올라갔거나 권한이 바뀌었습니다."
          : lines && [now.confirm_manager, now.confirm_admin, now.confirm_ceo].some((v) => (v ?? "").trim() === "Y")
            ? `승인요청된 프로젝트입니다. 견적 줄 ${lines}건을 먼저 지운 뒤 삭제해 주세요.`
            : null,
    });
    await audit(me, { kind: "project", action: "삭제", num: proNum, pro: proNum, title: p.project_name ?? "", before: p, note: c.lines ? `견적 줄 ${c.lines}건도 함께 지움` : undefined });
    redirect(withMsg(back, c.lines ? `삭제했습니다. 견적 줄 ${c.lines}건도 함께 지웠습니다.` : "삭제했습니다."));
  }, "/projects");
}

/** 프로젝트 복사 (옛 「프로젝트 복사」): 내용과 견적 줄을 새 번호의 프로젝트로 복사한다 */
export async function copyProjectAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const back = safePath(str(fd, "back", 1000), "/projects");
    const p = await projectFor(me, num(fd, "pro_num"));
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 복사했습니다. 목록에서 새 프로젝트를 확인해 주세요."));
    const made = await copyProject(p, me.neo_id);
    await audit(me, { kind: "project", action: "복사", num: made.id, pro: made.id, title: (await getProject(made.id))?.project_name ?? "", note: `원본: ${p.project_name ?? ""} (번호 ${p.pro_num}), 견적 줄 ${made.lines}건 복사` });
    redirect(withMsg(`/projects/${made.id}/edit`, `복사했습니다. 새 번호 [${made.code}], 견적 줄 ${made.lines}건(금액·실행가·업체명 포함). 행사명·행사일을 고쳐 저장해 주세요. 잘못 복사했으면 목록에서 바로 삭제할 수 있습니다.`));
  }, "/projects");
}
