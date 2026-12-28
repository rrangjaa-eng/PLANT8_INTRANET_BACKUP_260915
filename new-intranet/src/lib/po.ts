/**
 * PO 여부와 PO 번호의 규칙 한 곳: 번호가 있으면 「있음」이다.
 * 예전엔 「없음」인 채 번호를 적으면 서버가 번호를 말없이 버렸다. 화면(PoFields)과 저장(readProject)이 이 규칙을 함께 쓴다.
 */
export const poOf = (gbn: string, number: string): { po_gbn: "Y" | "N"; po_number: string } => {
  const no = number.trim();
  return { po_gbn: no || gbn === "Y" ? "Y" : "N", po_number: no };
};
