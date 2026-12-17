/**
 * 승인 칸(confirm_*, REQ_*, PAY_STATUS 의 'Y')을 읽는 규칙 하나.
 * 옛 표에는 '승인 안 됨'이 N·NULL·빈 글자로 섞여 있고 앞뒤 공백이 붙은 값도 있어, 곳마다 `= 'N' OR IS NULL` 같은
 * 맞추기 식을 붙이면 빈 글자('')인 건이 빠졌다. 읽을 때는 모두 이 함수로 「Y 인가 아닌가」만 본다.
 * 새로 쓸 때는 'Y'·'N' 두 값만 적는다. 옛 표에 섞인 값은 전환 때 legacyNormalize.ts 가 한 번 정리한다(12-17 사용자 결정: 지금 고치면
 * 가져오기가 '새 인트라넷에서 고친 칸'으로 보고 예전 인트라넷 승인을 막는다).
 */
import { teamNameSql } from "./roleSql";

export const yes = (v: string | null | undefined) => (v ?? "").trim().toUpperCase() === "Y";

/** SQL 판: 칸(col)이 Y 인가 (yes 와 같은 답. 옛 표 정렬 규칙이 대소문자를 가리지 않아 yes 도 'y'를 Y로 본다. tests/flags.test.ts 가 로컬 DB로 확인) */
// 앞뒤 빈칸은 JS trim 과 같은 글자 모음으로 지운다(roleSql.teamNameSql). SQL TRIM 은 빈칸만 지워 「Y\t」를 JS 는 Y, SQL 은 아님으로 갈랐다(K3-17)
export const yesSql = (col: string) => `(${teamNameSql(col)} = 'Y')`;
/** SQL 판: 칸(col)이 Y 가 아닌가 (N·NULL·''·공백 모두) */
export const notYesSql = (col: string) => `(${teamNameSql(col)} <> 'Y')`;
