/**
 * 「예전 인트라넷 표」가 무엇인가를 정하는 한 곳.
 * 가져오기(scripts/syncMerge.ts)·덤프 검사(scripts/dumpGuard.ts)·전환 직후 사진과 「전환 뒤 바뀐 것」(afterCutover.ts)·
 * 전환 대조표·설정 화면이 모두 여기 값을 쓴다. 예전에는 「app_ 로 시작하지 않으면 옛 표」, 「ci_sessions 는 빼기」, 표 한글 이름이
 * 파일마다 따로 적혀 있어 한 곳만 고치면 나머지가 어긋났다.
 *   - 새 인트라넷 표: 이름이 app_ 로 시작(대소문자 무시).
 *   - 옛 표: 그 밖의 표. 단 옛 로그인 세션(ci_sessions)은 업무 자료가 아니라 가져오지도 견주지도 않는다.
 */
import type { AuditKind } from "./audit";
import { fieldLabel } from "./auditLabels";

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

/**
 * 예전 인트라넷이 글자를 바꿔 저장하는 기호. 예전 화면은 입력을 CodeIgniter xss_clean(post(..., TRUE))에 거쳐 저장해
 * 「-->」를 「--&gt;」, 「<!--」를 「&lt;!--」처럼 적는다(예: 「정산 비용 ------&gt; 차액」). 예전 화면은 HTML로 보여 「>」로 보였지만,
 * 새 인트라넷은 글자 그대로 보여 「&gt;」가 보였다. xss_clean 이 만드는 것은 이 둘뿐이라 이 둘만 원래 글자로 되돌린다.
 */
export const OLD_ENTITIES: readonly [string, string][] = [["&lt;", "<"], ["&gt;", ">"]];
/** 기호를 되돌리는 표: 새 인트라넷이 화면에 보이는 업무 표(LEGACY_LABEL)만. 홈페이지 게시판(board_*)은 HTML 글이라 건드리지 않는다 */
export const ENTITY_TABLES: readonly string[] = Object.keys(LEGACY_LABEL);
/** 예전 인트라넷 글자 하나를 원래 글자로(가져오기의 SQL 판 decodeOldEntities 와 같은 답) */
export const decodeOldText = (v: string) => OLD_ENTITIES.reduce((s, [from, to]) => s.split(from).join(to), v);

/** 옛 표가 변경 기록의 어떤 종류와 같은 자료인가. 칸 한글 이름은 변경 기록(auditLabels.fieldLabel)과 한 곳에서 쓴다 */
const LEGACY_KIND: Record<string, AuditKind> = {
  fone_project: "project", QUOTATION_LINE: "line", QUOTATION_PAYMENT: "payment", CARD_USED: "card", fone_member: "member",
  fone_partners: "partner", fone_client: "client", fone_card: "cardMaster", REPORT_CATEGORY1: "category", REPORT_CATEGORY2: "category",
};
/** 「전환 뒤 바뀐 것」 화면·엑셀에 보일 칸 이름(엑셀에 pay_money 같은 DB 이름이 그대로 나갔다). 이름이 없는 칸은 DB 이름 그대로 */
export const legacyColLabel = (table: string, col: string) => {
  const k = LEGACY_KIND[table];
  return k ? fieldLabel(k, col) : col;
};

/** 전환 대조표에서 합계를 내는 돈 칸과 화면 이름. 페이먼트 금액은 글자 칸("1,650,000")이라 money.sqlMoney 로 읽는다 */
export const LEGACY_MONEY: Record<string, { col: string; label: string }[]> = {
  fone_project: [{ col: "project_quotation", label: "견적가" }, { col: "invoice_price", label: "계산서 합계" }],
  QUOTATION_LINE: [{ col: "quo_expect", label: "견적 금액" }, { col: "quo_execute", label: "실행가" }],
  QUOTATION_PAYMENT: [{ col: "pay_money", label: "지급 금액" }],
  CARD_USED: [{ col: "used_money", label: "사용 금액" }],
};

/** 화면·엑셀에서 금액으로 보이는 칸(쉼표 표기): 위 합계 칸과 줄의 단가·매출이익 */
export const LEGACY_MONEY_COLS: Record<string, ReadonlySet<string>> = Object.fromEntries(
  Object.entries({ ...LEGACY_MONEY, QUOTATION_LINE: [...LEGACY_MONEY.QUOTATION_LINE, { col: "quo_price" }, { col: "quo_benefit" }] }).map(([t, cols]) => [t, new Set(cols.map((c) => c.col))]),
);
export const isMoneyCol = (table: string, col: string) => !!LEGACY_MONEY_COLS[table]?.has(col);

/** 화면·엑셀에 값을 보이지 않는 칸(예전 인트라넷 비밀번호는 글자 그대로 저장돼 있다). 바뀌었는지만 보인다 */
export const HIDDEN_COLS: Record<string, ReadonlySet<string>> = {
  fone_member: new Set(["neo_pass"]),
  tb_admin_member: new Set(["admin_pw", "admin_pwkey"]),
};
export const isHiddenCol = (table: string, col: string) => !!HIDDEN_COLS[table]?.has(col);

/**
 * 견줄 때 보지 않는 칸(한 곳): 마지막 로그인 시각(fone_member.enter_date)은 예전·새 인트라넷 모두 로그인만 해도 바뀐다.
 * 바뀐 것만 가져오기(syncMerge)는 이 칸을 고친 줄로 보지 않고(퇴사자 삭제가 막히지 않게) 값은 새 인트라넷 것을 둔다.
 * 「전환 뒤 바뀐 것」·전환 뒤 감시(afterCutover.diffTables)도 이 칸만 다르면 바뀐 줄로 세지 않는다(로그인만으로 「예전 인트라넷 입력 있음」 경보가 나지 않게).
 */
export const LOCAL_ONLY_COLS: Record<string, readonly string[]> = { fone_member: ["enter_date"] };
export const isLocalOnlyCol = (table: string, col: string) => !!LOCAL_ONLY_COLS[table]?.includes(col);
