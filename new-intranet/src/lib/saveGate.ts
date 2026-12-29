/**
 * 저장 관문: 「저장을 막는 일」(전환 예약·시작, DB 되살리기)과 「이미 시작한 저장」이 서로를 놓치지 않게 하는 한 곳.
 * 예전엔 저장이 막혔는지 한 번 물어본 뒤 저장했다. 물어본 바로 뒤에 전환이 예약되면 그 저장은 막히지도, 예약하는 사람의 명단에도 나오지 않고 전환 때 사라졌다.
 *   - 저장은 시작할 때 전환 상태 줄을 함께 잠근 채(FOR SHARE) 읽고 진행 중 표(app_save_running)에 한 줄 적는다. 한 문장이라 둘 사이에 예약이 끼어들 수 없다.
 *   - 예약(cutover.requestCutover)은 상태 줄을 바꾼 채 확정하지 않고, 진행 중 표가 빌 때까지 기다려 명단을 다시 본 뒤 확정한다. 그동안 새 저장은 관문에서 기다린다.
 *   - 오래 걸리는 저장은 DB 를 부를 때와 확정 직전에 표시를 새로 적는다(db.keepGate). 표시가 이미 치워졌으면 그 저장은 확정하지 않고 되돌린다:
 *     「서버가 꺼져 남은 표시」로 보고 전환이 시작된 뒤에 늦게 저장되어 사라지는 일이 없게.
 * 저장마다 연결을 하나 더 쥐고 있지 않는다(연결 묶음이 바닥나지 않게).
 */
import { exec, one, nowKst, pool, type Db } from "./db";
import { logError } from "./log";
import { gate, holdGate, inOnceSlot, OnceMisuse } from "./once";
import { newOnceToken } from "./onceToken";
import { HOLD_EXISTS_SQL } from "./restoreHold";

/** 이만큼 새로 적히지 않은 줄은 서버가 도중에 꺼져 남은 것으로 보고 치운다(분). 살아 있는 저장은 1분마다 새로 적는다(db.keepGate) */
export const SAVE_MAX_MIN = 6;
/** 저장을 막는 전환 상태. 안내 글은 cutover.savesBlocked */
export const BLOCKING = ["requested", "running", "broken"] as const;

/**
 * 저장을 시작해도 되면 끝날 때 부를 함수를, 막혀 있으면 null 을 돌려준다.
 * run·reply 나 withOnceSlot 안에서만 부른다. 밖에서 부르면 진행 중 표시를 기억할 자리가 없어 db.keepGate 가 만료를 보지 못하므로 아무것도 적지 않고 멈춘다.
 * who: 저장하는 직원. 저장을 시작하기 전에 적어 두어(app_saver) 변경 기록을 못 남겨도 「최근 저장한 사람」(audit.recentEditors)에 나온다
 */
export async function enterSave(who?: { neo_id: string; neo_name?: string | null } | null): Promise<(() => Promise<void>) | null> {
  if (!inOnceSlot()) throw new OnceMisuse("[save] enterSave 는 run·reply·withOnceSlot 안에서만 부른다");
  const id = newOnceToken();
  const r = await exec(
    `INSERT INTO app_save_running (id, started_at)
     SELECT ?, ? FROM (SELECT 1 one) o LEFT JOIN app_cutover c ON c.id = 1
      WHERE COALESCE(c.status, '') NOT IN (${BLOCKING.map(() => "?").join(", ")}) AND NOT ${HOLD_EXISTS_SQL}
      FOR SHARE OF c`,
    [id, nowKst(), ...BLOCKING],
  );
  if (!r.affectedRows) return null;
  holdGate(id);
  // 못 지워도 저장은 끝났다. 남은 줄은 SAVE_MAX_MIN 뒤 없는 것으로 본다
  const leave = () => exec("DELETE FROM app_save_running WHERE id = ?", [id]).then(() => undefined, (e) => logError("save", "끝난 저장 표시를 삭제하지 못함", e));
  if (who)
    try {
      await exec("INSERT INTO app_saver (actor_id, actor_name, at) VALUES (?, ?, ?) AS n ON DUPLICATE KEY UPDATE actor_name = n.actor_name, at = n.at", [
        who.neo_id.slice(0, 45), who.neo_name?.slice(0, 45) ?? null, nowKst(),
      ]);
    } catch (e) {
      await leave();
      throw e;
    }
  return leave;
}

/** 이 저장 말고 진행 중인 저장이 있는가. 오래 새로 적히지 않은 표시(SAVE_MAX_MIN)는 서버가 꺼져 남은 것이라 세지 않는다 */
export const othersSaving = async (): Promise<boolean> =>
  !!(await one("SELECT 1 FROM app_save_running WHERE id <> ? AND started_at >= DATE_SUB(?, INTERVAL ? MINUTE) LIMIT 1", [gate()?.id ?? "", nowKst(), SAVE_MAX_MIN]));

/**
 * 이미 시작한 저장이 모두 끝날 때까지 기다린다. limitMs 안에 끝나지 않으면 false.
 * db: 트랜잭션 연결을 주면 그 연결만 쓴다(관문에서 기다리는 저장들이 연결 묶음을 다 쥐고 있어도 막히지 않게).
 * 오래된 표시는 세지 않는 데 그치지 않고 지운다: 그래야 그 저장이 아직 살아 있어도 확정하지 못한다(db.keepGate)
 */
export async function waitSavesDone(limitMs: number, db: Db = pool()): Promise<boolean> {
  const until = Date.now() + limitMs;
  for (;;) {
    await exec("DELETE FROM app_save_running WHERE started_at < DATE_SUB(?, INTERVAL ? MINUTE)", [nowKst(), SAVE_MAX_MIN], db);
    const r = await one<{ n: number }>("SELECT COUNT(*) n FROM app_save_running", [], db);
    if (!Number(r?.n)) return true;
    if (Date.now() >= until) return false;
    await new Promise((go) => setTimeout(go, 200));
  }
}
