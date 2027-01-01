/** 변경 기록 화면에서 쓰는 한글 이름 (종류·칸 이름). DB를 쓰지 않는다. */
import type { AuditKind } from "./audit";

export const KIND_LABEL: Record<AuditKind, string> = {
  project: "프로젝트",
  line: "견적 항목",
  payment: "페이먼트",
  card: "법인카드 사용",
  cardMaster: "보유 법인카드",
  client: "클라이언트",
  partner: "업체",
  member: "직원",
  setting: "시스템 설정",
  category: "비용 분류",
  calendar: "캘린더",
  reserve: "리저브",
  leave: "연차",
  login: "로그인",
};

/** 저장되는 값은 12-28 첫 기록 그대로 두고(바꾸면 예전 기록이 검색에서 갈린다) 화면 이름만 업무 용어로 */
export const UNLOCK_ACTION = "잠금 풀기";
export const LOGOUT_ACTION = "모든 기기 로그아웃";
/** 저장 값 → 화면 이름. 화면(actionLabel)과 정렬(audit.AUDIT_SORT)이 함께 쓴다 */
export const ACTION_LABEL: Record<string, string> = { [UNLOCK_ACTION]: "잠금 해제", [LOGOUT_ACTION]: "로그아웃" };
export const actionLabel = (a: string) => ACTION_LABEL[a] ?? a;
/** 검색 칸에 표시할 작업 이름 */
export const ACTIONS = ["추가", "수정", "삭제", "복사", "승인요청", "요청 취소", "승인", "승인취소", "반려", "취소", "사용 중지", "다시 사용", "내 행사 아님", "로그인", "로그인 실패", "로그인 잠김", UNLOCK_ACTION, LOGOUT_ACTION, "열람", "증빙 정리", "기록 실패"] as const;

const COMMON: Record<string, string> = {
  num: "번호", pro_num: "프로젝트 번호", writeid: "등록자 아이디", writeID: "등록자 아이디", writer: "등록자",
  cate1_num: "대분류 번호", cate1_name: "대분류", cate1_align: "대분류 순서", cate2_num: "소분류 번호", cate2_name: "소분류", cate2_align: "소분류 순서",
  card_num: "카드번호", card_name: "카드명", neo_team: "국", neo_subteam: "팀", app_date: "등록 시각", stopped: "사용 여부",
};

