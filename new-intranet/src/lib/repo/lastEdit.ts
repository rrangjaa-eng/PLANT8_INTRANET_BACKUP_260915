/**
 * 그 건을 마지막으로 고친 사람과 시각(불편-37). 변경 기록(app_audit_log)에서 읽는다.
 * 부르는 화면이 그 건을 볼 수 있는지 먼저 확인한 뒤에 부른다. 바뀐 값은 읽지 않는다.
 */
import { LOST_ACTION, ledgerNote, SAVES_ONLY, SYSTEM_ACTOR, type AuditKind } from "../audit";
import { KIND_LABEL } from "../auditLabels";
import { one, pool, type Db } from "../db";

/**
 * 화면마다 보는 기록. lines(실행가 화면)는 프로젝트에 딸린 견적 항목 기록이라 지운 항목도 나온다.
 * 법인카드 사용을 등록·삭제하면 이 화면의 항목이 함께 생기고 지워지므로 그 기록도 본다.
 */
const OF = {
  project: { kinds: ["project"], col: "target_num" },
  lines: { kinds: ["line", "card"], col: "pro_num" },
  payment: { kinds: ["payment"], col: "target_num" },
} as const satisfies Record<string, { kinds: readonly AuditKind[]; col: "target_num" | "pro_num" }>;
export type LastEditOf = keyof typeof OF;

/** 회계 원장 대조표 저장은 프로젝트 내용을 고친 것이 아니다(관리팀·대표만 보는 화면) */
const NOT_LEDGER = "COALESCE(detail, '') NOT LIKE ?";
/** 메모가 이 글로 시작하는 기록 (「_」는 해의 아무 숫자 한 글자) */
const LEDGER_LIKE = `%"note":"${ledgerNote("____")}%`;
/** 전환하면 업무 자료를 예전 인트라넷 것으로 바꾸고 변경 기록만 남긴다. 그 앞 기록은 시험 기간의 것이라 같은 번호의 다른 자료에 붙을 수 있다 */
const AFTER_CUTOVER = "created_at >= COALESCE((SELECT finished_at FROM app_cutover WHERE id = 1 AND status = 'done'), '1000-01-01')";

export type LastEdit = { who: string; at: string; what: string };

/** 기록이 없으면(예전 인트라넷에서만 고친 건 등) null */
export async function lastEdit(of: LastEditOf, num: number, db: Db = pool()): Promise<LastEdit | null> {
  const { kinds, col } = OF[of];
  const r = await one<{ created_at: string; actor_id: string; actor_name: string | null; kind: AuditKind; action: string }>(
    `SELECT created_at, actor_id, actor_name, kind, action FROM app_audit_log
      WHERE ${col} = ? AND kind IN (${kinds.map(() => "?").join(", ")}) AND ${SAVES_ONLY.sql} AND ${NOT_LEDGER} AND ${AFTER_CUTOVER}
      ORDER BY id DESC LIMIT 1`,
    [num, ...kinds, ...SAVES_ONLY.params, LEDGER_LIKE],
    db,
  );
  if (!r) return null;
  return {
    who: r.actor_id === SYSTEM_ACTOR ? "예전 인트라넷 자료 가져오기" : r.actor_name || r.actor_id,
    at: r.created_at,
    what: r.action === LOST_ACTION ? KIND_LABEL[r.kind] : `${KIND_LABEL[r.kind]} ${r.action}`,
  };
}
