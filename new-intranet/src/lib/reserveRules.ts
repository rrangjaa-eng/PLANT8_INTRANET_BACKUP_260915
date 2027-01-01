/**
 * 리저브(클라이언트가 쓸 프로젝트를 정하기 전에 미리 낸 돈) 규칙. DB를 쓰지 않는다. 표는 sql/080_reserve.sql.
 *
 *   계산서 1장(app_reserve_bill) 아래에 PO별 리저브(app_reserve, PO 하나에 한 건)를 나누고, PO별 리저브에서 나간 것은 사용 내역(app_reserve_use)에 적는다.
 *   잔액 = 배정액 − 사용 내역 금액의 합. 저장하지 않고 늘 센다(JS: reserveLeft, SQL: reserveLeftSql — 두 벌은 시험으로 맞춘다).
 *   클라이언트 합계·프로젝트별 합계도 PO별 리저브와 사용 내역에서 매번 센다. 그래서 어느 화면의 숫자도 서로 어긋날 수 없다.
 *
 * 12-24 사용자 결정
 *   - 모든 PO별 리저브는 「지정 대기」로 들어온다. 「어느 프로젝트에나 쓸 수 있음」은 없다. 관리팀이 프로젝트에 지정해야 쓴다.
 *   - PO별 리저브 한 건 = PO 하나. 섞인 계산서는 아직 모르는 몫만 PO별 리저브로 나눈다.
 *   - 등록·지정·환불은 관리팀이 하고 담당자·팀장·대표는 조회한다(12-31 결정: 2단계에도 같다).
 *   - 메뉴는 관리팀이 시스템 설정에서 닫고 연다. 잔액이 0원이고 사용 예정이 없을 때만 닫힌다. 처음엔 닫힌 채로 배포한다.
 *   - 기존 수기 입력분(예전 리저브 계산서 줄)은 장부에 이관만 한다(전환 뒤 「이관」을 저장하면 그 항목이 프로젝트 계산서 칸에서 함께 빠진다).
 *
 * 2단계(12-31 사용자 결정, 전환이 끝나야 켜진다: cutover.cutoverDone · SQL 은 reserveUsedSql 의 app_cutover)
 *   - 사용 내역은 그 프로젝트의 계산서 합계에 들어간다(invoices.billedTotalOf·billedTotalSql). 프로젝트 계산서 칸에 따로 적지 않는다.
 *   - 예정·확정은 프로젝트의 대표 완료 승인 하나로 정한다: 승인하면 확정, 승인을 취소하면 예정(repo/reserve.settleUses). 사람이 바꾸는 단추는 없다.
 *   - 확정된 사용 내역은 삭제하지 못하고 관리팀이 사유를 적어 금액만 정정한다(repo/reserve.fixUse).
 *   - 전환 전에는 모두 1단계 그대로다(관리팀이 예정·확정을 직접 바꾸고, 매출은 프로젝트 계산서 칸만 센다).
 */
import { won } from "./money";

export const USE_KINDS = ["사용", "환불", "조정"] as const;
export type UseKind = (typeof USE_KINDS)[number];
export const USE_STATES = ["예정", "확정"] as const;
export type UseState = (typeof USE_STATES)[number];
export type ReserveUse = { kind: UseKind | string; amount: number | string; state: UseState | string };

/** 한 건에 적을 수 있는 가장 큰 금액(회계 원장 칸과 같은 한도) */
export const RESERVE_MAX = 999_999_999_999;

const n = (v: number | string | null | undefined) => Math.trunc(Number(v ?? 0)) || 0;

/** PO별 리저브의 잔액. reserveLeftSql 과 같은 규칙 */
export const reserveLeft = (amount: number | string, uses: readonly ReserveUse[]) => n(amount) - uses.reduce((s, u) => s + n(u.amount), 0);

/** 프로젝트에 지정했지만 아직 확정되지 않은 돈(사용 예정) */
export const plannedOf = (uses: readonly ReserveUse[]) => uses.filter((u) => u.kind === "사용" && u.state === "예정").reduce((s, u) => s + n(u.amount), 0);

/**
 * SQL 판 잔액. r: PO별 리저브 별칭(점 없이). reserveLeft 와 같은 규칙.
 * db: 다른 DB의 표를 볼 때 그 이름(가져오기 작업)
 */
