/**
 * DB 되살리기 동안 저장 막기(12-24 사용자 결정 「되살리는 동안 보기만」).
 * deploy/restore-db.sh 가 되살리는 동안 같은 Cloud SQL 에 빈 DB `<운영 DB 이름>_restoring` 을 만들어 두고, 끝나면 지운다.
 * 이 표시가 있으면 웹은 모든 저장을 막고(savesBlocked), 가져오기 작업은 아무것도 하지 않는다(scripts/sync-job.ts work).
 * 표시를 운영 DB 안의 표에 두지 않는 까닭: 되살리기는 운영 DB 를 통째로 지우고 그 시각 자료로 다시 들여오므로 표에 적은 표시도 함께 사라진다.
 * 되살리기가 어디까지 됐는지는 버킷 state/restore.txt 에 있다(deploy/restore-db.sh 머리말). 이 표시는 「막혀 있다」만 뜻한다.
 * 이름 규칙은 여기와 deploy/common.sh HOLD_DB 두 곳이고, tests/restore-hold.test.ts 가 둘이 같은지 본다.
 */
import mysql from "mysql2/promise";
import { connectionOptions, one, pool, type Db } from "./db";

export const HOLD_SUFFIX = "_restoring";
/**
 * 되살리기로 사라진 입력의 변경 기록 제목 앞 표시. restore-db.sh 가 비우기 전에 그 시각 뒤 변경 기록을 받아 두었다가,
 * 되살린 DB 의 변경 기록에 이 표시를 붙여 다시 넣는다(관리팀이 변경 기록 화면에서 누가 무엇을 다시 넣어야 하는지 본다).
 * deploy/common.sh LOST_MARK 와 같아야 한다(tests/restore-hold.test.ts)
 */
export const RESTORE_LOST_MARK = "[되살리기로 사라짐] ";
/** 직원 화면에 보이는 안내 */
export const RESTORE_HOLD_MSG = "자료를 예전 시각으로 되살리는 중이라 현재 조회만 가능하고 저장할 수 없습니다. 끝나면 자동으로 정상화됩니다. 잠시 뒤 다시 저장해 주세요.";
/** 지금 접속한 DB(DATABASE())의 되살리기 표시가 있는지 묻는 식. savesBlocked 가 전환 상태와 한 번에 묻는다 */
export const HOLD_EXISTS_SQL = `EXISTS(SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = CONCAT(DATABASE(), '${HOLD_SUFFIX}'))`;

/**
 * 되살리는 중인가(서버가 켜질 때). 되살리는 동안에는 운영 DB 가 잠깐 없어 보통 연결(DB 이름을 정해 접속)로는 물을 수도 없다 → 이름 없이 접속해 본다.
 * 묻지 못하면 오류를 올린다: 모르는 채 표를 만들면 반쯤 들어온 자료와 부딪힌다
 */
export async function restoreHeldNoDb(): Promise<boolean> {
  const c = await mysql.createConnection(connectionOptions({ database: undefined }));
  try {
    const [r] = await c.query("SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?", [`${connectionOptions().database}${HOLD_SUFFIX}`]);
    return (r as unknown[]).length > 0;
  } finally {
    await c.end().catch(() => undefined);
  }
}

/** 되살리는 중인가. database 를 주면 그 DB 의 표시를 본다(가져오기 작업) */
export async function restoreHeld(database?: string, db: Db = pool()): Promise<boolean> {
  const r = database
    ? await one<{ held: number }>("SELECT EXISTS(SELECT 1 FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?) held", [`${database}${HOLD_SUFFIX}`], db)
    : await one<{ held: number }>(`SELECT ${HOLD_EXISTS_SQL} held`, [], db);
  return Number(r?.held) === 1;
}
