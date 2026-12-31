import { audit } from "../audit";
import { showDate } from "../dates";
import { type Db, pool } from "../db";
import { PAYMENT_TABLES } from "../paymentTables";
import { FILE_NAMES } from "../fileLog";
import type { Member } from "../roles";
import type { Payment } from "./payments";

/**
 * 페이먼트의 변경 기록. 본 저장과 같은 트랜잭션(db)에서 적는다: 저장이 되돌려지면 기록도 남지 않고, 저장만 되고 기록이 빠지는 틈도 없다.
 * 결재 동작(승인·반려·승인요청)의 기록은 projects.logApproval 이 남긴다.
 */

/** JSON_ARRAY 로 읽은 칸(body_*): 드라이버가 배열로 풀어 주기도, 글자로 주기도 한다 */
export const parts = (v: unknown): string[] => {
  const a = typeof v === "string" ? (JSON.parse(v) as unknown) : v;
  return Array.isArray(a) ? a.map((x) => String(x ?? "").trim()) : [];
};

/** 입금 계좌 「은행 계좌번호 예금주」: 나눠 둔 값, 없으면(옛 자료) 옛 칸. 옛 칸은 45자에서 잘려, 그것만 보면 뒤쪽(예금주)이 바뀐 것을 모른다 */
export const payAccountText = (p: Pick<Payment, "body_account" | "pay_account">) => parts(p.body_account).filter(Boolean).join(" ") || p.pay_account;

/** 읽을 때 계산해 붙인 칸(지문·지금 팀장 등). 저장된 값이 아니라 기록하지 않는다. 따로 둔 표의 값은 아래에서 이름표가 있는 칸으로 적는다 */
const COMPUTED = new Set(["line_nums", "lines_gone", "leader_now", "approver_team", "see_team", "project_team", "pro_common", "due_date", "due_seen", "last_action", "round", "body_lines", ...PAYMENT_TABLES.flatMap((t) => (t.body ? [t.body.as] : []))]);

/** 변경 기록에 적을 페이먼트 내용: 저장된 칸만. 칸 이름은 모두 auditLabels 에 있다(tests/multi-user-queue.test.ts) */
export function payRecord(p: Payment): Record<string, unknown> {
  const [supply = "", taxAmount = ""] = parts(p.body_amount);
  return {
    ...Object.fromEntries(Object.entries(p).filter(([k]) => !COMPUTED.has(k))),
    pay_account: payAccountText(p), // 적을 때 끝 4자리만 남긴다(audit.isAccountKey)
    pay_supply: supply, pay_tax_amount: taxAmount, pay_date_reason: parts(p.body_reason)[0] ?? "", pay_due: showDate(p.due_date),
  };
}

type Named = Pick<Payment, "num" | "pro_num" | "com_name">;
const entryOf = (p: Named, projectName?: string | null) =>
  ({ kind: "payment" as const, num: p.num, pro: p.pro_num, title: [`P.NO ${p.num}`, p.com_name ?? "", ...(projectName ? [projectName] : [])].join(" · ") });

/** 추가(before 없음)·수정·삭제(after 없음). files: 등록하며 함께 붙인, 또는 삭제하며 함께 떨어진 증빙의 이름 */
export const auditPayment = (me: Member, before: Payment | undefined, after: Payment | undefined, db: Db, projectName?: string | null, files?: string) =>
  audit(me, {
    ...entryOf((after ?? before)!, projectName), action: !before ? "추가" : after ? "수정" : "삭제",
    ...(before ? { before: { ...payRecord(before), ...(files ? { [FILE_NAMES]: files } : {}) } } : {}), ...(after ? { after: { ...payRecord(after), ...(files && !before ? { [FILE_NAMES]: files } : {}) } } : {}),
  }, db);

/**
 * 지급예정일을 바꾼 기록. 저장·관리팀 승인·반려가 모두 이 모양으로 적고, paymentSigns.dueChanges 가 이것을 읽는다.
 * note: 날짜만 따로 저장한 것이 아니라 결재에 딸려 바뀐 때(승인하며 적음, 반려·요청 취소로 지움). lastEdit 는 이 메모가 있으면 「마지막 저장」으로 세지 않는다
 */
export const auditDue = (me: Member, p: Named, before: string, after: string, db: Db = pool(), note?: string) =>
  audit(me, { ...entryOf(p), action: "수정", before: { pay_due: showDate(before) }, after: { pay_due: showDate(after) }, note }, db);
/** 관리팀 승인과 함께 적은 날짜의 메모. 2026-12-29 전 기록은 끝말이 달라, 읽을 때는 앞머리로 견준다(dueByApproval) */
const BY_APPROVAL = "관리팀 승인과 함께 ";
export const DUE_WITH_APPROVAL = `${BY_APPROVAL}입력`;
export const dueByApproval = (note: string) => note.startsWith(BY_APPROVAL);
