import { yes, yesSql } from "@/lib/flags";
import { teamNameSql } from "@/lib/roleSql";

/** PO 구분 칸의 저장 모양 */
export type PoFlag = "Y" | "N";
export type Po = { po_gbn: PoFlag; po_number: string };

/** PO 번호 하나의 길이와, 모두 이은 길이(fone_project.po_number 칸의 폭. sql/116 와 schema.WIDENED 가 함께 쓴다) */
export const PO_ONE_MAX = 45, PO_NUMBER_LEN = 255;
/** 저장된 칸 하나에 쉼표로 이은 PO 번호들. 빈 것과 되풀이한 것은 뺀다. 나누고 잇는 곳은 여기뿐이다 */
export const poList = (v: string | null | undefined): string[] => [...new Set((v ?? "").split(",").map((x) => x.trim()).filter(Boolean))];
export const poJoin = (list: string[]) => list.join(", ");
/** 화면에 보이는 PO 번호: 번호가 「PO」로 시작하면 앞에 한 번 더 붙이지 않는다 */
export const poLabel = (v: string) => (/^po/i.test(v.trim()) ? v.trim() : `PO ${v.trim()}`);
export const PO_MISSING = "PO 번호를 입력하거나 「없음」에 체크해 주세요.";
/** 완료 승인요청 때 PO 번호가 없으면 받는 사유 */
export const PO_REASON = "PO 없음 사유";
/** 승인요청한 뒤 번호를 모두 지우는 저장을 막는 글: 그대로 받으면 사유를 받지 않은 「없음」이 결재된다. 그 요청에서 사유를 이미 받았으면 막지 않는다. done: 대표 승인까지 끝났는가 */
export const poKeep = (done: boolean) => `승인요청한 프로젝트의 PO 번호는 「없음」으로 바꿀 수 없습니다. ${done ? "대표 승인을 취소한" : "반려된"} 뒤 「없음」에 체크하고, 사유를 입력해 다시 승인요청해 주세요.`;

/**
 * PO 여부와 PO 번호의 규칙 한 곳: 번호가 있으면 「있음」이다.
 * 예전엔 「없음」인 채 번호를 적으면 서버가 번호를 말없이 버렸다. 화면(PoFields: 저장된 옛 값을 열 때와 고칠 때)과 저장(readProject)이 이 규칙을 함께 쓴다.
 */
export const poOf = (gbn: string, number: string): Po => {
  const no = poJoin(poList(number));
  return { po_gbn: no || yes(gbn) ? "Y" : "N", po_number: no };
};

/** 아직 정하지 않은 PO: 번호를 입력하거나 「없음」에 체크해야 저장된다(새 등록, 복사한 프로젝트) */
export const PO_ASK: Po = poOf("Y", "");

/** 두 칸이 같은 PO 인가 */
export const samePo = (a: Po, b: Po) => yes(a.po_gbn) === yes(b.po_gbn) && poJoin(poList(a.po_number)) === poJoin(poList(b.po_number));

/** poJoin(poList()) 의 SQL 짝: 앞뒤·이어진 쉼표와 쉼표 옆 빈칸을 없앤 번호 글. 되풀이한 번호만은 그대로 둔다(그 차이는 다른 값으로 본다) */
const poNoSql = (number: string) => `REGEXP_REPLACE(REGEXP_REPLACE(${teamNameSql(number)}, '[[:space:]]*,[[:space:],]*', ','), '^,|,$', '')`;
/** poOf 의 SQL 짝: PO 가 「있음」인가 (gbn·number 는 칸 이름). 자료 가져오기(syncMerge)와 전환 때 값 정리(legacyNormalize)가 쓴다 */
export const poYesSql = (gbn: string, number: string) => `(${yesSql(gbn)} OR ${poNoSql(number)} <> '')`;
/** 두 줄(별칭 a·b)의 PO 두 칸이 poOf 로 읽으면 같은가: 「없음·KA-1」과 「있음·KA-1」은 같은 PO 다 */
export const samePoSql = (a: string, b: string) =>
  `(${poYesSql(`${a}.po_gbn`, `${a}.po_number`)} = ${poYesSql(`${b}.po_gbn`, `${b}.po_number`)} AND BINARY ${poNoSql(`${a}.po_number`)} = BINARY ${poNoSql(`${b}.po_number`)})`;
