/**
 * 연차 사용촉진 규칙(근로기준법 제61조, 12-30 사용자 결정). DB 를 읽지 않는다. 보내는 때의 셈은 leaveRules.promoWhen 하나다.
 * 대상은 법정 연차뿐이고(회사가 추가한 것은 아니다) 승인된 연차만 사용한 것으로 센다: 대기 중인 신청은 반려될 수 있다.
 */
import { addDaysIso, parseYmd } from "./dates";
import { FormError } from "./form";
import { DAY, daysText, isWorkDay, LEAVE_KINDS, monthGrants, monthsAfter, promoWhen, restOn, sendBy, settle, usesOf, workDays, type LeaveFacts, type LeaveKind, type Lot, type PromoGroup, type Use } from "./leaveRules";
import { periodText } from "./leaveText";

export type PromoStep = 1 | 2;
export type Span = { from: string; to: string };
export const PAPER_TITLE = { 1: "연차 사용 촉구서", 2: "연차 사용 시기 지정 통보서" } as const;
export const PLAN_TITLE = "연차 사용계획서";
/** 2차 통보서에 회사가 정한 날의 이름. 화면·문서·메일·캘린더가 함께 쓴다 */
export const COMPANY_DAY = "회사 지정일";
/** 메일 결과(lib/mail MailResult)를 화면과 변경 기록에 적는 이름. 빈칸: 결과를 적지 못하고 끊긴 것 */
const MAIL_NAMES: Record<string, string> = { sent: "메일 보냄", failed: "메일 실패", unknown: "메일 확인 안 됨", noaddr: "메일 주소 없음", nosmtp: "메일 설정 없음", off: "메일 안 보냄" };
export const mailName = (r: string) => MAIL_NAMES[r] ?? "메일 확인 안 됨";
/** 메일 한 통을 보내는 데 걸리는 가장 긴 시간으로 보는 값: 화면 요청 하나의 제한(Cloud Run 기본 5분). 이 안에는 다시 보내지 않는다 */
export const MAIL_WAIT_MS = 5 * 60_000;
/** 캘린더에 보이는 이름: 1차는 직원이 계획서에 정한 날, 2차는 회사가 정한 날 */
export const PLAN_DAY_NAME = { 1: "연차사용계획서", 2: COMPANY_DAY } as const;
/** 받은 날부터 이 안에 사용할 날짜를 알린다 */
export const REPLY_DAYS = 10;

/** 장부 한 줄. key: 부여 열쇠(M1~M11 · Y2027 · S2027-12-31) */
export type PromoLot = Lot & { key: string | null };
export type PromoSet = { grp: PromoGroup; expires: string; granted: number; left: number };
/** 부여할 연차(leaveRules.grantsDue)가 어느 묶음인가. 아직 장부에 없는 묶음도 화면에 보이려고 쓴다 */
export const dueSet = (g: { key: string; to: string }): Pick<PromoSet, "grp" | "expires"> => ({ grp: monthGrp(g.key) ?? "정기", expires: g.to });
const monthGrp = (key: string | null): PromoGroup | null => { const m = /^M(\d+)$/.exec(key ?? ""); return m && (Number(m[1]) <= 9 ? "첫해 9일" : "첫해 2일"); };

/**
 * 촉진할 묶음. 첫해 매월분은 먼저 생긴 9일(M1~M9)과 나중에 생긴 2일(M10·M11)의 때가 다르다.
 * 시작할 때 남은 일수로 입력한 첫해분은 몇 개월째 것인지 적혀 있지 않다. 먼저 생긴 것부터 썼다고 보아, 남은 것 가운데 늦게 생긴 몫(2일까지)을 「첫해 2일」로 나눈다.
 */
