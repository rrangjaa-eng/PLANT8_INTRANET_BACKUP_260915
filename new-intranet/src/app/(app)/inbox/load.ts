import { snapshot } from "@/lib/db";
import { addDaysIso, kstTodayIso, kstYear, yearOfDate } from "@/lib/dates";
import { mainOf, PLAN_DAYS, PLAN_MAX, plansOf } from "@/lib/homeBand";
import { won } from "@/lib/money";
import { isAdminTeam, nameKey, roleOf, sameId, sameName, type Member } from "@/lib/roles";
import { isRejectAction, paymentActions, projectActions, projectReturned, stuckNoLeader, type PaymentAction, type ProjectAction } from "@/lib/rules";
import type { Sort } from "@/lib/sort";
import { leaderMap, leaderOf, personNames } from "@/lib/repo/members";
import { dateReasons } from "@/lib/repo/paymentNotes";
import { accountMismatch } from "@/lib/repo/accounts";
import { dueChanges, listSigns } from "@/lib/repo/paymentSigns";
import { listPayments, PAYMENT_SORT, QUEUE_ORDER, upcomingDues, type PaymentRow } from "@/lib/repo/payments";
import { leaveQueue, loadTodo, payReasons } from "@/lib/repo/todo";
import { listCalendar, type CalItem } from "@/lib/repo/calendar";
import { CAL_MEMBER, joinedBy, PROJECT_MEMBER } from "@/lib/repo/eventExtra";
import { balance, balanceNextYear, leaveBooks, leavesIn, needsStart, type LeaveListed } from "@/lib/repo/leave";
import { listProjects, PROJECT_QUEUE_ORDER, PROJECT_SORT, projectSeen, requestSums, type ProjectRow } from "@/lib/repo/projects";

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 한 단계에서 한 번에 보여 주는 건수. 넘으면 목록 화면으로 안내한다 */
export const MAX = 100;
/** 결재할 것 위에 두는 내 건은 조금만 보인다: 정리하지 않은 옛 건이 많으면 결재할 것이 밀려난다. 반려된 건은 결재할 것이 있을 때만 줄인다 */
const TOP_MAX = 5;

/** 결재 대기에 보일 프로젝트 단추: 승인과 그 단계의 반려 (승인요청·대표 승인 취소는 대기함에 두지 않는다) */
const PRO_SHOW: readonly ProjectAction[] = ["leader", "leaderReject", "admin", "adminReject", "ceo", "ceoReject"];

/** 표 두 개가 주소의 sort 하나를 같이 쓰므로 프로젝트 표의 칸 이름에는 앞에 pro- 를 붙인다 */
export const PRO_KEY = "pro-";
export const INBOX_SORT: Record<string, unknown> = { ...PAYMENT_SORT, ...Object.fromEntries(Object.keys(PROJECT_SORT).map((k) => [PRO_KEY + k, 1])) };

export type PayItem = { p: PaymentRow; show: readonly PaymentAction[] };
/** seen: 승인 단추가 보낼 「본 내용」 지문(repo/projects.projectSeen) */
export type ProItem = { p: ProjectRow; acts: ProjectAction[]; seen: string };

/** left: 신청자가 지금 쓸 수 있는 남은 연차(칸). 입사일이나 남은 연차를 입력하지 않은 직원은 null. nextLeft: 내년 날짜가 있는 신청이면 내년 남은 연차. near: 신청한 기간에 걸친 같은 팀 일정과 신청자가 참여하는 일정 */
export type LeaveItem = { r: LeaveListed; left: number | null; nextLeft: number | null; near: CalItem[] };

/**
 * 내가 결재할 연차·휴가. 「같은 날 일정」은 결재하는 사람이 캘린더에서 또렷하게 볼 수 있는 것(listCalendar) 안에서만 고른다.
 * 달력·장부는 신청이 여러 건이어도 한 번만 읽는다.
 */
async function gatherLeaves(me: Member): Promise<LeaveItem[]> {
  const list = await leaveQueue(me);
  if (!list.length) return [];
  const from = list.reduce((a, r) => (r.start_date < a ? r.start_date : a), list[0].start_date), to = list.reduce((a, r) => (r.end_date > a ? r.end_date : a), list[0].end_date);
  const who = [...new Set(list.map((r) => r.neo_id))];
  const [books, cal, leaves, joins] = await Promise.all([
    leaveBooks(who), listCalendar(me, from, to), leavesIn(from, to),
    Promise.all(who.map(async (id) => [id, await joinedBy(PROJECT_MEMBER, id), await joinedBy(CAL_MEMBER, id)] as const)),
  ]);
  const mine = roleOf(me).team, shown = cal.filter((i) => !i.dim && !i.paper && i.kind !== "공지" && i.kind !== "휴일");
  return list.map((r) => {
    const book = books(r.neo_id), [, pros, events] = joins.find(([id]) => sameId(id, r.neo_id))!;
    // 신청자 본인의 연차는 같은 날 일정이 아니다
    const own = new Set(leaves.filter((x) => sameId(x.neo_id, r.neo_id)).map((x) => `leave-${x.id}`));
    const near = shown.filter((i) => i.start <= r.end_date && i.end >= r.start_date && !own.has(i.key)
      && (sameName(i.team || mine, r.team) || (i.open !== null && (i.kind === "행사" ? pros : i.kind === "일정" ? events : null)?.has(i.open))));
    return { r, left: book.hire_date && !needsStart(book) ? balance(book).left : null, nextLeft: book.hire_date && yearOfDate(r.end_date)! > kstYear() ? balanceNextYear(book).left : null, near };
  });
}

