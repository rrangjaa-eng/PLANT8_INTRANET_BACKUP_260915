/**
 * 전환 때 프로젝트 번호를 다시 매긴 기록(app_sync_log 의 「번호부여」) 한 줄의 글과, 그 글에서 예전·새 번호를 읽는 법.
 * 쓰는 곳(scripts/syncMerge.settleImportedProjects)과 읽는 곳(repo/renumber)이 이 파일 하나를 쓴다: 글만 바뀌면 알림이 조용히 비지 않게.
 */
export const RENUMBER_KIND = "번호부여";
/** 바뀐 번호를 프로젝트 목록 위에 알리는 날수 (사용자 결정 2026-12-28) */
export const RENUMBER_DAYS = 30;

/** 예전 번호가 있었는지는 oldCode 로만 본다(없으면 비운다). holder 는 그 번호를 그대로 쓰는 다른 프로젝트: 번호는 있었지만 다섯 자리가 아니라서 새로 받은 프로젝트는 null */
export function renumberDetail(x: { oldCode: string; newCode: string; holder: number | null; name: string }): string {
  const why = x.oldCode && x.holder !== null ? ` (${x.oldCode}번은 다른 프로젝트가 그대로 씀, 안에서 쓰는 번호 ${x.holder})` : "";
  return `${x.oldCode ? `예전 번호 ${x.oldCode}` : "번호 없음"} → 새 번호 ${x.newCode}${why}: ${x.name}`;
}

export function readRenumber(detail: string): { oldCode: string; newCode: string } | null {
  const m = /^(?:번호 없음|예전 번호 (\d+)) → 새 번호 (\d+)/.exec(detail);
  return m ? { oldCode: m[1] ?? "", newCode: m[2] } : null;
}
