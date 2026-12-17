/**
 * 옛 표 한 줄이 어디서 왔는가: 예전 인트라넷(AWS) · 구버전(cafe24) · 새 인트라넷.
 *   - 예전 인트라넷 번호는 NATIVE_ID_START 아래다. 가져오기(ensureIdBands)가 새 번호를 그 위에서 매기게 맞춘다.
 *   - 구버전 자료는 넣을 때 app_cafe24_row 에 적는다(scripts/cafe24.ts). 페이먼트·견적 줄·법인카드 번호는 새 인트라넷과 같은 1,000,000번대이고,
 *     프로젝트 번호는 예전 인트라넷과 같은 아래쪽이라 번호만으로는 가를 수 없다. 출처는 이 표로만 판단한다.
 *   - 둘 다 아니면 새 인트라넷에서 만든 줄이다.
 * 번호 크기로 출처를 짐작하지 말고 여기 함수를 쓴다.
 */
import { one, pool, type Db } from "./db";
import { NATIVE_ID_START } from "./paymentTables";

export type OriginTable = "fone_project" | "QUOTATION_LINE" | "QUOTATION_PAYMENT" | "CARD_USED";
export type Origin = "aws" | "cafe24" | "native";

const at = (db?: string) => (db ? `\`${db}\`.` : "");
/** col 이 구버전 자료 번호인가 (SQL 조건) */
export const cafe24Sql = (tbl: OriginTable, col: string, db?: string) =>
  `${col} IN (SELECT r.num FROM ${at(db)}app_cafe24_row r WHERE r.tbl = '${tbl}')`;
/** col 이 새 인트라넷에서 만든 줄의 번호인가 (SQL 조건) */
export const nativeSql = (tbl: OriginTable, col: string, db?: string) => `(${col} >= ${NATIVE_ID_START} AND NOT ${cafe24Sql(tbl, col, db)})`;
/** col 이 예전 인트라넷(AWS) 줄의 번호인가 (SQL 조건) */
export const awsSql = (tbl: OriginTable, col: string, db?: string) => `(${col} < ${NATIVE_ID_START} AND NOT ${cafe24Sql(tbl, col, db)})`;

/** 번호 하나의 출처 */
export async function originOf(tbl: OriginTable, num: number, db: Db = pool()): Promise<Origin> {
  if (await one("SELECT 1 FROM app_cafe24_row WHERE tbl = ? AND num = ? LIMIT 1", [tbl, num], db)) return "cafe24";
  return num >= NATIVE_ID_START ? "native" : "aws";
}
