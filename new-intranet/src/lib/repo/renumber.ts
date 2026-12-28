import { nowKst, rows, type Db, pool } from "../db";
import { RENUMBER_DAYS, RENUMBER_KIND, readRenumber } from "../renumber";
import { seeProjectWhere } from "../roleSql";
import type { Member } from "../roles";

export type Renumbered = { pro_num: number; oldCode: string; oldKnown: boolean; newCode: string; project_name: string | null; run_at: string };

/** 전환 때 번호가 바뀐 프로젝트 가운데 내가 볼 수 있는 것 (최근 RENUMBER_DAYS 일, 새 번호 순). 지워진 프로젝트는 빠진다 */
export async function recentRenumbered(me: Member, now: Date = new Date(), db: Db = pool()): Promise<Renumbered[]> {
  const since = nowKst(new Date(now.getTime() - RENUMBER_DAYS * 86400_000));
  const see = seeProjectWhere("p.", me);
  const list = await rows<{ pro_num: number; project_name: string | null; run_at: string; detail: string }>(
    `SELECT p.pro_num, p.project_name, g.run_at, g.detail FROM app_sync_log g JOIN fone_project p ON p.pro_num = CAST(g.pk AS UNSIGNED)
      WHERE g.kind = ? AND g.tbl = 'fone_project' AND g.run_at >= ?${see ? ` AND ${see.sql}` : ""} ORDER BY g.id`,
    [RENUMBER_KIND, since, ...(see?.params ?? [])],
    db,
  );
  // 전환을 되돌렸다 다시 하면 같은 프로젝트가 두 번 적힌다: 마지막 것만
  const last = new Map<number, Renumbered>();
  for (const r of list) {
    const c = readRenumber(r.detail);
    if (c) last.set(Number(r.pro_num), { pro_num: Number(r.pro_num), project_name: r.project_name, run_at: r.run_at, ...c });
  }
  return [...last.values()].sort((a, b) => a.newCode.localeCompare(b.newCode, "en", { numeric: true }));
}
