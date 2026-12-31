/**
 * 그 건을 마지막으로 저장한 사람과 시각(불편-37). 변경 기록(app_audit_log)에서 읽는다.
 * 그 건을 저장한 기록만 본다: 업체명·분류·팀 이름을 원본에서 바꿔 이 화면의 글자가 함께 바뀐 것은 원본의 기록에만 남는다(그래서 글도 「마지막 저장」이다).
 * 부르는 화면이 그 건을 볼 수 있는지 먼저 확인한 뒤에 부른다. 바뀐 값은 읽지 않는다.
 */
import { FILE_SWEEP_ACTION, LIVE_SAVES, LOST_ACTION, ledgerNote, movedOut, SYSTEM_ACTOR, type AuditKind } from "../audit";
import { KIND_LABEL } from "../auditLabels";
import { rows, pool, type Db } from "../db";
import { APPROVAL_ACTIONS } from "./projects";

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
/** 저장이 아닌 작업. 앱이 스스로 치운 증빙도 뺀다. 결재와 자동 승인 풀림은 내용을 저장한 것이 아니다(불편-37: 내용을 마지막으로 저장한 사람). 누가 결재했는지는 화면의 승인 기록에 있다 */
const NOT_SAVE = [...APPROVAL_ACTIONS, FILE_SWEEP_ACTION];
const NOT_APPROVAL = `action NOT IN (${NOT_SAVE.map(() => "?").join(", ")})`;

/**
 * 페이먼트의 바뀐 칸에 메모가 붙은 기록은 저장이 아니라 결재(반려·요청 취소로 지급예정일이 지워짐, 관리팀 승인과 함께 적음)나 가져오기에 딸려 바뀐 것이다(paymentAudit.auditDue, scripts/syncMerge noteCleared).
 * 이것을 세면 반려만 한 사람이 「마지막 저장」으로 나왔다. 날짜만 따로 저장한 기록에는 메모가 없어 그대로 센다
 */
const NOT_SIDE = `NOT (kind = 'payment' AND action = '수정' AND COALESCE(detail, '') LIKE '{"changes":{%},"note":"%')`;

/** 참여 직원은 캘린더의 행사 창에서만 넣고 뺀다. 프로젝트 화면의 내용이 아니므로, 바뀐 칸이 그것 하나뿐인 기록은 뺀다(「],"」이 있으면 다른 칸도 함께 바뀐 것) */
const NOT_MEMBERS = `NOT (kind = 'project' AND action = '수정' AND COALESCE(detail, '') LIKE '{"changes":{"members":[%' AND COALESCE(detail, '') NOT LIKE '%],"%')`;

export type LastEdit = { who: string; at: string; what: string };

/** 기록이 없으면(예전 인트라넷에서만 고친 건 등) null */
export async function lastEdit(of: LastEditOf, num: number, db: Db = pool()): Promise<LastEdit | null> {
  const { kinds, col } = OF[of];
  const last = (where: string, params: unknown[]) => rows<{ id: number; created_at: string; actor_id: string; actor_name: string | null; kind: AuditKind; action: string }>(
    `SELECT id, created_at, actor_id, actor_name, kind, action FROM app_audit_log
      WHERE ${where} AND ${LIVE_SAVES.sql} AND ${NOT_LEDGER} AND ${NOT_APPROVAL} AND ${NOT_SIDE} AND ${NOT_MEMBERS} AND ${AFTER_CUTOVER}
      ORDER BY id DESC LIMIT 1`,
    [...params, ...LIVE_SAVES.params, LEDGER_LIKE, ...NOT_SAVE],
    db,
  );
  const found = await last(`${col} = ? AND kind IN (${kinds.map(() => "?").join(", ")})`, [num, ...kinds]);
  // 한 질의에 「또는」으로 묶으면 프로젝트 번호 색인을 쓰지 못한다
  if (of === "lines") {
    const left = movedOut(num, ["card"]);
    found.push(...(await last(left.sql, left.params)));
    // 프로젝트를 복사하면 견적 항목이 함께 생기지만 기록은 프로젝트 「복사」 한 건이다
    found.push(...(await last("kind = 'project' AND action = '복사' AND target_num = ?", [num])));
  }
  const r = found.sort((a, b) => Number(b.id) - Number(a.id))[0];
  if (!r) return null;
  return {
    who: r.actor_id === SYSTEM_ACTOR ? "예전 인트라넷 자료 가져오기" : r.actor_name || r.actor_id,
    at: r.created_at,
    what: r.action === LOST_ACTION ? KIND_LABEL[r.kind] : `${KIND_LABEL[r.kind]} ${r.action}`,
  };
}