export function promoSets(hired: string, startDate: string | null, lots: readonly PromoLot[], uses: readonly Use[]): PromoSet[] {
  const yearEnd = addDaysIso(monthsAfter(hired, 12), -1), late = startDate ? Math.max(0, monthGrants(hired).filter((g) => g.from <= startDate).length - 9) * DAY : 0;
  const parts = lots.flatMap((l): (Lot & { grp: PromoGroup | null })[] => {
    if (!l.legal) return [{ ...l, grp: null }];
    const m = monthGrp(l.key);
    if (m) return [{ ...l, grp: m }];
    if (!l.key?.startsWith("S") || l.to !== yearEnd) return [{ ...l, grp: "정기" }];
    const two = Math.min(l.q, late);
    return [{ ...l, q: l.q - two, grp: "첫해 9일" as const }, { ...l, id: l.id + 0.5, q: two, grp: "첫해 2일" as const }].filter((x) => x.q > 0);
  });
  const { left } = settle(parts, uses), out = new Map<string, PromoSet>();
  for (const l of parts) {
    if (!l.grp) continue;
    const k = `${l.grp}|${l.to}`, s = out.get(k) ?? { grp: l.grp, expires: l.to, granted: 0, left: 0 };
    out.set(k, { ...s, granted: s.granted + l.q, left: s.left + left.get(l.id)! });
  }
  return [...out.values()].sort((a, b) => a.expires.localeCompare(b.expires) || a.grp.localeCompare(b.grp));
}

/** 보내는 기간. to: 법정 마지막 날, by: 쉬는 날을 피한 마지막 날(화면에 보이는 날) */
export type PromoWindow = { from: string; to: string; by: string };
export function firstWindow(grp: PromoGroup, expires: string, off: ReadonlySet<string> = new Set()): PromoWindow {
  const [from, to] = promoWhen(grp, expires).first;
  return { from, to, by: sendBy(to, off) };
}
/** 직원이 날짜를 알려야 하는 마지막 날. 토요일·공휴일이면 다음 근무일까지 기다린다(민법 제161조) */
export function replyBy(got: string): string {
  let d = addDaysIso(got, REPLY_DAYS);
  while (!isWorkDay(d)) d = addDaysIso(d, 1);
  return d;
}
/** got: 촉구서를 받은 날(아직이면 보낸 날이나 보낼 날로 어림한다) */
export function secondWindow(grp: PromoGroup, expires: string, got: string, off: ReadonlySet<string> = new Set()): PromoWindow {
  const to = promoWhen(grp, expires).second;
  return { from: addDaysIso(replyBy(got), 1), to, by: sendBy(to, off) };
}
export const inWindow = (w: PromoWindow, today: string) => w.from <= today && today <= w.to;
export const daysLeft = (w: PromoWindow, today: string) => { const n = (d: string) => Math.round((Date.parse(d) - Date.parse(today)) / 86400000); return n(w.by) >= 0 ? n(w.by) : n(w.to); };

/** 정한 날 하나가 지금 어떤가. used: 그날 승인된 연차로 쓴 몫. 휴일: 정한 뒤에 쉬는 날이 되어 연차를 쓸 수 없는 날이다(정하지 않은 것으로 돌아간다) */
export type DayState = Use & { used: number; state: "사용" | "예정" | "미사용" | "휴일" };
export const dayStates = (days: readonly Use[], taken: LeaveFacts["taken"], today: string, off: ReadonlySet<string> = new Set()): DayState[] => {
  const ok = usesOf(taken, "승인");
  return days.map((d) => {
    const used = Math.min(d.q, ok.reduce((n, u) => n + (u.date === d.date ? u.q : 0), 0));
    return { ...d, used, state: used === d.q ? "사용" : off.has(d.date) ? "휴일" : d.date < today ? "미사용" : "예정" };
  });
};
const sum = (d: readonly Use[]) => d.reduce((n, x) => n + x.q, 0);
/** 정했지만 아직 쓰지 않은 몫 */
export const openOf = (days: readonly DayState[]) => days.reduce((n, d) => n + (d.state === "휴일" ? 0 : d.q - d.used), 0);
/** 아직 날짜를 정하지 않은 연차. 정한 날에 못 쉰 것은 정한 것이다: 직원이 날짜를 바꾼다 */
export const undecided = (left: number, days: readonly DayState[]) => Math.max(0, left - openOf(days));

