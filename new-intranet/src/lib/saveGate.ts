/**
 * 저장 관문: 「저장을 막는 일」(전환 예약·시작, DB 되살리기)과 「이미 시작한 저장」이 서로를 놓치지 않게 하는 한 곳.
 * 예전엔 저장이 막혔는지 한 번 물어본 뒤 저장했다. 물어본 바로 뒤에 전환이 예약되면 그 저장은 막히지도, 예약하는 사람의 명단에도 나오지 않고 전환 때 사라졌다.
 *   - 저장은 시작할 때 전환 상태 줄을 함께 잠근 채(FOR SHARE) 읽고 진행 중 표(app_save_running)에 한 줄 적는다. 한 문장이라 둘 사이에 예약이 끼어들 수 없다.
 *   - 예약(cutover.requestCutover)은 상태 줄을 바꾼 채 확정하지 않고, 진행 중 표가 빌 때까지 기다려 명단을 다시 본 뒤 확정한다. 그동안 새 저장은 관문에서 기다린다.
 * 저장마다 연결을 하나 더 쥐고 있지 않는다(연결 묶음이 바닥나지 않게).
 */
import { randomUUID } from "node:crypto";
import { exec, one, nowKst, pool, type Db } from "./db";
import { logError } from "./log";
import { HOLD_EXISTS_SQL } from "./restoreHold";

/** 이보다 오래된 줄은 서버가 도중에 꺼져 남은 것으로 본다(분). Cloud Run 요청 한도(기본 5분)보다 길다 */
export const SAVE_MAX_MIN = 6;
/** 저장을 막는 전환 상태. 안내 글은 cutover.savesBlocked */
export const BLOCKING = ["requested", "running", "broken"] as const;

/** 저장을 시작해도 되면 끝날 때 부를 함수를, 막혀 있으면 null 을 돌려준다 */
export async function enterSave(): Promise<(() => Promise<void>) | null> {
  const id = randomUUID();
  const r = await exec(
    `INSERT INTO app_save_running (id, started_at)
     SELECT ?, ? FROM (SELECT 1 one) o LEFT JOIN app_cutover c ON c.id = 1
      WHERE COALESCE(c.status, '') NOT IN (${BLOCKING.map(() => "?").join(", ")}) AND NOT ${HOLD_EXISTS_SQL}
      FOR SHARE OF c`,
    [id, nowKst(), ...BLOCKING],
  );
  if (!r.affectedRows) return null;
  // 못 지워도 저장은 끝났다. 남은 줄은 SAVE_MAX_MIN 뒤 없는 것으로 본다
  return () => exec("DELETE FROM app_save_running WHERE id = ?", [id]).then(() => undefined, (e) => logError("save", "끝난 저장 표시를 지우지 못함", e));
}

/** 이미 시작한 저장이 모두 끝날 때까지 기다린다. limitMs 안에 끝나지 않으면 false */
export async function waitSavesDone(limitMs: number, db: Db = pool()): Promise<boolean> {
  await exec("DELETE FROM app_save_running WHERE started_at < DATE_SUB(?, INTERVAL ? MINUTE)", [nowKst(), SAVE_MAX_MIN]);
  const until = Date.now() + limitMs;
  for (;;) {
    const r = await one<{ n: number }>("SELECT COUNT(*) n FROM app_save_running WHERE started_at >= DATE_SUB(?, INTERVAL ? MINUTE)", [nowKst(), SAVE_MAX_MIN], db);
    if (!Number(r?.n)) return true;
    if (Date.now() >= until) return false;
    await new Promise((go) => setTimeout(go, 200));
  }
}
