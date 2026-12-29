/**
 * 팀 문: 팀을 적는 저장(직원·프로젝트·법인카드)과 팀 목록을 바꾸는 저장(시스템 설정의 팀 저장·이름 바꾸기)이 엇갈리지 않게 하는 잠금.
 * 예전엔 저장이 몇 초 묵은 팀 목록으로 팀을 고르고 그대로 적어, 방금 이름을 바꾸거나 지운 팀이 직원·프로젝트·카드에 다시 생겼다(5차 검토 38).
 *   - 팀을 적는 저장은 함께, 팀 목록을 바꾸는 저장은 혼자 같은 줄을 잡는다: 서로 끝나기를 기다린다.
 *   - 둘 다 트랜잭션의 맨 앞에서 잡는다: 이름 바꾸기가 팀 → 직원·프로젝트·카드 차례로 잠그므로, 뒤에 잡으면 서로 기다리다 막힌다.
 * 잠그는 줄은 settingGate 의 teamsGate 다.
 */
import type { PoolConnection } from "mysql2/promise";
import { one, type Db } from "../db";
import { FormError } from "../form";
import { sameName, teamName } from "../roles";
import { activeSql, teamNameSql } from "../roleSql";
import { holdSettingGate } from "../settingGate";
import { allSubteamsOf, parseSettings } from "../settingsRules";

/** 팀 목록을 바꾸는 저장이 맨 앞에서 부른다 */
export const holdTeams = (c: Db) => holdSettingGate(c, "teamsGate", "혼자");

/** 팀을 고르지 않고 원본의 팀을 그대로 옮겨 적는 저장(프로젝트 복사)이 맨 앞에서 부른다. 뒤이어 읽는 원본의 팀 이름은 끝까지 바뀌지 않는다 */
export const keepTeams = (c: Db) => holdSettingGate(c, "teamsGate", "함께");

/** 고른 팀이 그사이 없어졌을 때 */
export const TEAM_GONE = "선택한 팀의 이름이 그사이 바뀌었거나 목록에서 삭제되었습니다. 그래서 아직 저장하지 않았습니다. 팀을 다시 선택해 주세요.";

/**
 * 팀을 적는 저장(직원·프로젝트·법인카드)이 트랜잭션 맨 앞에서 부른다: 문을 잡고, 고른 팀이 지금도 있는지 보는 함수를 돌려준다(보는 것은 고칠 줄을 잠근 뒤에).
 * 고를 수 있는 팀은 화면과 같다: 시스템 설정의 팀, 로그인할 수 있는 직원이 있는 팀, 고치는 자료에 이미 적혀 있던 팀(was).
 * 팀 목록은 잠가 읽는다: 그냥 읽으면 이 트랜잭션이 보는 때가 여기서 굳어, 뒤에서 기다렸다 읽는 값이 옛것이 된다.
 * 직원이 있는 팀인지는 잠그지 않고 읽는다: 직원 줄을 쥔 저장 둘이 직원 표를 훑어 잠그면 서로 기다리다 막힌다. 팀 이름 바꾸기는 문이 막는다.
 */
export async function teamGate(c: PoolConnection): Promise<(team: string, was?: string | null) => Promise<void>> {
  await holdSettingGate(c, "teamsGate", "함께");
  const r = await one<{ v: string }>("SELECT v FROM app_setting WHERE k = 'teams' FOR SHARE", [], c);
  const list = allSubteamsOf(parseSettings(r ? { teams: r.v } : {}));
  return async (team, was) => {
    if (list.some((t) => sameName(t, team)) || (teamName(was) && sameName(team, was))) return;
    if (await one(`SELECT 1 FROM fone_member WHERE ${teamNameSql("neo_subteam")} = ? AND ${activeSql("")} LIMIT 1`, [teamName(team)], c)) return;
    throw new FormError(TEAM_GONE);
  };
}