/** 고른 기간의 쉬는 날. max 까지만 채우고 마지막 날은 남은 몫만 쉰다(0.5일이 남았으면 반차 하루) */
export type PickRule = { min: string; max: string; off: readonly string[]; /** 이미 신청했거나 정한 날 */ busy: readonly string[]; limit: number; /** 남김없이 정해야 하는가(2차) */ all: boolean };
export function pickDays(spans: readonly Span[], r: PickRule): Use[] | string {
  const off = new Set(r.off), busy = new Set(r.busy), out = new Set<string>();
  for (const s of spans) {
    if (!parseYmd(s.from) || !parseYmd(s.to)) return "시작일과 종료일을 모두 입력해 주세요.";
    if (s.to < s.from) return "종료일은 시작일보다 빠를 수 없습니다.";
    if (s.from < r.min || s.to > r.max) return `${periodText(r.min, r.max)} 사이의 날짜를 선택해 주세요.`;
    const days = workDays(s.from, s.to, off);
    if (!days.length) return `${periodText(s.from, s.to)}은 모두 휴일입니다.`;
    for (const d of days) {
      if (busy.has(d)) return `${d.replaceAll("-", ".")}은 이미 신청했거나 정한 날입니다.`;
      if (out.has(d)) return `${d.replaceAll("-", ".")}이 두 번 들어 있습니다.`;
      out.add(d);
    }
  }
  const days = [...out].sort(), over = days.length * DAY - r.limit;
  if (!days.length) return "사용할 날짜를 선택해 주세요.";
  if (over >= DAY) return `${daysText(r.limit)}까지 정할 수 있습니다.`;
  if (r.all && over < 0) return `${daysText(r.limit)}을 모두 정해 주세요.`;
  return days.map((date, i) => ({ date, q: i === days.length - 1 && over > 0 ? DAY - over : DAY }));
}
/** 계획을 고쳐도 그대로 두는 날: 이미 썼거나, 그날로 연차를 신청해 결재를 기다리는 날 */
export const heldDays = (old: readonly DayState[], busy: ReadonlySet<string>): Use[] => old.filter((d) => d.used > 0 || busy.has(d.date)).map((d) => ({ date: d.date, q: d.used || d.q }));
/** 계획을 고칠 때: 못 쉰 날은 새로 정한 만큼 앞에서부터 지운다. 나머지 못 쉰 날은 「미사용」으로 남는다. limit: 그대로 두는 날(held)을 뺀, 정할 수 있는 몫 */
export function mergePlan(old: readonly DayState[], picked: readonly Use[], limit: number, held: readonly Use[] = heldDays(old, new Set())): Use[] {
  const keep = new Set(held.map((d) => d.date)), missed = old.filter((d) => d.state === "미사용" && !keep.has(d.date));
  let room = limit - sum(picked);
  const kept: Use[] = [];
  for (const d of [...missed].reverse()) { const q = Math.min(d.q, room); if (q > 0) { kept.push({ date: d.date, q }); room -= q; } }
  return [...held, ...kept, ...picked].sort((a, b) => a.date.localeCompare(b.date));
}

/** 이어지는 날을 한 줄로: 사이에 쉬는 날만 있으면 이어진 것이다. 상태가 다르면 나눈다 */
export function spansOf<D extends Use & { state?: string }>(days: readonly D[], off: ReadonlySet<string> = new Set()): (Span & { q: number; state?: string })[] {
  const out: (Span & { q: number; state?: string })[] = [];
  for (const d of days) {
    const last = out[out.length - 1];
    if (last && last.state === d.state && !workDays(addDaysIso(last.to, 1), addDaysIso(d.date, -1), off).length) { last.to = d.date; last.q += d.q; }
    else out.push({ from: d.date, to: d.date, q: d.q, state: d.state });
  }
  return out;
}
/**
 * 정한 날 가운데 아직 연차를 신청하지 않은 것(1-1 점검 33번). 화면의 「이 날짜로 신청」이 이 날짜와 구분으로 신청 창을 연다: 저절로 올리지는 않는다.
 * 하루가 안 되게 정한 날(남은 연차가 0.5일)은 하루만 신청하는 구분이라 따로 낸다. busy: 이미 신청한 날
 */
