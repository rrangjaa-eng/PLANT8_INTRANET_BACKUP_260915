/**
 * 리저브(클라이언트가 쓸 행사를 정하기 전에 미리 낸 돈) 규칙. DB를 쓰지 않는다. 표는 sql/080_reserve.sql.
 *
 *   계산서 1장(app_reserve_bill) 아래에 봉투(app_reserve, PO 하나에 한 건)를 나누고, 봉투에서 나간 것은 쓴 기록(app_reserve_use)에 적는다.
 *   남은 돈 = 봉투 금액 − 쓴 기록 금액의 합. 저장하지 않고 늘 센다(JS: reserveLeft, SQL: reserveLeftSql — 두 벌은 시험으로 맞춘다).
 *   클라이언트 합계·행사별 합계도 봉투와 쓴 기록에서 매번 센다. 그래서 어느 화면의 숫자도 서로 어긋날 수 없다.
 *
 * 12-24 사용자 결정
 *   - 모든 봉투는 「지정 대기」로 들어온다. 「어느 행사에나 쓸 수 있음」은 없다. 관리팀이 행사에 지정해야 쓴다.
 *   - 봉투 한 건 = PO 하나. 섞인 계산서는 아직 모르는 몫만 봉투로 나눈다.
 *   - 1단계(전환 전)는 관리팀이 모두 적고 담당자·팀장·대표는 현황만 본다.
 *   - 메뉴는 관리팀이 시스템 설정에서 닫고 연다. 남은 돈이 0원이고 사용 예정이 없을 때만 닫힌다. 처음엔 닫힌 채로 배포한다.
 *   - 손으로 적은 예전 리저브 계산서 줄은 장부에 옮겨 적기만 한다(프로젝트 계산서 칸은 전환 때 정리).
 */
import { NATIVE_ID_START } from "./paymentTables";

export const USE_KINDS = ["사용", "돌려줌", "조정"] as const;
export type UseKind = (typeof USE_KINDS)[number];
export const USE_STATES = ["예정", "확정"] as const;
export type UseState = (typeof USE_STATES)[number];
export type ReserveUse = { kind: UseKind | string; amount: number | string; state: UseState | string };

/** 한 건에 적을 수 있는 가장 큰 금액(회계 원장 칸과 같은 한도) */
export const RESERVE_MAX = 999_999_999_999;

const n = (v: number | string | null | undefined) => Math.trunc(Number(v ?? 0)) || 0;

/** 봉투의 남은 돈. reserveLeftSql 과 같은 규칙 */
export const reserveLeft = (amount: number | string, uses: readonly ReserveUse[]) => n(amount) - uses.reduce((s, u) => s + n(u.amount), 0);

/** 행사에 지정했지만 아직 확정되지 않은 돈(사용 예정) */
export const plannedOf = (uses: readonly ReserveUse[]) => uses.filter((u) => u.kind === "사용" && u.state === "예정").reduce((s, u) => s + n(u.amount), 0);

/**
 * SQL 판 남은 돈. r: 봉투 별칭(점 없이). reserveLeft 와 같은 규칙.
 * db: 다른 DB의 표를 볼 때 그 이름(가져오기 작업)
 */
