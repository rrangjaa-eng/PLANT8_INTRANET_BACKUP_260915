/**
 * 설정 문: 설정을 바꾸는 저장과 그 설정을 보고 하는 저장이 엇갈리지 않게 하는 잠금. 설정 줄을 잠그는 곳은 모두 이것을 쓴다.
 * 값이 든 줄(taxRules·reserveOn·leaveOn·teams)은 한 번도 저장하지 않았으면 없고, 없는 줄은 잠글 수 없다: 그 줄을 FOR SHARE·FOR UPDATE 로 읽던 저장은
 * 설정을 처음 바꾸는 순간에 서로 기다리지 않았다. 그래서 값은 쓰지 않는 문 줄을 따로 만들어 잠근다(값 줄을 빈 값으로 만들면 「저장한 적 없음」이 사라진다).
 * 문을 잡은 뒤 값을 읽는다. 잡는 자리는 트랜잭션의 맨 앞이다(차례는 db.ts 의 tx 주석).
 */
import { execLock, nowKst, type Db } from "./db";

/** teams 팀 목록(repo/teamGate) · tax 세금 구분 · reserve 리저브 메뉴 열림 · leave 연차 메뉴 열림(settings) */
export type SettingGate = "teamsGate" | "taxGate" | "reserveGate" | "leaveGate";

/**
 * how: 설정을 보고 하는 저장은 「함께」(서로 기다리지 않음), 설정을 바꾸는 저장은 「혼자」.
 * 줄이 없으면 만들면서, 있으면 그대로 두고 잡는다. 먼저 읽어 보고 만들지 않는다: 없는 줄을 잠가 읽으면 그 빈자리가 잠겨 만들기가 제 잠금을 기다리다 막힌다.
 * 이미 있는 줄은 INSERT IGNORE 가 함께 잠금(S)으로, ON DUPLICATE KEY UPDATE 가 혼자 잠금(X)으로 잡는다. 값은 바꾸지 않는다.
 */
export const holdSettingGate = (c: Db, gate: SettingGate, how: "함께" | "혼자") =>
  execLock(`INSERT ${how === "함께" ? "IGNORE " : ""}INTO app_setting (k, v, updated_at, updated_by) VALUES (?, '', ?, '')${how === "혼자" ? " ON DUPLICATE KEY UPDATE k = VALUES(k)" : ""}`, [gate, nowKst()], c);
