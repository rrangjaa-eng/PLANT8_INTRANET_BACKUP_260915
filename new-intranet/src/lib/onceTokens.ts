import { exec, nowKst } from "./db";

/**
 * 두 번 눌림 방지 표(app_submit_token)의 지난 줄 정리. 한 번용 표는 화면을 연 뒤 저장할 때까지만 쓰이므로 이틀 지난 것은 지운다.
 * 저장 요청 도중에 확률로 지우지 않고(2026-12-17 G7-02), 15분마다 도는 자동 가져오기 작업(scripts/sync-job.ts main)이 부른다.
 */
export async function pruneOnceTokens(): Promise<number> {
  const r = await exec("DELETE FROM app_submit_token WHERE created_at < DATE_SUB(?, INTERVAL 2 DAY)", [nowKst()]);
  return r.affectedRows;
}
