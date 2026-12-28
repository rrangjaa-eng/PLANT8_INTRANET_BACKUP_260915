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
