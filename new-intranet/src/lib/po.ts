import { yes, yesSql } from "@/lib/flags";
import { teamNameSql } from "@/lib/roleSql";

/** PO 구분 칸의 저장 모양 */
export type PoFlag = "Y" | "N";
export type Po = { po_gbn: PoFlag; po_number: string };

/**
 * PO 여부와 PO 번호의 규칙 한 곳: 번호가 있으면 「있음」이다.
 * 예전엔 「없음」인 채 번호를 적으면 서버가 번호를 말없이 버렸다. 화면(PoFields: 저장된 옛 값을 열 때와 고칠 때)과 저장(readProject)이 이 규칙을 함께 쓴다.
 */
export const poOf = (gbn: string, number: string): Po => {
  const no = number.trim();
  return { po_gbn: no || yes(gbn) ? "Y" : "N", po_number: no };
};

/** 두 칸이 같은 PO 인가 */
export const samePo = (a: Po, b: Po) => yes(a.po_gbn) === yes(b.po_gbn) && a.po_number.trim() === b.po_number.trim();

/** poOf 의 SQL 짝: PO 가 「있음」인가 (gbn·number 는 칸 이름). 자료 가져오기(syncMerge)와 전환 때 값 정리(legacyNormalize)가 쓴다 */
export const poYesSql = (gbn: string, number: string) => `(${yesSql(gbn)} OR ${teamNameSql(number)} <> '')`;
/** 두 줄(별칭 a·b)의 PO 두 칸이 poOf 로 읽으면 같은가: 「없음·KA-1」과 「있음·KA-1」은 같은 PO 다 */
export const samePoSql = (a: string, b: string) => {
  const no = (x: string) => teamNameSql(`${x}.po_number`);
  return `(${poYesSql(`${a}.po_gbn`, `${a}.po_number`)} = ${poYesSql(`${b}.po_gbn`, `${b}.po_number`)} AND BINARY ${no(a)} = BINARY ${no(b)})`;
};