const BY_KIND: Partial<Record<AuditKind, Record<string, string>>> = {
  project: {
    client: "클라이언트 코드", client_kor: "클라이언트", client_name: "클라이언트 담당자", team: "국", subteam: "팀",
    project_edate: "행사 시작일", project_quotation: "사전견적", project_date: "행사일", start_time: "행사 시작 시간", end_time: "행사 종료 시간", members: "참여 직원", project_place: "장소", project_target: "규모",
    project_name: "행사명", invoice_money: "계산서 금액", invoice_date: "계산서 발행일", invoice_price: "계산서 합계", invoice_extra: "계산서 발행처·메모",
    confirm_manager: "승인요청", confirm_kuckjang: "팀장 승인", confirm_admin: "관리팀 승인", confirm_ceo: "대표 승인",
    carry_year: "이월된 해", kept_year: "「이월 안 함」으로 정한 해", ledger_rows: "회계 원장 대조표", ledger_sales: "회계 원장 매출", ledger_cost: "회계 원장 비용", ledger_memo: "대조표 비용 메모", project_appdate: "등록일", po_gbn: "PO 구분", po_number: "PO 번호", description: "비고", common_project: "공통 프로젝트",
  },
  line: {
    quo_price: "단가", quo_soo: "수량", quo_day: "일수", quo_expect: "견적가", quo_execute: "실행가", quo_benefit: "매출이익",
    quo_company: "업체", quo_remark: "비고", pay_send: "페이먼트 여부", pay_status: "지급 상태",
    // 견적 항목의 card_num 은 카드번호가 아니라 딸린 법인카드 사용 내역의 번호다. _text 는 화면에 보이는 글(repo/lines LINE_COLS)
    card_num: "법인카드 사용 번호", company_text: "화면에 보이는 업체", remark_text: "화면에 보이는 비고",
  },
  payment: {
    pay_wirteid: "등록자 아이디", paywrite_name: "등록자", quo_num: "견적 항목 번호", com_num: "업체 번호", com_name: "업체",
    pay_money: "지급 금액", pay_name: "업체 담당자", pay_phone: "연락처", pay_date: "지급희망일", pay_account: "계좌", remark: "세부사항",
    attach_file: "첨부", file_names: "증빙", tax: "세금", pay_success: "지급 완료", pay_low_title: "지급 내용",
    REQ_MANAGER: "팀장 결재", REQ_MANAGER_ID: "팀장 아이디", REQ_MANAGER_NAME: "팀장 이름", REQ_KUKJANG: "국장 결재", REQ_KUKJANG_ID: "국장 아이디",
    REQ_BONBU: "본부 결재", REQ_ADMIN: "관리팀 결재", REQ_CEO: "대표 결재", pro_team: "담당 팀", pro_team_mem: "팀", PAY_STATUS: "진행 상태",
    pay_due: "지급예정일", pay_supply: "공급가", pay_tax_amount: "세액", pay_date_reason: "지급희망일 사유", payment_gbn: "지급 구분", REQ_CEO_DATE: "대표 결재일", REQ_ADMIN_DATE: "관리팀 결재일",
    line_nums: "견적 항목 번호", approver_team: "결재할 팀", see_team: "결재할 팀(승인 뒤에는 결재한 팀)",
    body_account: "입금 계좌", body_amount: "공급가·세액", body_reason: "지급희망일 사유",
  },
  card: {
    card_gbn: "카드", gubun: "구분", event_num: "프로젝트 번호", event_tit: "행사명", event_date: "행사일",
    used_name: "사용자", used_date: "사용일", used_reason: "업체", used_remark: "사용 내용", used_money: "금액", used_use: "용도", sep_date: "정산일",
  },
  client: { partner_name: "클라이언트 이름", partner_id: "클라이언트 코드" },
  partner: { company: "업체명", contact_name: "담당자", contact_phone: "전화", contact_hphone: "휴대전화", account_number: "계좌", bank: "은행", account_no: "계좌번호", holder: "예금주", biz_no: "사업자등록번호", no_biz: "사업자 아님" },
  member: {
    neo_no: "직원 번호", neo_id: "아이디", neo_name: "이름", neo_mail: "메일", neo_group: "그룹", neo_position: "직위",
    neo_auth: "로그인", neo_manager: "결재 역할", enter_date: "마지막 로그인",
  },
  setting: {
    yearFrom: "연도 칸 첫 해", yearTo: "연도 칸 마지막 해",
    teams: "기획실 팀 목록", signAdmin: "결재란 이름(관리팀)", signCeo: "결재란 이름(대표)", taxOptions: "세금 구분", taxRules: "세금 구분·계산식", payDateReasons: "지급희망일 사유 목록", rejectReasons: "페이먼트 반려 사유 목록", projectRejectReasons: "프로젝트 반려 사유 목록", poReasons: "PO 없음 사유 목록",
    mailOn: "메일 발송", mailPrefix: "메일 제목 머리말", smtpHost: "메일 서버 주소", smtpPort: "메일 포트", smtpUser: "메일 계정",
    smtpPass: "메일 비밀번호", mailFrom: "발신 주소", siteUrl: "인트라넷 주소", sessionHours: "로그인 유지 시간",
    passMin: "비밀번호 최소 글자 수", perProjects: "프로젝트 목록 페이지당 건수", perPayments: "페이먼트 목록 페이지당 건수", perCards: "법인카드 목록 페이지당 건수",
    perPartners: "업체 목록 페이지당 건수", perAudit: "변경 기록 페이지당 건수", siteName: "화면 이름", logo: "회사 로고", notice: "공지", noticeUntil: "공지 종료일", siteShort: "짧은 이름", reserveOn: "리저브 메뉴", leaveOn: "연차 메뉴",
  },
  reserve: {
    client_num: "클라이언트 번호", client: "클라이언트", issue_date: "계산서 발행일", total: "계산서 금액", memo: "메모",
    bill_id: "계산서 번호", po_no: "PO 번호", amount: "금액", moved_from: "이관 원본 프로젝트",
    from_pro_num: "발생 프로젝트 번호", from_project: "발생 프로젝트",
    reserve_id: "PO별 리저브 번호", kind: "종류", project: "프로젝트", state: "상태", basis: "근거",
  },
  leave: {
    name: "직원", kind: "구분", start_date: "시작일", end_date: "종료일", start_time: "시작 시각", days: "일수", reason: "사유", status: "상태", lead_name: "팀장 승인", ceo_name: "대표 승인", end_reason: "반려·취소 사유",
    memo: "관리팀 메모", hire_date: "입사일", start_from: "남은 연차 기준일", lefts: "시작할 때 남은 연차", from_date: "적용 시작일", to_date: "사용 기한", grants: "부여",
    doc: "문서", doc_no: "문서번호", read_at: "받은 확인", given_date: "종이로 전달한 날", plan: "사용할 날짜", plan_name: "사용계획서 제출", check_name: "사용계획서 확인",
  },
  calendar: {
    kind: "종류", title: "제목", start_date: "시작일", end_date: "종료일", start_time: "시작 시간", end_time: "종료 시간", team: "팀", pro_num: "관련 행사 번호", project: "관련 행사", members: "참여 직원", memo: "메모", by_name: "등록자",
  },
  category: { cate_num: "대분류 번호", cate_title: "대분류 이름", NUM: "번호", CATE_NUM: "대분류 번호", CATE_TIT: "대분류", SUBCATE_TIT: "소분류 이름", SUBCATE_ALIGN: "순서", CATE_DIVISION: "구분" },
};

