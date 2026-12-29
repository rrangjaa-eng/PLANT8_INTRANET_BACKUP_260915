/**
 * 예전 인트라넷에서 고친 것을 가져오기가 버린 건을 그 건 화면 위 띠로 알린다 (결정 2026-12-28 동시-17).
 * 가져오기(scripts/syncMerge.ts)는 같은 칸을 양쪽에서 다르게 고치면 새 인트라넷 값을 두고 app_sync_log 에 「양쪽수정」을 적는다.
 * 예전엔 이 기록이 관리팀 설정 화면(가져오기 기록)에만 있어, 예전 인트라넷에서 고친 사람은 고친 것이 사라진 줄 몰랐다.
 * 이제 그 건을 여는 사람 모두에게 최근 SYNC_DROP_DAYS 일 것을 보인다. 메일은 보내지 않는다. 남기는 값 규칙(새 인트라넷 값)은 그대로.
 */
import { anyFieldLabel } from "./auditLabels";
import { showStamp } from "./dates";
import { josa } from "./josa";
import { lockedProject } from "./rules";

export const SYNC_DROP_DAYS = 7;
export const SYNC_DROP_KIND = "양쪽수정";

/**
 * 그 칸을 새 인트라넷에서 고친 것이 아니라, 짝인 자료(페이먼트 결재 ↔ 견적 항목 상태, 법인카드 사용 ↔ 그 견적 항목, 실행가 ↔ 조정 여부)를 새 인트라넷 값으로 두어 함께 받지 않은 까닭.
 * 가져오기가 기록에 이 글을 적고 띠가 이 글로 까닭을 가른다. 예전엔 띠가 모두 「새 인트라넷에서도 고친 칸」이라고 알렸다(5차 검토 83).
 * 이미 쌓인 기록도 같은 글이라, 바꾸면 지난 기록의 까닭을 못 가른다.
 */
export const HELD_BY_PAY = "이 항목의 페이먼트 결재를 새 인트라넷 값으로 두어";
export const HELD_BY_LINE = "이 페이먼트의 견적 항목 상태를 새 인트라넷 값으로 두어";
export const HELD_BY_CARD = "이 항목의 법인카드 사용을 새 인트라넷 값으로 두어";
export const HELD_BY_EVENT = "이 카드 사용의 프로젝트를 새 인트라넷 값으로 두어";
export const HELD_BY_ADJUST = "이 항목의 조정 여부를 새 인트라넷 값으로 두어";
export const HELD_BY_EXECUTE = "이 항목의 실행가를 새 인트라넷 값으로 두어";
const HELD = [HELD_BY_PAY, HELD_BY_LINE, HELD_BY_CARD, HELD_BY_EVENT, HELD_BY_ADJUST, HELD_BY_EXECUTE];
/** 실행가를 새 인트라넷 값으로 두어 받지 않은 조정 여부·항목 상태의 묶음 이름 */
export const ADJUST_UNIT = "조정·항목 상태";

/** 기록 한 줄의 앞머리(「칸: …」)에서 화면 칸 이름. 묶음 이름(「금액 칸」)은 그대로, DB 칸 이름은 화면 이름으로 */
export function dropField(detail: string): string {
  const head = headOf(detail);
  return anyFieldLabel(head) ?? (/^[\w]+$/.test(head) ? "한 칸" : head);
}

export type SyncDrop = { run_at: string; tbl: string; pk: string; detail: string };
/** fix: 이 건을 지금 이 사람이 어디서 어떻게 고치는지(projectDropFix·lineDropFix·payDropFix). fixInvoice: 계산서 칸은 다를 때 */
export type DropRef = { tbl: string; pk: string | number; what: string; fix: string; fixInvoice?: string };

