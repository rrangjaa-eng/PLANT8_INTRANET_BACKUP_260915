/**
 * 15분 가져오기(syncMerge.mergeAws)와 화면 등록이 겹쳐 같은 이름·코드·번호가 둘 생기지 않게 한다.
 * 화면은 이름 잠금(GET_LOCK) 안에서 「이미 있는가」를 보고 넣는다. 가져오기가 그 잠금을 잡지 않으면 화면이 본 뒤 넣기 전에 가져온 것과 겹친다.
 * 줄 잠금(syncMerge)과는 다른 일이다: 아직 없는 줄은 줄로 잠글 수 없다.
 */
import type { PoolConnection } from "mysql2/promise";
import { DB_LIMITS } from "../src/lib/db";
import { logWarn } from "../src/lib/log";
import { CARD_LOCK, cate2Lock, CATE1_LOCK, CLIENT_LOCK, PARTNER_LOCK } from "../src/lib/repo/masters";
import { MEMBER_LOCK } from "../src/lib/repo/members";
import { CODE_LOCK } from "../src/lib/repo/projects";

/**
 * 겹치면 안 되는 칸(cols)이 새로 생기거나 바뀐 회차에만 그 표의 잠금을 잡는다(그 밖의 회차에 화면 등록을 기다리게 하지 않게).
 * 소분류(lock 없음)는 대분류마다 잠금이 따로다. 팀 문(teamGate)은 겹침이 아니라 고른 팀이 아직 있는지를 보는 것이라 여기 들지 않는다.
 */
const NAME_LOCKS: { table: string; pk: string; cols: string[]; lock?: string }[] = [
  { table: "fone_partners", pk: "num", cols: ["company"], lock: PARTNER_LOCK.name },
  { table: "fone_client", pk: "num", cols: ["partner_name", "partner_id"], lock: CLIENT_LOCK.name },
  { table: "fone_card", pk: "num", cols: ["card_num"], lock: CARD_LOCK.name },
  { table: "REPORT_CATEGORY1", pk: "cate_num", cols: ["cate_title"], lock: CATE1_LOCK.name },
  { table: "REPORT_CATEGORY2", pk: "NUM", cols: ["CATE_NUM", "SUBCATE_TIT"] },
  { table: "fone_member", pk: "neo_no", cols: ["neo_id"], lock: MEMBER_LOCK.name },
  { table: "fone_project", pk: "pro_num", cols: ["project_name"], lock: CODE_LOCK.name },
];

const rowsOf = async <T>(c: PoolConnection, sql: string, p: unknown[] = []) => (await c.query(sql, p))[0] as unknown as T[];

/** 이번 회차에 잡을 이름 잠금들. 지난 기준과 이번 덤프만 보므로 새 DB 와 상관없이 정해진다 */
export async function nameLocksOf(c: PoolConnection, names: { base: string; stage: string }): Promise<string[]> {
  const have = async (db: string) => {
    const r = await rowsOf<{ k: string }>(c, "SELECT CONCAT(TABLE_NAME, '.', COLUMN_NAME) k FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ?", [db]);
    return new Set(r.map((x) => x.k));
  };
  const stage = await have(names.stage), base = await have(names.base);
  const out = new Set<string>();
  for (const x of NAME_LOCKS) {
    const need = [x.pk, ...x.cols].map((k) => `${x.table}.${k}`);
    if (!need.every((k) => stage.has(k))) continue; // 표 구성이 다르면 mergeAws 가 스스로 멈춘다
    const changed = need.every((k) => base.has(k))
      ? ` LEFT JOIN \`${names.base}\`.\`${x.table}\` b ON b.\`${x.pk}\` = n.\`${x.pk}\` WHERE b.\`${x.pk}\` IS NULL OR ${x.cols.map((k) => `NOT (BINARY b.\`${k}\` <=> BINARY n.\`${k}\`)`).join(" OR ")}`
      : "";
    const from = `FROM \`${names.stage}\`.\`${x.table}\` n${changed}`;
    if (x.lock) {
      if ((await rowsOf(c, `SELECT 1 ${from} LIMIT 1`)).length) out.add(x.lock);
      continue;
    }
    for (const r of await rowsOf<{ k: string | null }>(c, `SELECT DISTINCT n.CATE_NUM k ${from}`)) if (r.k !== null && Number.isFinite(Number(r.k))) out.add(cate2Lock(Number(r.k)).name);
  }
  return [...out].sort();
}

/**
 * 이름 잠금들을 쥔 채 fn 을 한다. 화면(db.tx)처럼 트랜잭션보다 먼저 잡고 커밋한 뒤에 푼다. 화면 저장은 이름 잠금을 하나만 쥐므로 서로 기다리다 막히지 않는다.
 * lockWaitSec 안에 못 잡으면 아무것도 바꾸지 않고 멈춘다(다음 회차가 같은 반영을 다시 한다).
 */
export async function withNameLocks<T>(c: PoolConnection, locks: string[], fn: () => Promise<T>): Promise<T> {
  const held: string[] = [];
  try {
    for (const name of locks) {
      const [r] = await rowsOf<{ ok: number | null }>(c, "SELECT GET_LOCK(?, ?) ok", [name, DB_LIMITS.lockWaitSec]);
      if (Number(r?.ok) !== 1) throw new Error(`화면 저장이 끝나지 않아(이름 잠금 ${name}) 이번 회차는 반영하지 않았습니다. 다음 회차가 다시 합니다`);
      held.push(name);
    }
    return await fn();
  } finally {
    try {
      for (const name of held) await c.query("SELECT RELEASE_LOCK(?)", [name]);
    } catch (e) {
      // 못 푼 연결을 묶음에 돌려보내면 잠금을 쥔 채 남는다. 버리면 함께 풀린다(db.tx 와 같다)
      logWarn("sync", `이름 잠금을 풀지 못해 연결을 버림: ${e instanceof Error ? e.message : e}`);
      c.destroy();
    }
  }
}