export type AskSpan = Span & { q: number; kind: LeaveKind };
export function askSpans(days: readonly DayState[], busy: ReadonlySet<string>, off: ReadonlySet<string> = new Set()): AskSpan[] {
  const free = days.filter((d) => (d.state === "예정" || d.state === "미사용") && !busy.has(d.date));
  const whole = spansOf(free.filter((d) => d.q >= DAY).map(({ date, q }) => ({ date, q })), off).map(({ from, to, q }) => ({ from, to, q, kind: "연차" as LeaveKind }));
  const part = free.filter((d) => d.q < DAY).map((d) => ({ from: d.date, to: d.date, q: d.q, kind: (d.q >= LEAVE_KINDS["오전 반차"].days ? "오전 반차" : "반반차") as LeaveKind }));
  return [...whole, ...part].sort((a, b) => a.from.localeCompare(b.from));
}
/** 그 날짜와 구분이 채워진 신청 창의 주소 */
export const askHref = (s: AskSpan) => `/leave?new=1&start=${s.from}&end=${s.to}&kind=${encodeURIComponent(s.kind)}`;
/** 이미 쉬는 날(재택은 아니다) */
export const busyDays = (taken: LeaveFacts["taken"]) => [...new Set(taken.map((t) => t.day))].filter((d) => restOn(taken, d) > 0);

/** 문서번호의 앞부분. 「촉진 27-」 */
export const docPrefix = (year: number) => `촉진 ${String(year).slice(2)}-`;
export const docNo = (p: { doc_year: number | null; doc_no: number | null }) => (p.doc_no ? `${docPrefix(p.doc_year!)}${String(p.doc_no).padStart(4, "0")}` : "");
export const setName = (grp: PromoGroup) => (grp === "정기" ? "1월 1일 부여분" : `첫해 매월 1일분 (${grp === "첫해 9일" ? "먼저 생긴 9일" : "나중에 생긴 2일"})`);

/** 문서와 메일이 같이 쓰는 글. 첫해 매월분은 같은 조 제2항이다 */
export function paperText(p: { step: PromoStep; grp: PromoGroup; first_date: string | null }): { lead: string; law: string } {
  const at = `근로기준법 제61조 ${p.grp === "정기" ? "제1항" : "제2항"}`;
  if (p.step === 1) return {
    lead: "아래와 같이 사용하지 않은 연차가 있어 알려 드립니다. 이 문서를 받은 날부터 10일 이내에 사용할 날짜를 정하여 회사에 알려 주시기 바랍니다.",
    law: `${at} 제1호에 따른 촉구입니다. 기한까지 알려 주지 않으면 같은 항 제2호에 따라 회사가 사용할 날짜를 정하여 서면으로 통보합니다. 두 조치를 했는데도 사용하지 않아 사라진 연차에는 수당을 지급하지 않습니다.`,
  };
  const d = p.first_date?.split("-").map(Number);
  return {
    lead: `${d ? `${d[0]}년 ${d[1]}월 ${d[2]}일에 ` : ""}연차 사용을 촉구하였으나 받은 날부터 10일 이내에 사용할 날짜를 모두 알려 주지 않아, 회사가 아래와 같이 사용할 날짜를 정하여 통보합니다.`,
    law: `${at} 제2호에 따른 통보입니다. 정한 날에는 출근하지 않고 쉬시기 바랍니다. 이 날짜에 사용하지 않아 사라진 연차에는 수당을 지급하지 않습니다.`,
  };
}

/** 폼의 날짜 줄(from·to 한 쌍씩). 둘 다 빈 줄은 건너뛴다. 종료일만 비면 하루다 */
export function spansFrom(from: readonly string[], to: readonly string[]): Span[] {
  return from.flatMap((a, i) => {
    const b = to[i] ?? "";
    if (!a && !b) return [];
    if (!a) throw new FormError("시작일을 입력해 주세요.");
    return [{ from: a, to: b || a }];
  });
}
