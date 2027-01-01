/**
 * 결재·일정 맨 위 「메인」 카드에 무엇을 보일지. 화면이 이미 센 건수와 합계(load.ts)로만 정한다(여기서 새로 셈하지 않는다).
 * 차례: 내가 결재할 페이먼트 → 반려된 내 페이먼트 → 승인요청 전 내 페이먼트 → 결재 중인 내 페이먼트. 모두 없으면 0건.
 */
import { weekday } from "./holidays";
import { eventDateOf } from "./dates";
import type { CalItem } from "./repo/calendar";

export type Pile = { total: number; sum: number; list: readonly { com_name: string | null; due_date: string | null }[] };
export type Main = { label: string; n: number; sum: number; sub: string; go: { to: string; text: string } | null };

const md = (iso: string) => `${Number(iso.slice(5, 7))}.${Number(iso.slice(8, 10))}`;
/** 「업체」 또는 「업체 외 2건」 */
export const nameAnd = (name: string | null | undefined, n: number) => `${name?.trim() || "업체명 없음"}${n > 1 ? ` 외 ${n - 1}건` : ""}`;

/** 결재할 페이먼트의 지급예정일 범위. 화면에 다 보이지 않거나(100건 초과) 날짜를 아직 정하지 않은 건이 섞이면 적지 않는다: 모두 그날인 것처럼 읽힌다 */
function dueSpan(p: Pile): string {
  const d = p.list.flatMap((x) => x.due_date ?? []).sort();
  if (!d.length || d.length < p.total) return "";
  return `지급예정일 ${md(d[0])}${d.at(-1) === d[0] ? "" : ` – ${md(d.at(-1)!)}`}`;
}

export function mainOf(x: { pays: Pile; returned: Pile; drafts: Pile; inFlight: Pile }): Main {
  const own = (p: Pile) => nameAnd(p.list[0]?.com_name, p.total);
  const make = (label: string, p: Pile, sub: string, to: string, text: string): Main => ({ label, n: p.total, sum: p.sum, sub, go: { to, text } });
  if (x.pays.total) return make("결재 대기 페이먼트", x.pays, dueSpan(x.pays), "inbox-pay", "결재 목록");
  if (x.returned.total) return make("반려된 내 페이먼트", x.returned, own(x.returned), "inbox-back", "수정하러 가기");
  if (x.drafts.total) return make("승인요청 전 내 페이먼트", x.drafts, own(x.drafts), "inbox-draft", "목록 보기");
  if (x.inFlight.total) return make("결재 중인 내 페이먼트", x.inFlight, own(x.inFlight), "inbox-mine", "목록 보기");
  return { label: "결재 대기 페이먼트", n: 0, sum: 0, sub: "", go: null };
}

export type Due = { due_date: string; n: number; s: number; name: string | null };
export type Plan = { key: string; day: string; wd: string; kind: "지급" | "행사" | "일정"; text: string; at: string };
/** 카드에 보일 일정 수 */
export const PLAN_MAX = 4;
/** 며칠 앞까지 보는가 */
export const PLAN_DAYS = 30;

/** 다가오는 일정: 날짜마다 묶은 지급과, 또렷하게 볼 수 있는 행사·일정(다른 팀 것과 연차·공지·휴일은 뺀다). 이미 시작한 것은 오늘로 */
export function plansOf(today: string, dues: readonly Due[], cal: readonly CalItem[], money: (v: number) => string): Plan[] {
  const wd = (d: string) => "일월화수목금토"[weekday(d)];
  const pay = dues.map((x) => ({ key: `due-${x.due_date}`, iso: x.due_date, kind: "지급" as const, text: nameAnd(x.name, x.n), at: `${money(x.s)}원` }));
  const ev = cal.flatMap((i) => (i.dim || i.paper || (i.kind !== "행사" && i.kind !== "일정") || i.end < today ? [] : [{
    key: i.key, iso: i.start < today ? today : i.start, kind: i.kind, at: i.start < today ? "" : i.time.split(/[~–-]/)[0].trim(),
    text: `${i.title}${i.end > i.start && i.end > today ? ` (${md(i.end)}까지)` : ""}`,
  }]));
  const early = <T extends { iso: string }>(l: readonly T[]) => [...l].sort((a, b) => (a.iso < b.iso ? -1 : a.iso > b.iso ? 1 : 0));
  // 행사가 몰린 때에도 지급이, 지급이 몰린 때에도 행사가 밀려나지 않게 절반씩 먼저 고르고 남는 자리를 이른 것으로 채운다
  const half = PLAN_MAX / 2, a = early(pay), b = early(ev);
  return early([...a.slice(0, half), ...b.slice(0, half), ...early([...a.slice(half), ...b.slice(half)]).slice(0, PLAN_MAX - Math.min(half, a.length) - Math.min(half, b.length))])
    .map(({ iso, ...x }) => ({ ...x, day: eventDateOf(iso).slice(5), wd: wd(iso) }));
}
