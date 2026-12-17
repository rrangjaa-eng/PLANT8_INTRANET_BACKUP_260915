/**
 * 「예전 인트라넷 표」가 무엇인가를 정하는 한 곳(다른 분야 빈틈 C-01·C-04).
 * 가져오기(scripts/syncMerge.ts)·덤프 검사(scripts/dumpGuard.ts)·전환 직후 사진과 「전환 뒤 바뀐 것」(afterCutover.ts)·
 * 전환 대조표·설정 화면이 모두 여기 값을 쓴다. 예전에는 「app_ 로 시작하지 않으면 옛 표」, 「ci_sessions 는 빼기」, 표 한글 이름이
 * 파일마다 따로 적혀 있어 한 곳만 고치면 나머지가 어긋났다.
 *   - 새 인트라넷 표: 이름이 app_ 로 시작(대소문자 무시).
 *   - 옛 표: 그 밖의 표. 단 옛 로그인 세션(ci_sessions)은 업무 자료가 아니라 가져오지도 견주지도 않는다.
 */
export const isAppTable = (name: string) => /^app_/i.test(name);
/** 옛 표 가운데 업무 자료가 아닌 것(로그인할 때마다 바뀐다) */
export const LEGACY_SKIP: ReadonlySet<string> = new Set(["ci_sessions"]);
export const isLegacyTable = (name: string) => !isAppTable(name) && !LEGACY_SKIP.has(name);

/** 화면에 보일 옛 표 이름. 없는 표는 표 이름 그대로 보인다 */
export const LEGACY_LABEL: Record<string, string> = {
  fone_project: "프로젝트",
  QUOTATION_LINE: "견적 줄",
  QUOTATION_PAYMENT: "페이먼트",
  CARD_USED: "법인카드 사용",
  fone_member: "직원",
  fone_partners: "협력업체",
  fone_client: "클라이언트",
  fone_card: "법인카드",
  fone_team: "팀",
  REPORT_CATEGORY1: "비용 분류(대)",
  REPORT_CATEGORY2: "비용 분류(소)",
};
export const legacyLabel = (table: string) => LEGACY_LABEL[table] ?? table;

/** 전환 대조표(다른 분야 C-04)에서 합계를 내는 돈 칸과 화면 이름. 페이먼트 금액은 글자 칸("1,650,000")이라 money.sqlMoney 로 읽는다 */
export const LEGACY_MONEY: Record<string, { col: string; label: string }[]> = {
  fone_project: [{ col: "project_quotation", label: "견적가" }, { col: "invoice_price", label: "계산서 합계" }],
  QUOTATION_LINE: [{ col: "quo_expect", label: "견적 금액" }, { col: "quo_execute", label: "실행가" }],
  QUOTATION_PAYMENT: [{ col: "pay_money", label: "지급 금액" }],
  CARD_USED: [{ col: "used_money", label: "사용 금액" }],
};

/** 화면·엑셀에 값을 보이지 않는 칸(예전 인트라넷 비밀번호는 글자 그대로 저장돼 있다). 바뀌었는지만 보인다 */
export const HIDDEN_COLS: Record<string, ReadonlySet<string>> = {
  fone_member: new Set(["neo_pass"]),
  tb_admin_member: new Set(["admin_pw", "admin_pwkey"]),
};
export const isHiddenCol = (table: string, col: string) => !!HIDDEN_COLS[table]?.has(col);

/**
 * 견줄 때 보지 않는 칸(한 곳): 마지막 로그인 시각(fone_member.enter_date)은 예전·새 인트라넷 모두 로그인만 해도 바뀐다.
 * 바뀐 것만 가져오기(syncMerge)는 이 칸을 고친 줄로 보지 않고(퇴사자 삭제가 막히지 않게) 값은 새 인트라넷 것을 둔다.
 * 「전환 뒤 바뀐 것」·전환 뒤 감시(afterCutover.diffTables)도 이 칸만 다르면 바뀐 줄로 세지 않는다(로그인만으로 「예전 인트라넷 입력 있음」 경보가 나지 않게, 다른 분야 C-02).
 */
export const LOCAL_ONLY_COLS: Record<string, readonly string[]> = { fone_member: ["enter_date"] };
export const isLocalOnlyCol = (table: string, col: string) => !!LOCAL_ONLY_COLS[table]?.includes(col);
