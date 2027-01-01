/**
 * 페이먼트(QUOTATION_PAYMENT) 번호에 붙여 두는 새 표. 페이먼트를 지울 때, 가져오기가 예전 인트라넷에서 지워진 페이먼트를 치울 때,
 * 전환 때 모두 이 목록을 쓴다(표를 더할 때 한 곳만 고쳐 목록이 어긋난 적이 있다).
 * 남기면 나중에 같은 번호를 받은 다른 페이먼트에 붙는다. 표를 새로 만들면 여기에 더한다.
 *
 * body: 등록자가 적고 결재자가 보고 승인하는 내용이면 적는다. 이 칸들이 페이먼트를 읽을 때 함께 읽혀(as 이름) 결재 지문(PAYMENT_BODY)에 들어간다.
 *   승인 단추를 누르는 사이 등록자가 이 내용을 고치면 승인을 받지 않는다(예전엔 따로 둔 계좌·공급가·세액·사유가 지문에 빠져 있었다).
 *   관리팀이 적는 지급예정일, 계산용 기록처럼 등록자가 적지 않는 것은 body 를 두지 않는다. 표를 더할 때 둘 중 무엇인지 꼭 정한다(tests/payment-body.test.ts).
 *   한 페이먼트에 여러 줄이 붙는 표는 sql 로 그 줄들의 지문을 적는다(없으면 한 줄로 보고 cols 를 그대로 읽는다).
 *   savedApart: 페이먼트 저장 단추와 따로 그 자리에서 저장되는 내용이면 켠다. 결재 지문에는 들어가지만 저장 충돌 지문(PAYMENT_VER)에는 넣지 않는다:
 *   저장이 이 내용을 덮어쓰지 않으므로 막을 것이 없고, 넣으면 파일을 올린 뒤 같은 화면의 저장이 「그사이 바뀜」으로 거절된다.
 */
import { FILE_KEEP_YEARS } from "./fileKinds";

/** 증빙 파일(app_file)의 보관 기간이 지났는가. 올린 때(uploaded_at)는 한국 시간으로 적혀 있어 DB의 시각도 한국 시간으로 맞춰 견준다 */
export const expiredSql = (f: string) => `${f}.uploaded_at <= DATE_SUB(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 9 HOUR), INTERVAL ${FILE_KEEP_YEARS} YEAR)`;
/** 증빙 파일을 열 수 없는가: 내용을 지웠거나(purged_at) 보관 기간이 지났다. 정리는 조금씩 해서, 아직 차례가 오지 않은 파일도 기간이 지나면 열지 않는다. 보이는 곳·여는 곳·결재 지문이 모두 이 한 규칙을 쓴다 */
export const goneSql = (f: string) => `(${f}.purged_at IS NOT NULL OR ${expiredSql(f)})`;

export type PaymentTable = { table: string; label: string; body?: { as: string; cols: string[]; sql?: string; savedApart?: boolean } };
export const PAYMENT_TABLES: PaymentTable[] = [
  { table: "app_payment_due", label: "지급예정일" },
  { table: "app_payment_account", label: "페이먼트에 나눠 둔 계좌", body: { as: "body_account", cols: ["bank", "account_no", "holder"] } },
  { table: "app_payment_note", label: "지급희망일 사유", body: { as: "body_reason", cols: ["date_reason"] } },
  { table: "app_payment_amount", label: "페이먼트에서 확정한 공급가·세액", body: { as: "body_amount", cols: ["supply", "tax_amount"] } },
  { table: "app_payment_calc", label: "세금 식을 바꾸기 전 금액" },
  // 팀장 결재를 한 팀. 등록자가 적는 내용이 아니라 열람 범위의 근거라 body 를 두지 않는다
  { table: "app_payment_team", label: "팀장 결재를 한 팀" },
  // 반려할 때 내용의 사본(결재 화면의 「반려 뒤 바뀐 것」). 등록자가 적는 내용이 아니라 body 를 두지 않는다
  { table: "app_payment_reject", label: "반려할 때의 내용" },
  // 묶은 견적 줄. 만든 뒤에는 바뀌지 않아 결재 내용(body)에 넣지 않는다. 전환 때 비워도 옛 칸(quo_num)에서 다시 만든다(paymentLines.rebuildPaymentLines)
  { table: "app_payment_line", label: "페이먼트에 묶은 견적 항목" },
  // 어느 업체 등록의 페이먼트인가. 등록자가 적는 내용(업체명·입금 계좌)은 따로 지문에 있고 이것은 업체명이 바뀌어도 잇는 번호라 body 를 두지 않는다. 전환 때 비워도 회차 끝에서 다시 만든다(paymentPartner.linkPaymentPartners)
  { table: "app_payment_partner", label: "페이먼트의 업체 번호" },
  // 증빙 파일. 결재자가 본 뒤 파일이 더해지거나 빠지거나 종류가 바뀌거나 보관 기간이 지나 내용이 지워지면 승인을 받지 않는다. 파일 자체(app_file)는 연결이 없어지면 며칠 뒤 정리된다(repo/paymentFiles.pruneFiles)
  {
    table: "app_payment_file", label: "증빙 파일",
    body: {
      as: "body_files", cols: ["file_id"], savedApart: true,
      sql: `(SELECT CONCAT(COUNT(*), ':', COALESCE(BIT_XOR(CAST(CONV(LEFT(SHA1(CONCAT(BF.id, ':', BF.kind, IF(${goneSql("BF")}, ':x', ''))), 15), 16, 10) AS UNSIGNED)), 0))
        FROM app_payment_file BPF JOIN app_file BF ON BF.id = BPF.file_id WHERE BPF.pay_num = A.num)`,
    },
  },
];

/** 새 인트라넷·구버전 자료가 쓰는 페이먼트·프로젝트 번호의 시작. 그 아래는 예전 인트라넷(AWS) 번호라 전환 뒤에도 같은 건이다 */
export const NATIVE_ID_START = 1_000_000;
/**
 * 예전 인트라넷·구버전(cafe24) 페이먼트에도 맞는 기록이라 전환 때 새 인트라넷에서 만든 페이먼트 것만 지우는 표:
 * 세금 식을 바꾸기 전 금액은 예전 건의 것도 그대로 맞다.
 * 출처는 src/lib/origin.ts 로 가른다. 구버전 페이먼트는 전환 때 번호가 새로 매겨질 수 있어 sync-job 이 새 번호로 옮긴다.
 */
/**
 * 확정한 공급가·세액(app_payment_amount x)이 지금 페이먼트(QUOTATION_PAYMENT q)의 지급 금액·세금 구분에 맞춘 것인가.
 * 저장할 때 그때의 지급 금액·세금 구분을 같이 적는다(repo/payments.savePaymentAmount). 가져오기가 예전 인트라넷에서 바뀐 금액을 들이면 거짓이 된다.
 * 읽기(paymentAmount)는 맞는 것만 쓰고, 가져온 뒤 정리(scripts/syncMerge.tidyAfterMerge)는 맞지 않는 것을 지운다. 판단은 이것 하나.
 */
export const amountMatchSql = (x: string, q: string) =>
  `(BINARY ${x}.pay_money <=> BINARY ${q}.pay_money AND BINARY ${x}.tax <=> BINARY ${q}.tax)`;

export const KEEP_OLD_ON_CUTOVER = new Set(["app_payment_calc"]);
