/**
 * 근무 시간 배포 미루기 규칙 한 곳(2026-12-28 사용자 결정).
 * 새 버전이 뜨면 이미 열어 둔 화면의 저장 단추가 옛 버전을 찾다 실패한다. 그래서 평일 근무 시간(공휴일도 평일처럼)에 main 에 합친 것은
 * 근무가 끝난 뒤(WORK_TO 시) 자동 배포하고, 그 밖의 시간에 합친 것은 곧바로 배포한다. 급한 것은 PR 에 「급함」 표시(URGENT_LABEL)를 붙이거나
 * Actions 「Run workflow」 단추로 곧바로 배포한다.
 * 같은 값을 deploy/config.env(WORK_HOURS·URGENT_LABEL)가 셸(common.sh deploy_window)과 워크플로에 주고, 워크플로의 정해진 배포 시각(cron)도
 * WORK_TO 시(한국)에 맞춘다. 세 곳이 같은지는 tests/deploy-window.test.ts 가 본다.
 */
export const WORK_FROM = 9;
export const WORK_TO = 19;
export const URGENT_LABEL = "급함";
const KST = 9 * 3_600_000;

/** 한국 시간 평일 WORK_FROM 시 ~ WORK_TO 시 전인가 */
export function inWorkHours(t: Date): boolean {
  const k = new Date(t.getTime() + KST);
  const day = k.getUTCDay();
  const h = k.getUTCHours();
  return day >= 1 && day <= 5 && h >= WORK_FROM && h < WORK_TO;
}

/** 이때 main 에 들어온 것이 자동 배포되기로 한 때: 근무 시간이면 그날 WORK_TO 시(한국), 아니면 그때 바로 */
export function deployDueAt(t: Date): Date {
  if (!inWorkHours(t)) return t;
  const k = new Date(t.getTime() + KST);
  return new Date(Date.UTC(k.getUTCFullYear(), k.getUTCMonth(), k.getUTCDate(), WORK_TO) - KST);
}

export type MergedPull = { number: number; merge_commit_sha?: string | null; merged_at?: string | null; updated_at?: string; labels?: { name: string }[] };
export type LabelEvent = { event: string; created_at: string; label?: { name: string }; issue?: { number: number } | null };
/**
 * 합칠 때 「급함」 표시가 있던 PR(합친 커밋 → PR 번호). 배포 시각과 뒤처짐 경고를 둘 다 이것으로 정한다(워크플로는 deploy/common.sh urgent_label 이 이 파일을
 * Node 로 바로 읽어 부른다. 그래서 이 파일은 다른 파일을 불러오지 않는다). 지금 표시로 보지 않는다:
 * 합친 뒤 이 표시를 처음 건드린 일이 「뗌」이면 합칠 때 있었고, 「붙임」이면 없었다. 건드린 일이 없으면 지금 그대로다
 */
export function urgentAtMerge(pulls: MergedPull[], events: LabelEvent[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of pulls) {
    if (!p.merged_at || !p.merge_commit_sha) continue;
    const at = Date.parse(p.merged_at);
    const first = events
      .filter((e) => (e.event === "labeled" || e.event === "unlabeled") && e.label?.name === URGENT_LABEL && e.issue?.number === p.number && Date.parse(e.created_at) > at)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0];
    if (first ? first.event === "unlabeled" : p.labels?.some((l) => l.name === URGENT_LABEL)) out.set(p.merge_commit_sha, p.number);
  }
  return out;
}
