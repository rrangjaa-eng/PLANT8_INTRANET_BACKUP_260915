/**
 * 예전 인트라넷에서 고친 것을 가져오기가 버린 건을 그 건 화면 위 띠로 알린다 (결정 2026-12-28 동시-17).
 * 가져오기(scripts/syncMerge.ts)는 같은 칸을 양쪽에서 다르게 고치면 새 인트라넷 값을 두고 app_sync_log 에 「양쪽수정」을 적는다.
 * 예전엔 이 기록이 관리팀 설정 화면(가져오기 기록)에만 있어, 예전 인트라넷에서 고친 사람은 고친 것이 사라진 줄 몰랐다.
 * 이제 그 건을 여는 사람 모두에게 최근 SYNC_DROP_DAYS 일 것을 보인다. 메일은 보내지 않는다. 남기는 값 규칙(새 인트라넷 값)은 그대로.
 */
import { anyFieldLabel } from "./auditLabels";
import { showStamp } from "./dates";
import { josa } from "./josa";

export const SYNC_DROP_DAYS = 7;
export const SYNC_DROP_KIND = "양쪽수정";

/** 기록 한 줄의 앞머리(「칸: …」)에서 화면 칸 이름. 묶음 이름(「금액 칸」)은 그대로, DB 칸 이름은 화면 이름으로 */
export function dropField(detail: string): string {
  const head = detail.split(":")[0].trim();
  return anyFieldLabel(head) ?? (/^[\w]+$/.test(head) ? "한 칸" : head);
}

export type SyncDrop = { run_at: string; tbl: string; pk: string; detail: string };
export type DropRef = { tbl: string; pk: string | number; what: string };

/**
 * 띠에 보일 줄들. 글이 같은 기록이 여럿이면 하나로 줄이되 몇 건인지 적는다: 예전엔 이름이 같은 견적 항목 두 줄이 버려져도
 * 한 줄로만 보여, 하나를 다시 고치고 나면 다 고친 줄 알았다(2차 검토 17).
 */
export function dropLines(drops: readonly SyncDrop[], refs: readonly DropRef[]): string[] {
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
  return `${showStamp(runAt)} 예전 인트라넷에서 ${what}의 「${f}」${josa(f, "을를")} 고쳤지만, 새 인트라넷에서도 고친 칸이라 새 인트라넷 값을 두었습니다.`;
}
