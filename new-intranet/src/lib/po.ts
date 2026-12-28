import { yes } from "@/lib/flags";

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
