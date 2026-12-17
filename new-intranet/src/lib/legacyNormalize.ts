/**
 * 전환 때 한 번: 옛 표에 섞여 저장된 값을 새 인트라넷이 쓰는 한 모양으로 맞춘다(12-17 사용자 결정 「전환 때 한 번 정리」).
 * - 승인 칸(fone_project.confirm_*, QUOTATION_PAYMENT.REQ_*): N·NULL·빈 글자·공백·소문자 → 'Y' 또는 'N' 두 값만.
 *   판단은 flags.yesSql 과 같다(읽는 규칙과 정리 규칙이 어긋나지 않게).
 * - PAY_STATUS: Y·R 같은 상태 글자라 Y/N 으로 바꾸지 않는다. 앞뒤 공백과 소문자만 맞춘다(NULL 은 그대로).
 * - CARD_USED.gubun: 옛 이름(cards.KIND_ALIAS)을 지금 이름으로, 앞뒤 공백을 지운다.
 * 전환 전(가져오기 중)에는 부르지 않는다: 옛 표 값을 바꾸면 가져오기가 「새 인트라넷에서 고친 줄」로 보고 예전 인트라넷 승인을 막는다.
 * 몇 번 불러도 같은 결과다(이미 맞는 줄은 건드리지 않는다).
 */
import { exec, pool, type Db } from "./db";
import { yesSql } from "./flags";
import { KIND_ALIAS } from "./repo/cards";

export const YN_COLUMNS = {
  fone_project: ["confirm_manager", "confirm_kuckjang", "confirm_admin", "confirm_ceo"],
  QUOTATION_PAYMENT: ["REQ_MANAGER", "REQ_ADMIN", "REQ_CEO"],
} as const;

export type NormalizeResult = { yn: number; payStatus: number; cardKind: number };

/** 한 칸을 Y/N 으로: 이미 정확히 'Y'·'N' 인 줄은 건드리지 않는다(BINARY: 'y' 도 고친다) */
const ynSql = (table: string, col: string) =>
  `UPDATE \`${table}\` SET \`${col}\` = IF(${yesSql(`\`${col}\``)}, 'Y', 'N')
    WHERE \`${col}\` IS NULL OR BINARY \`${col}\` <> IF(${yesSql(`\`${col}\``)}, 'Y', 'N')`;

export async function normalizeLegacyValues(db: Db = pool()): Promise<NormalizeResult> {
  let yn = 0;
  for (const [table, cols] of Object.entries(YN_COLUMNS))
    for (const col of cols) yn += (await exec(ynSql(table, col), [], db)).affectedRows;

  const payStatus = (
    await exec(
      "UPDATE QUOTATION_PAYMENT SET PAY_STATUS = UPPER(TRIM(PAY_STATUS)) WHERE PAY_STATUS IS NOT NULL AND BINARY PAY_STATUS <> UPPER(TRIM(PAY_STATUS))",
      [],
      db,
    )
  ).affectedRows;

  let cardKind = (await exec("UPDATE CARD_USED SET gubun = TRIM(gubun) WHERE gubun IS NOT NULL AND BINARY gubun <> TRIM(gubun)", [], db)).affectedRows;
  for (const [from, to] of Object.entries(KIND_ALIAS))
    cardKind += (await exec("UPDATE CARD_USED SET gubun = ? WHERE gubun = ?", [to, from], db)).affectedRows;

  return { yn, payStatus, cardKind };
}
