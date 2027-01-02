/** 페이먼트 목록 「엑셀로 받기」: 화면과 같은 검색 조건·차례로, 이체에 쓰는 칸과 결재 상태·계좌 표시(화면과 같은 payMarks)만. 계좌번호가 모두 들어 있어 관리팀·대표만 받고, 받을 때마다 「열람」으로 남긴다 */
import { requireMgmt } from "@/lib/session";
import { auditView } from "@/lib/audit";
import { shownAccount } from "@/lib/bankAccount";
import { snapshot } from "@/lib/db";
import { LIST_ALL, listReply, moneyOf, NOT_LOGGED, queryOf, textOf } from "@/lib/listFile";
import { paymentQuery } from "@/lib/listQuery";
import { cases } from "@/lib/money";
import { shownName } from "@/lib/projectCode";
import { ACCOUNT_DIFF } from "@/components/AccountDiff";
import { paymentAccount } from "@/lib/repo/accounts";
import { payMarks, SIGN } from "@/lib/repo/paymentSigns";
import { paymentStageText } from "@/lib/rules";
import { getPayments, listPayments, PAYMENT_SORT, type Payment } from "@/lib/repo/payments";
import { parseSort } from "@/lib/sort";
import type { XlsxCol } from "@/lib/xlsx";

export const dynamic = "force-dynamic";
const COLS: XlsxCol[] = [
  { name: "P.NO", kind: "c" }, { name: "업체", kind: "l" }, { name: "은행", kind: "c" }, { name: "계좌번호", kind: "c" }, { name: "예금주", kind: "c" }, { name: "지급 금액", kind: "money" },
  { name: "지급예정일", kind: "c" }, { name: "행사명", kind: "l" }, { name: "결재 상태", kind: "c" }, { name: "계좌 확인", kind: "c" },
];
/** 계좌를 한 번에 읽는 건수 */
const STEP = 500;

export async function GET(req: Request) {
  const me = await requireMgmt();
  const q = queryOf(req);
  const rows = await snapshot(async (c) => {
    const { list } = await listPayments(paymentQuery(q).f, me, 0, LIST_ALL, parseSort(q, PAYMENT_SORT));
    // 목록의 줄에는 계좌가 일부만 들어 있다(승인·삭제 단추가 있는 줄): 요청서와 같은 값으로 따로 읽는다
    const full = new Map<number, Payment>(), marks = new Map<number, string>();
    for (let i = 0; i < list.length; i += STEP) {
      const part = list.slice(i, i + STEP);
      for (const p of await getPayments(part.map((x) => x.num), c)) full.set(p.num, p);
      const { accDiff, signs } = await payMarks(me, part);
      for (const { num } of part) { const d = accDiff.get(num); marks.set(num, [d && ACCOUNT_DIFF[d].label, signs.get(num)?.includes(SIGN.account) && SIGN.account].filter(Boolean).join(", ")); }
    }
    return list.map((p) => {
      const a = shownAccount(paymentAccount(full.get(p.num) ?? p));
      return [Number(p.num), textOf(p.com_name), textOf(a.bank), textOf(a.account), textOf(a.holder), moneyOf(p.pay_money), textOf(p.due_date?.replaceAll("-", ".")), textOf(shownName(p.project_name)), paymentStageText(p), marks.get(p.num) || null];
    });
  });
  // 계좌번호를 파일로 가져간 것은 받을 때마다 적고, 적지 못했으면 내주지 않는다
  return listReply(req, "페이먼트", COLS, rows, { before: async () =>
    (await auditView(me, { kind: "payment", title: "페이먼트 목록", note: `엑셀로 받기 ${cases(rows.length)}`, each: true })) ? null : NOT_LOGGED });
}
