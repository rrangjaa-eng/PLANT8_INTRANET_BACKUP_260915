/**
 * 페이먼트(QUOTATION_PAYMENT) 번호에 붙여 두는 새 표. 페이먼트를 지울 때, 가져오기가 예전 인트라넷에서 지워진 페이먼트를 치울 때,
 * 전환 때 모두 이 목록을 쓴다(표를 더할 때 한 곳만 고쳐 목록이 어긋난 적이 있다).
 * 남기면 나중에 같은 번호를 받은 다른 페이먼트에 붙는다. 표를 새로 만들면 여기에 더한다.
 */
export const PAYMENT_TABLES: { table: string; label: string }[] = [
  { table: "app_payment_due", label: "지급예정일" },
  { table: "app_payment_account", label: "페이먼트에 나눠 둔 계좌" },
  { table: "app_payment_note", label: "지급희망일 사유" },
  { table: "app_payment_amount", label: "페이먼트에서 확정한 공급가·세액" },
  { table: "app_payment_calc", label: "세금 식을 바꾸기 전 금액" },
  // 2026-12-17부터 쓰지 않는다(결재 기록 없는 승인은 「예전 인트라넷 승인」으로 표시). 남은 줄을 치우려고 목록에만 둔다. 표는 전환 뒤 지운다
  { table: "app_payment_sign", label: "예전에 굳힌 결재란 이름(쓰지 않음)" },
];

/** 새 인트라넷·구버전 자료가 쓰는 페이먼트·프로젝트 번호의 시작. 그 아래는 예전 인트라넷(AWS) 번호라 전환 뒤에도 같은 건이다 */
export const NATIVE_ID_START = 1_000_000;
/**
 * 예전 인트라넷·구버전(cafe24) 페이먼트에도 맞는 기록이라 전환 때 새 인트라넷에서 만든 페이먼트 것만 지우는 표:
 * 세금 식을 바꾸기 전 금액·굳힌 결재란 이름은 예전 건의 것도 그대로 맞다.
 * 출처는 src/lib/origin.ts 로 가른다. 구버전 페이먼트는 전환 때 번호가 새로 매겨질 수 있어 sync-job 이 새 번호로 옮긴다.
 */
export const KEEP_OLD_ON_CUTOVER = new Set(["app_payment_calc", "app_payment_sign"]);
