/**
 * DB 를 되살린 뒤 저장 막기를 풀기 전에 하는 일(deploy/restore-db.sh 가 scripts/migrate.ts --after-restore 로 부른다).
 * 되살리면 그 시각의 「하던 일」도 함께 돌아온다. 그대로 이어지면 안 되는 것 네 가지를 여기 한 곳에서 끊는다.
 *   1. 로그인: 그 뒤 비밀번호를 바꾸거나 막아 끊었던 로그인이 다시 통하지 않게, 지금까지 받은 로그인을 모두 끊는다(다시 로그인).
 *      되살릴 자료에 이미 적혀 있다(common.sh cut_all_sql). 여기서 한 번 더 하는 것은 자료가 들어온 뒤 여기까지 오는 동안 예전 비밀번호로 새로 받은 로그인까지 끊기 위해서다.
 *   2. 전환 예약: 예약했다가 취소한 때로 돌아가면 예약도 돌아온다. 저절로 실행되지 않게 취소로 바꾼다.
 *      자료를 바꾸던 도중(또는 멈춘 것을 다시 예약한 때)이면 자료가 일부만 바뀐 것이라 「멈춤」으로 두어 저장을 계속 막는다.
 *   3. 가져오기의 견줄 기준 DB: 운영 DB 만 돌아가고 기준은 최신이라, 그 사이 예전 인트라넷에서 바뀐 것을 이미 반영한 것으로 본다.
 *      지워 두면 다음 회차가 그때 반영한 덤프로 다시 만든다(sync-job.ts work, 전환을 이어서 할 때는 cutoverSources). 전환 뒤 감시가 견주는 자료도 같은 까닭으로 지운다.
 *   4. 떨어진 증빙을 지울 날: 되살린 시각의 「떨어진 때」로 세면, 그때 이미 며칠 지난 파일은 되살리자마자(또는 며칠 안에) 지워져 다시 붙일 틈이 없다.
 *      되살린 지금부터 다시 센다(35일, fileKinds.UNLINKED_KEEP_DAYS).
 * 한 달 뒤 정리를 마친 뒤였으면 그 사실은 되살린 자료에 없으므로 restore-db.sh 가 비우기 전에 받아 두었다가 다시 적는다(common.sh closed_query·closed_sql).
 * 여러 번 돌려도 된다(도중에 멈춰 다시 돌림).
 */
import { exec, nowKst, pool } from "../src/lib/db";
import { getCutover, moveCutover } from "../src/lib/cutover";
import { copyDbs, liveDb, syncDbs } from "../src/lib/afterCutover";
import { cutAllSessions } from "../src/lib/repo/members";

export const RESTORED_CANCEL = "DB를 되살려 그때의 전환 예약이 돌아왔기에 취소했습니다. 전환하려면 다시 예약하세요.";
export const RESTORED_BROKEN = "전환이 자료를 바꾸던 도중의 시각으로 DB를 되살려 자료가 일부만 바뀌었을 수 있습니다. 전환을 시작하기 전이나 끝난 뒤 시각으로 다시 되살리거나, 「자료 가져오기·전환」 화면의 전환 상태에 적힌 대로 끝내야 합니다.";

export async function afterRestore(log: (m: string) => void = console.log) {
  await cutAllSessions();
  log("되살린 뒤: 지금까지의 로그인을 모두 끊음");
  const cut = await getCutover();
  if (cut?.status === "requested" || cut?.status === "running") {
    const half = cut.status === "running" || cut.from_broken === 1;
    if (!(await moveCutover(cut, { status: half ? "broken" : "canceled", finished_at: nowKst(), message: half ? RESTORED_BROKEN : RESTORED_CANCEL })))
      throw new Error("되살린 전환 상태가 그사이 바뀌어 고치지 못했습니다. 다시 돌려 주세요");
    log(`되살린 뒤: ${half ? RESTORED_BROKEN : RESTORED_CANCEL}`);
  }
  // 전환 직후 사진과 비교를 마친 예전 쪽 자료는 남긴다: 되살린 뒤에도 화면이 보고, 감시가 다시 견줄 때 쓴다(sync-job.ts seeOldDumps)
  const live = await liveDb(), { snapshot, oldInput } = syncDbs(live);
  for (const n of copyDbs(live, [snapshot, oldInput])) await pool().query(`DROP DATABASE IF EXISTS \`${n}\``);
  log("되살린 뒤: 가져오기의 견줄 기준을 비움(다음 회차가 그때 반영한 자료로 다시 만듦)");
  const n = (await exec("UPDATE app_file SET unlinked_at = ? WHERE unlinked_at IS NOT NULL AND purged_at IS NULL", [nowKst()])).affectedRows;
  log(`되살린 뒤: 떨어진 증빙 ${n}개를 지울 날을 지금부터 다시 셈`);
}
