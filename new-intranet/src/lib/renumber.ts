/**
 * 전환 때 프로젝트 번호를 다시 매긴 기록(app_sync_log 의 「번호부여」) 한 줄의 글과, 그 글에서 예전·새 번호를 읽는 법.
 * 쓰는 곳(scripts/syncMerge.settleImportedProjects)과 읽는 곳(repo/renumber)이 이 파일 하나를 쓴다: 글만 바뀌면 알림이 조용히 비지 않게.
 */
export const RENUMBER_KIND = "번호부여";
/** 바뀐 번호를 프로젝트 목록 위에 알리는 날수 (사용자 결정 2026-12-28) */
export const RENUMBER_DAYS = 30;

/** 번호가 없던 프로젝트. 전에는 「번호 없음」으로 적었는데 여섯 자리 번호처럼 있던 번호도 그렇게 적었으므로, 읽을 때 갈라 보게 다른 말을 쓴다 */
const NONE = "번호가 없던 프로젝트";

/** 예전 번호가 있었는지는 oldCode 로만 본다(없으면 비운다). holder 는 그 번호를 그대로 쓰는 다른 프로젝트: 번호는 있었지만 다섯 자리가 아니라서 새로 받은 프로젝트는 null */
export function renumberDetail(x: { oldCode: string; newCode: string; holder: number | null; name: string; /** 새 번호를 붙이니 칸 폭을 넘어 뺀 행사명 끝 글자 */ cut?: string }): string {
  const why = x.oldCode && x.holder !== null ? ` (${x.oldCode}번은 다른 프로젝트가 그대로 씀, 안에서 쓰는 번호 ${x.holder})` : "";
  return `${x.oldCode ? `예전 번호 ${x.oldCode}` : NONE} → 새 번호 ${x.newCode}${why}${x.cut ? ` (행사명이 길어 끝의 「${x.cut}」 글자를 뺌)` : ""}: ${x.name}`;
}

/** oldKnown: 예전 번호(또는 번호가 없었음)를 아는가. 전에 적은 「번호 없음」 기록은 정말 없었는지 알 수 없어 false */
export function readRenumber(detail: string): { oldCode: string; oldKnown: boolean; newCode: string } | null {
  const m = new RegExp(`^(번호 없음|${NONE}|예전 번호 (\\d+)) → 새 번호 (\\d+)`).exec(detail);
  return m ? { oldCode: m[2] ?? "", oldKnown: m[1] !== "번호 없음", newCode: m[3] } : null;
}

/** 목록 위 띠에 적는 예전 번호 */
export const oldCodeText = (r: { oldCode: string; oldKnown: boolean }) => (r.oldCode ? `[${r.oldCode}]` : r.oldKnown ? "번호 없음" : "예전 번호 기록 없음");