export const reserveLeftSql = (r: string, db?: string) =>
  `(${r}.amount - COALESCE((SELECT SUM(u.amount) FROM ${db ? `\`${db}\`.` : ""}app_reserve_use u WHERE u.reserve_id = ${r}.id), 0))`;

/**
 * SQL: 프로젝트에 쓴 리저브(사용 내역의 합). 전환이 끝나기 전에는 늘 0이다. a: 프로젝트 별칭과 점(예: "p."). state: 그 상태만(없으면 예정·확정 모두)
 */
export const reserveUsedSql = (a: string, state?: UseState) =>
  `(SELECT COALESCE(SUM(ru.amount), 0) FROM app_reserve_use ru JOIN app_cutover rc ON rc.id = 1 AND rc.status = 'done' WHERE ru.kind = '사용' AND ru.pro_num = ${a}pro_num${state ? ` AND ru.state = '${state}'` : ""})`;

/**
 * 같은 계산서를 두 번 등록하지 않게 하는 확인(전환 뒤). 계산서에는 고유 번호가 없어 시스템은 같은 계산서인지 알 수 없다.
 * 예전엔 발행일·금액이 같은 것으로 짐작해 막아, 금액이 다른 같은 계산서는 지나가고 우연히 같은 다른 계산서는 막혔다(12-31 검토).
 * 그래서 짐작하지 않고 관련된 계산서를 모두 보여 관리팀이 표시한다. 직접 등록·이관·전환·계산서 수정이 모두 이 규칙 하나를 화면(SameBills)과 저장(repo/reserve.askSame)에서 같이 쓴다.
 */
export type SameBill = {
  id: number; client_num: number; client_code: string; client: string; date: string; total: number;
  reserves: { po: string; amount: number }[];
  /** 이 계산서가 나온 프로젝트(이관 원본·발생 프로젝트) */
  pros: number[];
  /** 어디서 등록했나(화면 글자) */
  from: string;
};
/** 등록하려는 계산서. 클라이언트는 번호(리저브 화면)나 아이디(프로젝트 화면)로 온다. pros: 이관 원본·발생 프로젝트 */
export type SameAt = { client_num?: number; client_code?: string; date: string; pros: (number | null)[] };
const code = (x?: string) => (x ?? "").trim().toLowerCase();
/** 관리팀이 확인할 계산서: 클라이언트와 발행일이 같거나, 같은 프로젝트에서 나온 것. was: 계산서를 고칠 때 고치기 전의 값(그때도 관련 있던 것은 다시 묻지 않는다), self: 그 계산서 */
export function sameBills(list: readonly SameBill[], at: SameAt, was?: SameAt, self?: number): SameBill[] {
  const hit = (b: SameBill, x: SameAt) =>
    (!!x.date && b.date === x.date && (x.client_num ? b.client_num === x.client_num : !!code(x.client_code) && code(b.client_code) === code(x.client_code))) || b.pros.some((p) => x.pros.includes(p));
  return list.filter((b) => b.id !== self && hit(b, at) && !(was && hit(b, was)));
}
const markOf = (b: SameBill) => `${b.id}:${b.client_num}:${b.date}:${b.total}:${b.reserves.map((r) => r.amount).join("+")}`;
/** 표시한 칸이 보내는 값: 본 계산서들. 그 뒤 새로 생기거나 금액이 바뀐 것은 여기 없어 다시 묻는다 */
export const sameMark = (hits: readonly SameBill[]) => hits.map(markOf).join("|");
export const sameLeft = (hits: readonly SameBill[], ok: string) => hits.filter((b) => !ok.split("|").includes(markOf(b)));
export const SAME_OK = "same_ok";
/** 체크 칸의 이름. 전환은 같은 계산서의 다른 금액일 수도 있어 「다른 계산서」라고 묻지 않는다 */
export const SAME_LABEL = { bill: "다른 계산서임", cut: "등록되지 않은 금액임" } as const;
export const SAME_ASK = `이미 등록된 리저브 계산서가 있어 저장하지 않았습니다. 목록을 확인하고, 같은 금액이 아니면 「${SAME_LABEL.bill}」이나 「${SAME_LABEL.cut}」을 체크한 뒤 다시 저장해 주세요.`;
export const CUT_MANUAL = "예전에 리저브를 입력하던 프로젝트의 계산서는 「리저브」의 「기존 수기 입력분」에서 이관해 주세요.";

/** 확정된 사용 내역을 지우려 할 때 */
export const USE_SETTLED = "대표가 완료 승인한 프로젝트의 사용 내역이라 삭제할 수 없습니다. 금액은 「금액 정정」으로 바꾸고, 프로젝트를 잘못 지정했으면 대표가 승인을 취소한 뒤 삭제해 주세요.";

/**
 * 이관 상태(「기존 수기 입력분」 탭): 예전 리저브 프로젝트의 계산서 줄이 장부로 옮겨졌는가. noted: 이관한 계산서 합계, count: 이관한 계산서 수, sum: 지금 프로젝트 계산서 칸의 합계
 * 전환 뒤에는 「이관」이 항목을 프로젝트에서 함께 빼므로 남은 항목(left)이 있는지만 본다. fix: 이관하기 전에 계산서 항목부터 고쳐야 하는 것(repo/reserve.needsFix). 전환 전에는 프로젝트를 건드리지 않아 금액으로 견준다(1단계 그대로).
 */
export type MoveState = "이관할 항목 없음" | "계산서 수정 필요" | "일부 미이관" | "미이관" | "이관 완료" | "금액 다름";
export const moveStateOf = (o: { noted: number; count: number; sum: number; left: boolean; fix: boolean; after: boolean }): MoveState =>
  !o.after ? (o.count === 0 ? "미이관" : o.noted === o.sum ? "이관 완료" : "금액 다름") : o.fix ? "계산서 수정 필요" : o.left ? (o.count ? "일부 미이관" : "미이관") : o.count ? "이관 완료" : "이관할 항목 없음";

/** 「이관」 화면의 주소: 프로젝트와 이관할 항목의 지문(repo/reserve.moveGroups). 전환 전에는 프로젝트만 */
export const moveUrl = (pro: number | null, mark?: string) => `/reserve/new?moved=${pro ?? ""}${mark ? `&line=${mark}` : ""}`;
export const MOVE_CHANGED = "이관할 계산서 항목이 그사이 바뀌었거나 이미 이관되었습니다. 저장하지 않았습니다. 「기존 수기 입력분」에서 다시 「이관」을 눌러 주세요.";
export const MOVE_FIX = "취소 계산서가 있거나 계산서 항목을 읽을 수 없어 이관할 수 없습니다. 「계산서 수정」에서 계산서 항목을 먼저 정리해 주세요.";
export const MOVE_ONLY = "이관 원본 프로젝트에 계산서 항목이 남아 있습니다. 「기존 수기 입력분」의 「이관」으로 등록하거나, 「계산서 수정」이 표시되면 계산서 항목을 먼저 정리해 주세요.";

export type ReserveStatus = "지정 대기" | "잔액 지정 대기" | "소진";
/** PO별 리저브 상태(화면 글자). 잔액이 있으면 늘 지정 대기다. left: 잔액, useCount: 사용 내역 수 */
export const statusOf = (left: number, useCount: number): ReserveStatus => (left <= 0 ? "소진" : useCount ? "잔액 지정 대기" : "지정 대기");
export const reserveStatus = (amount: number | string, uses: readonly ReserveUse[]): ReserveStatus => statusOf(reserveLeft(amount, uses), uses.length);

/** 계산서 1장 나눔 검사: 배정액 합이 계산서 금액을 넘지 않는다. 문제가 없으면 "" */
export function checkSplit(total: number, reserves: readonly number[]): string {
  const sum = reserves.reduce((s, x) => s + x, 0);
  if (sum > total)
    return `배정액 합(${sum.toLocaleString("ko-KR")}원)이 계산서 금액(${total.toLocaleString("ko-KR")}원)보다 큽니다. 계산서 금액을 수정하거나 배정액을 줄여 주세요.`;
  return "";
}

/**
 * 사용 내역 한 줄 검사. left: 이 기록을 더하기 전(고칠 때는 그 기록을 뺀) 잔액. 문제가 없으면 ""
 *   - 사용·환불은 잔액보다 많이 적을 수 없다(잔액이 마이너스가 되지 않게)
 *   - 조정은 마이너스(잔액이 늘어남)도 받는다. 더해서 잔액이 마이너스가 되면 막는다
 */
export function checkUse(u: { kind: string; amount: number; proNum: number | null }, left: number): string {
  if (!(USE_KINDS as readonly string[]).includes(u.kind)) return "종류를 다시 선택해 주세요.";
  if (u.kind === "사용" && !u.proNum) return "사용 프로젝트를 선택해 주세요.";
  if (u.kind !== "사용" && u.proNum) return "프로젝트는 「사용」에만 선택합니다.";
  if (!u.amount) return "금액을 입력해 주세요.";
  if (u.kind !== "조정" && u.amount < 0) return "금액은 0보다 커야 합니다. 정정할 때는 「조정」을 선택합니다.";
  if (Math.abs(u.amount) > RESERVE_MAX) return "금액이 너무 큽니다.";
  if (left - u.amount < 0) return `잔액(${left.toLocaleString("ko-KR")}원)보다 많이 등록할 수 없습니다.`;
  return "";
}

/** 사용 내역을 지울 때: 남은 기록만으로 잔액이 0 밑이면 안 된다(늘려 준 조정을 지우는 경우). 문제가 없으면 "" */
export function checkUseRemoval(amount: number, rest: readonly ReserveUse[]): string {
  const left = reserveLeft(amount, rest);
  return left < 0 ? `이 내역을 삭제하면 잔액이 ${left.toLocaleString("ko-KR")}원이 됩니다. 다른 사용 내역을 먼저 수정해 주세요.` : "";
}

/** 사용 내역을 지우면 잔액이 어떻게 되는가(확인 글과 결과 글이 같이 쓴다). 늘려 준 조정(마이너스)을 지우면 줄어든다 */
export const removalEffect = (amount: number) => (amount < 0 ? { will: "줄어듭니다", done: "줄었습니다" } : { will: "늘어납니다", done: "늘었습니다" });

/** 화면을 연 뒤 등록할 대상(PO별 리저브·계산서)이 다른 것으로 바뀌었을 때 */
export const TARGET_CHANGED = "이 화면을 연 뒤에 이 리저브의 PO 번호나 클라이언트가 바뀌었습니다. 그래서 아직 등록하지 않았습니다. 바뀐 내용을 확인하고, 맞으면 한 번 더 등록해 주세요.";
export const BILL_CHANGED = "이 화면을 연 뒤에 이 계산서의 클라이언트나 발행일이 바뀌었습니다. 그래서 아직 등록하지 않았습니다. 바뀐 내용을 확인하고, 맞으면 한 번 더 등록해 주세요.";
/** 이미 지워진 화면 주소로 왔을 때(목록으로 보내며 알린다) */
export const RESERVE_GONE = "삭제되었거나 없는 PO별 리저브입니다.";
export const BILL_GONE = "삭제되었거나 없는 리저브 계산서입니다.";

/** 계산서의 마지막 PO별 리저브는 따로 지우지 않는다 */
export const LAST_RESERVE = "계산서의 마지막 PO별 리저브라 따로 삭제할 수 없습니다. 잘못 등록한 계산서면 계산서 화면에서 계산서를 삭제해 주세요.";

/** 배정액을 고칠 때: 이미 사용액(예정 포함)보다 작게 줄일 수 없다. 문제가 없으면 "" */
export function checkAmountEdit(next: number, uses: readonly ReserveUse[]): string {
  const out = uses.reduce((s, u) => s + n(u.amount), 0);
  if (next <= 0) return "금액은 0보다 커야 합니다.";
  if (next > RESERVE_MAX) return "금액이 너무 큽니다.";
  if (next < out) return `이미 사용액(예정 포함) ${out.toLocaleString("ko-KR")}원보다 작게 줄일 수 없습니다. 사용 내역을 먼저 수정해 주세요.`;
  return "";
}

/** 메뉴 닫기 막기(12-24 사용자 결정): 잔액이 있거나 사용 예정이 있으면 닫지 않는다. 닫을 수 있으면 "". after: 전환이 끝났는가(그때부터 확정은 대표 완료 승인이 한다) */
export function closeBlock(s: { left: number; leftCount: number; planned: number; plannedCount: number }, after: boolean): string {
  const parts: string[] = [];
  if (s.left > 0) parts.push(`잔액이 있는 PO별 리저브 ${s.leftCount}건(합계 ${s.left.toLocaleString("ko-KR")}원)`);
  if (s.plannedCount > 0) parts.push(`완료 전인 사용 예정 ${s.plannedCount}건(합계 ${s.planned.toLocaleString("ko-KR")}원)`);
  if (!parts.length) return "";
  return `${parts.join("과 ")}이 남아 있어 닫을 수 없습니다. ${after ? "잔액은 「리저브」에서 환불·조정으로 정리하고, 사용 예정은 그 프로젝트가 완료 승인된 뒤에" : "「리저브」에서 환불·조정으로 정리하거나 사용을 확정한 뒤"} 닫아 주세요.`;
}

/** 메뉴가 닫혀 있을 때 쓰기를 막는 안내 (화면·서버가 같이 쓴다) */
export const RESERVE_CLOSED = "리저브 메뉴가 닫혀 있습니다. 관리팀이 「시스템 설정 → 리저브 메뉴」에서 열면 다시 사용할 수 있습니다(닫기 전 기록은 그대로 남아 있습니다).";

/** 리저브 장부가 클라이언트(fone_client.num)를 가리키는 칸. 화면 삭제·15분 가져오기 삭제·전환 뒤 제약이 이 목록 하나를 본다 */
export const RESERVE_CLIENT_REFS = [{ table: "app_reserve_bill", col: "client_num" }] as const;

/**
 * 리저브 장부에서 프로젝트를 가리키는 칸(발생 프로젝트 · 사용 프로젝트 · 이관한 예전 리저브 계산서). 이 목록 한 곳을
 * 프로젝트 지우기 막기(repo/projects.childCounts·목록), SQL 판(rules.projectChildBlockSql), 15분 가져오기(syncMerge), 전환 뒤 제약(constraints)이 같이 쓴다.
 */
export const RESERVE_PROJECT_REFS = [
  { table: "app_reserve", col: "from_pro_num" },
  { table: "app_reserve_use", col: "pro_num" },
  { table: "app_reserve_bill", col: "moved_from" },
] as const;

/** 기존 수기 입력분을 찾는 말(행사명에 이 말이 든 프로젝트). 대소문자는 가리지 않는다 */
export const RESERVE_WORDS = ["reserve", "리저브"] as const;
export const reserveWordSql = (col: string) => `(${RESERVE_WORDS.map((w) => `LOWER(COALESCE(${col}, '')) LIKE '%${w}%'`).join(" OR ")})`;

/* ───── 저장 전에 한 번 확인할 것 ───── */

/** 클라이언트. code: 아이디(fone_client.partner_id, 프로젝트의 client 칸). 지워졌거나 모르면 "" */
export type Party = { code: string; name: string };
/** 아이디를 둘 다 알고 서로 다를 때만 다른 클라이언트로 본다: 이름은 표기가 갈려 같은 곳도 다르게 적혀 있다 */
export const otherClient = (a: Party | undefined, b: Party | undefined): boolean => !!code(a?.code) && !!code(b?.code) && code(a?.code) !== code(b?.code);
/** 다른 클라이언트의 프로젝트를 이을 때 묻는 말(막지는 않는다: 대행사를 거치는 경우가 있다). 물을 것이 없으면 "" */
export function clientAsk(from: Party | undefined, to: Party | undefined): string {
  if (!from || !to || !otherClient(from, to)) return "";
  const say = (p: Party) => (!p.name || from.name === to.name ? `${p.name}(${p.code})` : p.name);
  return `클라이언트가 다릅니다: ${say(from)} → ${say(to)}`;
}
/** 대표가 이미 완료 승인한 프로젝트(전환 뒤). head: 프로젝트 이름과 매출 연도, billed: 지금 계산서 합계 */
export type DoneProject = { head: string; billed: number };
/** 완료 승인된 프로젝트에 사용을 등록하면 바로 확정되어 매출이 바뀌고 삭제할 수 없다: 「금액 정정」처럼 바뀌는 금액을 보이고 묻는다 */
export const doneAsk = (p: DoneProject | undefined, amount: number): string =>
  p ? `${p.head}\n계산서 합계 ${won(p.billed)}원 → ${won(p.billed + amount)}원 (+${won(amount)}원)\n대표가 완료 승인한 프로젝트라 바로 확정되고, 등록하면 삭제할 수 없습니다.` : "";
/** 화면을 연 뒤에 승인되어 위 확인을 거치지 않은 등록 */
export const DONE_ASK = "이 화면을 연 뒤에 대표가 이 프로젝트를 완료 승인했습니다. 등록하면 바로 확정되고 삭제할 수 없어 아직 등록하지 않았습니다. 내용을 확인하고, 맞으면 한 번 더 등록해 주세요.";
/** 같은 클라이언트인가(아이디를 모르면 아니다) */
export const sameClient = (a: Party | undefined, clientCode: string): boolean => !!code(clientCode) && code(a?.code) === code(clientCode);
/** 고르는 프로젝트 목록: 이 클라이언트의 것을 맨 위에 둔다(그 안의 차례는 그대로) */
export function clientFirst<T extends { client: Party }>(list: readonly T[], clientCode: string): T[] {
  return [...list.filter((p) => sameClient(p.client, clientCode)), ...list.filter((p) => !sameClient(p.client, clientCode))];
}