/* ── 띠 끝의 「어떻게 고치나」 (5차 검토 83). 예전엔 고칠 수 없는 화면·건에서도 「이 화면에서 다시 고쳐 저장」이라고 했다 ── */
const IF_OLD = "예전 인트라넷 값이 맞으면";
export const FIX_HERE = `${IF_OLD} 이 화면에서 다시 수정해 주세요.`;
/** 화면에 적는 칸이 아닌 것(승인·지급 상태, 등록자 등) */
export const FIX_ASK = "승인·지급 상태처럼 직접 입력하지 않는 칸은 예전 인트라넷과 비교해 보고, 맞지 않으면 관리팀에 수정을 요청해 주세요.";
/** 프로젝트. can: 이 사람이 고칠 수 있는가(canEditProject), here: 지금 프로젝트 수정 화면인가, invoice: 계산서 칸이 보이는 사람인가(isMgmt) */
export function projectDropFix(o: { can: boolean; here: boolean; invoice: boolean }): Pick<DropRef, "fix" | "fixInvoice"> {
  const edit = o.here ? FIX_HERE : `프로젝트 내용은 ${IF_OLD} 프로젝트 수정 화면에서 다시 수정해 주세요.`;
  return {
    fix: o.can ? edit : `${lockedProject()}의 내용은 관리팀·대표가 수정합니다. ${IF_OLD} 관리팀에 수정을 요청해 주세요.`,
    fixInvoice: o.invoice ? edit : `계산서는 관리팀이 수정합니다. ${IF_OLD} 관리팀에 수정을 요청해 주세요.`,
  };
}
/** 견적 항목. why: 고칠 수 없는 까닭(lineLock.offWhy), 고칠 수 있으면 null */
export const lineDropFix = (why: "locked" | "card" | "stuck" | null): string =>
  why === null ? FIX_HERE
  : why === "locked" ? `${lockedProject()}의 항목은 수정할 수 없습니다. ${IF_OLD} 관리팀이 「조정 항목 추가」로 조정합니다.`
  : why === "card" ? `법인카드 사용 항목은 ${IF_OLD} 법인카드 화면에서 그 사용 내역을 수정해 주세요.`
  : `페이먼트 결재 중인 항목은 ${IF_OLD} 그 페이먼트가 반려된 뒤 수정할 수 있습니다.`;
/** 페이먼트. open: 아직 고칠 수 있는 단계인가(paymentEditable), mine: 이 사람이 고칠 수 있는 건인가 */
export const payDropFix = (o: { open: boolean; mine: boolean }): string =>
  !o.open ? `승인이 난 페이먼트는 ${IF_OLD} 반려된 뒤 수정할 수 있습니다.` : o.mine ? FIX_HERE : `${IF_OLD} 등록자에게 알려 다시 수정하게 해 주세요.`;

/** 화면에 적는 칸(가져오기 기록의 앞머리: DB 칸 이름이나 묶음 이름). 여기 없는 칸은 화면에서 고칠 수 없다 */
const TYPED: Record<string, readonly string[]> = {
  fone_project: ["행사일 칸", "계산서 칸", "project_name", "client", "client_kor", "client_name", "team", "subteam", "common_project", "project_place", "project_target", "project_quotation", "description"],
  QUOTATION_LINE: ["금액 칸", ADJUST_UNIT, "cate1_num", "cate1_name", "cate2_num", "cate2_name", "quo_company", "quo_remark"],
  QUOTATION_PAYMENT: ["금액·계좌·결재 칸", "pay_name", "pay_phone", "pay_date", "remark"],
};
const headOf = (detail: string) => detail.split(":")[0].trim();

/** 띠에 보인 기록들을 어떻게 고치는지. 같은 글은 한 번만 */
export function dropFixes(drops: readonly SyncDrop[], refs: readonly DropRef[]): string[] {
  const refOf = new Map(refs.map((r) => [`${r.tbl}:${r.pk}`, r]));
  const out = new Set<string>();
  for (const d of drops) {
    const r = refOf.get(`${d.tbl}:${d.pk}`), h = headOf(d.detail);
    if (r) out.add(TYPED[d.tbl] && !TYPED[d.tbl].includes(h) ? FIX_ASK : h === "계산서 칸" ? r.fixInvoice ?? r.fix : r.fix);
  }
  return [...out];
}

/**
 * 띠에 보일 줄들. 글이 같은 기록이 여럿이면 하나로 줄이되 몇 건인지 적는다: 예전엔 이름이 같은 견적 항목 두 줄이 버려져도
 * 한 줄로만 보여, 하나를 다시 고치고 나면 다 고친 줄 알았다(2차 검토 17).
 */
export function dropLines(drops: readonly SyncDrop[], refs: readonly Pick<DropRef, "tbl" | "pk" | "what">[]): string[] {
  const whatOf = new Map(refs.map((r) => [`${r.tbl}:${r.pk}`, r.what]));
  const n = new Map<string, number>();
  for (const d of drops) {
    const l = dropLine(d.run_at, whatOf.get(`${d.tbl}:${d.pk}`) ?? "이 건", d.detail);
    n.set(l, (n.get(l) ?? 0) + 1);
  }
  return [...n].map(([l, k]) => (k > 1 ? `${l} (${k}건)` : l));
}

/** 띠에 쓰는 한 줄: 「2026.12.28 14:15 예전 인트라넷에서 이 프로젝트의 「장소」를 고쳤지만 새 인트라넷 값을 두었습니다」 */
export function dropLine(runAt: string, what: string, detail: string): string {
  const f = dropField(detail);
  const held = HELD.find((x) => detail.includes(x));
  const why = held ? `${held} 함께 받지 않았습니다.` : "새 인트라넷에서도 수정한 칸이라 새 인트라넷 값을 두었습니다.";
  return `${showStamp(runAt)} 예전 인트라넷에서 ${what}의 「${f}」${josa(f, "을를")} 수정했지만, ${why}`;
}