/**
 * 화면에 보이려고 읽을 때 만든 칸. 직원이 적은 값이 아니고(같은 내용이 업체·비고·등록 항목에 있다) 기록에 뜻이 없어 변경 기록 화면에서 뺀다.
 * project: 행사 시간을 지문에 쓰려고 한 글자로 묶은 것(기록에는 시작·종료 시간 칸으로 적는다) · line: 업체·비고를 읽기 좋게 바꾼 글자(repo/lines LINE_COLS) · payment: 지금 팀장 아이디, 프로젝트의 지금 담당 팀·공통 여부, 묶인 항목의 지문(repo/payments PAYMENT_SELECT)
 */
const DERIVED: Partial<Record<string, readonly string[]>> = { project: ["event_extra"], line: ["company_text", "remark_text"], payment: ["leader_now", "project_team", "pro_common", "body_lines"] };
export const isDerived = (kind: string, key: string): boolean => DERIVED[kind]?.includes(key) ?? false;

/**
 * 전환 전 시험 기간의 기록인가. 전환하면 업무 자료가 예전 인트라넷 것으로 바뀌고 변경 기록만 남아,
 * 그 앞 기록의 프로젝트 번호는 지금 같은 번호의 다른 프로젝트일 수 있다(repo/lastEdit AFTER_CUTOVER 와 같은 경계)
 */
export const isTrialRecord = (at: string, cut: { status: string; finished_at: string | null } | null): boolean =>
  cut?.status === "done" && !!cut.finished_at && at < cut.finished_at;

export const fieldLabel = (kind: string, key: string): string => BY_KIND[kind as AuditKind]?.[key] ?? COMMON[key] ?? key;

const YES = { Y: "예", N: "아니요", 1: "예", 0: "아니요" }, OK = { Y: "승인", N: "승인 안 됨" };
/** 저장된 값 → 화면에서 고르던 말. 표에 없는 값(옛 자료)은 저장된 그대로 보인다 */
const VALUE: Record<string, Record<string, string>> = {
  stopped: { 0: "사용 중", 1: "사용 중지" }, neo_auth: { 1: "허용", 0: "차단" }, no_biz: YES, common_project: { common: "예", team: "아니요" }, pay_send: YES, pay_success: YES,
  po_gbn: { Y: "있음", N: "없음" }, confirm_manager: { Y: "요청함", N: "요청 안 함" }, confirm_kuckjang: OK, confirm_admin: OK, confirm_ceo: OK,
  REQ_MANAGER: OK, REQ_KUKJANG: OK, REQ_BONBU: OK, REQ_ADMIN: OK, REQ_CEO: OK, PAY_STATUS: { Y: "승인요청", R: "반려", N: "승인요청 안 함" },
};
/** 변경 기록에 보일 값. 저장된 값은 그대로 두고 읽을 때만 바꾸므로 이미 쌓인 기록도 함께 바뀌어 보인다 */
export const valueLabel = (key: string, v: string): string => VALUE[key]?.[v.trim()] ?? v;
/** 기록 한 줄(detail)의 값을 모두 화면 말로(audit.listAudit). 되살리기·이월처럼 저장된 값이 필요한 곳은 이것을 거치지 않는다 */
export function shownDetail(detail: string | null): string | null {
  const { changes, values, ...rest } = parseDetail(detail);
  if (typeof changes !== "object" && typeof values !== "object") return detail;
  const each = <T, R>(o: Record<string, T>, f: (k: string, v: T) => R) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(k, v)]));
  const say = (k: string, v: unknown) => (typeof v === "string" ? valueLabel(k, v) : v);
  return JSON.stringify({ ...rest, ...(changes && { changes: each(changes, (k, v) => v.map((x) => say(k, x))) }), ...(values && { values: each(values, say) }) });
}

/**
 * 종류를 모를 때(저장 실패 안내 lib/action.dbMessage)의 칸 화면 이름: 공통 이름, 없으면 종류마다 처음 찾은 이름.
 * 모르는 칸이면 null — DB 칸 이름(quo_soo 같은)은 화면에 내보내지 않는다.
 */
export function anyFieldLabel(key: string): string | null {
  if (COMMON[key]) return COMMON[key];
  for (const m of Object.values(BY_KIND)) if (m?.[key]) return m[key];
  return null;
}

export type AuditDetail = { changes?: Record<string, [string, string]>; values?: Record<string, string>; note?: string };

export function parseDetail(v: string | null): AuditDetail {
  if (!v) return {};
  try {
    const d: unknown = JSON.parse(v);
    return d && typeof d === "object" ? (d as AuditDetail) : {};
  } catch {
    return {};
  }
}