export const reserveLeftSql = (r: string, db?: string) =>
  `(${r}.amount - COALESCE((SELECT SUM(u.amount) FROM ${db ? `\`${db}\`.` : ""}app_reserve_use u WHERE u.reserve_id = ${r}.id), 0))`;

export type ReserveStatus = "지정 대기" | "남은 몫 지정 대기" | "다 씀";
/** 봉투 상태(화면 글자). 남은 돈이 있으면 늘 지정 대기다. left: 남은 돈, useCount: 쓴 기록 수 */
export const statusOf = (left: number, useCount: number): ReserveStatus => (left <= 0 ? "다 씀" : useCount ? "남은 몫 지정 대기" : "지정 대기");
export const reserveStatus = (amount: number | string, uses: readonly ReserveUse[]): ReserveStatus => statusOf(reserveLeft(amount, uses), uses.length);

/** 계산서 1장 나눔 검사: 봉투 금액 합이 계산서 금액을 넘지 않는다. 문제가 없으면 "" */
export function checkSplit(total: number, reserves: readonly number[]): string {
  const sum = reserves.reduce((s, x) => s + x, 0);
  if (sum > total)
    return `봉투 금액 합(${sum.toLocaleString("ko-KR")}원)이 계산서 금액(${total.toLocaleString("ko-KR")}원)보다 큽니다. 계산서 금액을 고치거나 봉투 금액을 줄여 주세요.`;
  return "";
}

/**
 * 쓴 기록 한 줄 검사. left: 이 기록을 더하기 전(고칠 때는 그 기록을 뺀) 남은 돈. 문제가 없으면 ""
 *   - 사용·돌려줌은 남은 돈보다 많이 적을 수 없다(남은 돈이 마이너스가 되지 않게)
 *   - 조정은 마이너스(남은 돈이 늘어남)도 받는다. 더해서 남은 돈이 마이너스가 되면 막는다
 */
export function checkUse(u: { kind: string; amount: number; proNum: number | null }, left: number): string {
  if (!(USE_KINDS as readonly string[]).includes(u.kind)) return "기록 종류를 다시 골라 주세요.";
  if (u.kind === "사용" && !u.proNum) return "사용한 행사(프로젝트)를 골라 주세요.";
  if (u.kind !== "사용" && u.proNum) return "행사는 「사용」에만 고릅니다.";
  if (!u.amount) return "금액을 적어 주세요.";
  if (u.kind !== "조정" && u.amount < 0) return "금액은 0보다 커야 합니다. 바로잡을 때는 「조정」을 고릅니다.";
  if (Math.abs(u.amount) > RESERVE_MAX) return "금액이 너무 큽니다.";
  if (left - u.amount < 0) return `남은 돈(${left.toLocaleString("ko-KR")}원)보다 많이 적을 수 없습니다.`;
  return "";
}

/** 쓴 기록을 지울 때: 남은 기록만으로 남은 돈이 0 밑이면 안 된다(늘려 준 조정을 지우는 경우). 문제가 없으면 "" */
export function checkUseRemoval(amount: number, rest: readonly ReserveUse[]): string {
  const left = reserveLeft(amount, rest);
  return left < 0 ? `이 기록을 지우면 남은 돈이 ${left.toLocaleString("ko-KR")}원이 됩니다. 다른 쓴 기록을 먼저 고쳐 주세요.` : "";
}

/** 계산서의 마지막 봉투는 따로 지우지 않는다 */
export const LAST_RESERVE = "계산서의 마지막 봉투라 따로 지울 수 없습니다. 잘못 등록한 계산서면 계산서 화면에서 계산서를 지워 주세요.";

/** 봉투 금액을 고칠 때: 이미 쓴 돈(예정 포함)보다 작게 줄일 수 없다. 문제가 없으면 "" */
export function checkAmountEdit(next: number, uses: readonly ReserveUse[]): string {
  const out = uses.reduce((s, u) => s + n(u.amount), 0);
  if (next <= 0) return "금액은 0보다 커야 합니다.";
  if (next > RESERVE_MAX) return "금액이 너무 큽니다.";
  if (next < out) return `이미 쓴 돈(예정 포함) ${out.toLocaleString("ko-KR")}원보다 작게 줄일 수 없습니다. 쓴 기록을 먼저 고쳐 주세요.`;
  return "";
}

/** 메뉴 닫기 막기(12-24 사용자 결정): 남은 돈이 있거나 사용 예정이 있으면 닫지 않는다. 닫을 수 있으면 "" */
export function closeBlock(s: { left: number; leftCount: number; planned: number; plannedCount: number }): string {
  const parts: string[] = [];
  if (s.left > 0) parts.push(`남은 돈이 있는 봉투 ${s.leftCount}건(합계 ${s.left.toLocaleString("ko-KR")}원)`);
  if (s.plannedCount > 0) parts.push(`완료 전인 사용 예정 ${s.plannedCount}건(합계 ${s.planned.toLocaleString("ko-KR")}원)`);
  if (!parts.length) return "";
  return `${parts.join("과 ")}이 남아 있어 닫을 수 없습니다. 리저브 현황에서 돌려줌·조정으로 정리하거나 사용을 확정한 뒤 닫아 주세요.`;
}

/** 메뉴가 닫혀 있을 때 쓰기를 막는 안내 (화면·서버가 같이 쓴다) */
export const RESERVE_CLOSED = "리저브 메뉴가 닫혀 있습니다. 관리팀이 「시스템 설정 → 리저브 메뉴」에서 열면 다시 쓸 수 있습니다(닫기 전 기록은 그대로 남아 있습니다).";

/**
 * 전환 전에는 예전 인트라넷에 있는 클라이언트만 고른다. 새 인트라넷에서만 만든 클라이언트는 전환 때 예전 인트라넷 자료로 바뀌며 없어진다
 * (클라이언트는 구버전 자료에 없어, 번호가 NATIVE_ID_START 아래면 예전 인트라넷 것이다. origin.ts 머리말).
 */
export const clientKeptOnCutover = (num: number) => num > 0 && num < NATIVE_ID_START;
export const CLIENT_NATIVE_WAIT =
  "새 인트라넷에서만 만든 클라이언트는 전환 때 없어지므로, 전환 전에는 리저브에 고를 수 없습니다. 예전 인트라넷에 같은 클라이언트를 등록해 15분 뒤 넘어오면 그것을 골라 주세요.";
export const PROJECT_NATIVE_WAIT =
  "새 인트라넷에서만 만든 프로젝트는 전환 때 없어지므로, 전환 전에는 리저브에 고를 수 없습니다. 예전 인트라넷의 프로젝트를 골라 주세요.";

/**
 * 리저브 장부에서 프로젝트를 가리키는 칸(나온 행사 · 사용한 행사 · 옮겨 적은 예전 리저브 계산서). 이 목록 한 곳을
 * 프로젝트 지우기 막기(repo/projects.childCounts·목록), SQL 판(rules.projectChildBlockSql), 15분 가져오기·전환 정리(syncMerge)가 같이 쓴다.
 */
/** 리저브 장부가 클라이언트(fone_client.num)를 가리키는 칸. 화면 삭제·15분 가져오기 삭제·전환 뒤 제약이 이 목록 하나를 본다 */
export const RESERVE_CLIENT_REFS = [{ table: "app_reserve_bill", col: "client_num" }] as const;

export const RESERVE_PROJECT_REFS = [
  { table: "app_reserve", col: "from_pro_num" },
  { table: "app_reserve_use", col: "pro_num" },
  { table: "app_reserve_bill", col: "moved_from" },
] as const;

/** 손으로 적은 예전 리저브 줄을 찾는 말(행사명에 이 말이 든 프로젝트). 대소문자는 가리지 않는다 */
export const RESERVE_WORDS = ["reserve", "리저브"] as const;
export const reserveWordSql = (col: string) => `(${RESERVE_WORDS.map((w) => `LOWER(COALESCE(${col}, '')) LIKE '%${w}%'`).join(" OR ")})`;