/**
 * 결재 대기에 보일 것을 모은다. 누가 무엇을 결재할 수 있는지는 목록 화면과 같은 규칙(rules.ts paymentActions·projectActions)으로 정한다.
 * 여기서 새로 정하는 권한은 없다. 줄과 줄에 붙는 표시는 한 시점으로 읽는다(db.snapshot).
 */
/** all: 등록자가 할 수 없게 된 건을 줄이지 않고 보인다 */
export const loadInbox = (me: Member, sort?: Sort, all = false) => snapshot(() => gather(me, sort, all));
async function gather(me: Member, sort: Sort | undefined, all: boolean) {
  const adminTeam = isAdminTeam(me);
  const none = { list: [] as ProjectRow[], total: 0 };
  const proSort = sort?.key.startsWith(PRO_KEY) ? { ...sort, key: sort.key.slice(PRO_KEY.length) } : undefined;

  const today = kstTodayIso(), until = addDaysIso(today, PLAN_DAYS);
  const [payList, proList, returned, returnedPros, drafts, inFlight, proByTeam, proByCeo, leaders, stuckList, leaves, dues, soon, todo] = await Promise.all([
    // 어느 단계든 지금 내가 승인할 수 있는 페이먼트 (한 건은 한 번만, 건수도 SQL 한 번)
    // 순서는 팀장 승인이 끝난 것, 그 안에서 오래 기다린 것부터: 100건이 넘어도 오래된 건이 빠지지 않는다
    listPayments({ awaitsMe: true, gyear: "all" }, me, 0, MAX, proSort ? undefined : sort, QUEUE_ORDER),
    // 프로젝트도 같은 방식: 어느 단계든 지금 내 차례인 것 (rules.projectWaits)
    listProjects({ awaitsMe: true, gyear: "all" }, me, 0, MAX, proSort, PROJECT_QUEUE_ORDER),
    // 반려되어 돌아온 내 지급요청: 고쳐서 다시 올려야 하는 것
    listPayments({ confirm: "R", writer: me.neo_id, gyear: "all" }, me, 0, MAX),
    listProjects({ confirm: "R", writer: me.neo_id, gyear: "all" }, me, 0, MAX),
    // 등록만 하고 승인요청하지 않은 내 페이먼트: 승인요청해야 결재가 시작된다. 새것부터
    listPayments({ confirm: "N", writer: me.neo_id, gyear: "all" }, me, 0, TOP_MAX),
    // 내가 올려 결재 중인 페이먼트: 지금 누구 차례인지 보고, 필요하면 요청을 취소한다
    listPayments({ confirm: "O", writer: me.neo_id, gyear: "all" }, me, 0, MAX, undefined, QUEUE_ORDER),
    // 내가 올려 결재 중인 프로젝트. 목록의 「승인 구분」 두 가지(팀장·관리팀 대기, 대표 대기)는 겹치지 않고 합하면 결재 중 전부다
    listProjects({ confirm: "A", writer: me.neo_id, gyear: "all" }, me, 0, MAX, undefined, PROJECT_QUEUE_ORDER),
    listProjects({ confirm: "Y", writer: me.neo_id, gyear: "all" }, me, 0, MAX, undefined, PROJECT_QUEUE_ORDER),
    leaderMap(),
    // 관리팀에게만: 담당 팀에 팀장이 없어 팀장 승인에서 멈춘 프로젝트. 직원 현황에서 팀장을 지정해야 이어진다
    adminTeam ? listProjects({ noLeader: true, gyear: "all" }, me, 0, MAX) : Promise.resolve(none),
    gatherLeaves(me),
    // 메인 카드의 「다가오는 일정」
    upcomingDues(me, today, until, PLAN_MAX),
    listCalendar(me, today, until),
    loadTodo(me, today),
  ]);
  // 한 건의 단추는 그 건에서 내가 할 수 있는 결재 전부(rules.ts paymentActions). 두 단계에 함께 걸린 건(관리팀 팀장이 쓴 건 등)도 단추가 모두 붙는다
  const pays: PayItem[] = payList.list.map((p) => ({ p, show: paymentActions(me, p).filter((a) => a.endsWith("Approve") || isRejectAction(a)) }));
  // 프로젝트는 한 번에 한 단계만 기다리므로 단추도 그 단계의 승인·반려 한 벌 (projectActions 가 고른 것)
  const pros: ProItem[] = [];
  for (const p of proList.list) {
    const can = projectActions(me, p, leaderOf(leaders, p.subteam), Number(p.writer_gone) === 1);
    const acts = can.filter((a) => PRO_SHOW.includes(a));
    if (acts.length) pros.push({ p, acts, seen: "" });
  }
  const seen = await projectSeen([...pros, ...todo.gone.pros.list].map((x) => x.p).concat(todo.proDrafts.list));
  for (const x of pros) x.seen = seen.get(x.p.pro_num) ?? "";
  const sums = await requestSums([...todo.proDrafts.list, ...todo.gone.pros.list.map((x) => x.p)].map((p) => p.pro_num));
  const stuck = stuckList.list.filter((p) => stuckNoLeader(p, leaderOf(leaders, p.subteam)));
  /** 아이디 → 이름: 지금 직원과, 삭제된 등록자(기록에 남은 이름, 불편-30) */
  const wrote = [...pros.map((x) => x.p), ...stuck, ...todo.gone.pros.list.map((x) => x.p)].map((p) => p.writeid ?? "").filter((id) => id.trim());
  const people = await personNames(wrote);
  const writerName = new Map([...people.values()].map((p) => [p.neo_id, p.name]));
  for (const id of wrote) writerName.set(id, people.get(nameKey(id))!.name);
  // 100건(MAX)이 넘으면 화면엔 100건까지만 그리고, 건수는 SQL 건수 그대로 보인다 (예전엔 넘칠 때 전부 다시 읽어 셌다)
  const top = <T,>(list: T[]) => (leaves.length || pays.length || pros.length ? list.slice(0, TOP_MAX) : list);
  const returnedTop = top(returned.list);
  const payCount = payList.total;
  const proCount = proList.total;
  return {
    adminTeam,
    main: mainOf({ pays: payList, returned, drafts, inFlight }),
    plans: plansOf(today, dues, soon, won),
    leaves,
    pays,
    pros,
    // 건수(total)는 SQL 건수 그대로: 100건이 넘어도 줄지 않는다
    stuck: { list: stuck, total: stuckList.total },
    stuckPays: todo.stuckPays,
    returned: { ...returned, list: returnedTop },
    /** 반려된 내 페이먼트의 마지막 반려 사유 (P.NO → 사유) */
    payReason: await payReasons(returnedTop.map((p) => p.num)),
    returnedPros: { list: top(returnedPros.list.filter(projectReturned)), total: returnedPros.total },
    returnedLeaves: todo.leaves.returned,
    drafts,
    /** 행사가 끝났는데 승인요청하지 않은 내 프로젝트 */
    proDrafts: todo.proDrafts,
    /** 프로젝트 번호 → 승인요청 단추가 보낼 「본 내용」 지문 */
    seen,
    /** 프로젝트 번호 → 승인요청 창에 보일 숫자 */
    sums,
    /** 등록자가 할 수 없게 된 반려·승인요청 전 건. 옛 건이 많을 수 있어 조금만 보이고, 「모두 보기」(all)로 연다 */
    gone: { pays: { ...todo.gone.pays, list: all ? todo.gone.pays.list : todo.gone.pays.list.slice(0, TOP_MAX) }, pros: { ...todo.gone.pros, list: all ? todo.gone.pros.list : todo.gone.pros.list.slice(0, TOP_MAX) } },
    inFlightLeaves: todo.leaves.waiting,
    approved: todo.approved,
    cutover: todo.cutover,
    inFlight,
    // 두 묶음을 다시 오래 기다린 차례(PROJECT_QUEUE_ORDER)로. 요청한 때를 모르는 옛 건이 맨 앞
    inFlightPros: {
      list: [...proByTeam.list, ...proByCeo.list].sort((a, b) => cmp(a.requested_at ?? "", b.requested_at ?? "") || a.pro_num - b.pro_num).slice(0, MAX),
      total: proByTeam.total + proByCeo.total,
    },
    leaders,
    dueMoved: await dueChanges(inFlight.list),
    /** 결재할 페이먼트의 금액 합계 (화면에 보이는 100건이 아니라 전부) */
    paySum: payList.sum,
    payCount,
    proCount,
    why: await dateReasons(pays.map((x) => x.p.num)),
    // 입금 계좌가 업체 등록 계좌와 다른 건
    accDiff: await accountMismatch(pays.map((x) => x.p)),
    writerName,
    // 요청서를 열지 않고 승인해도 알아야 할 표시
    signs: await listSigns(pays.map((x) => x.p)),
  };
}
export type Inbox = Awaited<ReturnType<typeof loadInbox>>;
