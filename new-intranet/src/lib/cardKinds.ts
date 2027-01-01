/**
 * 법인카드 사용 구분 규칙 하나. 서버(repo/cards.ts)와 고르는 칸(components/CardKind.tsx, 브라우저)이 이 파일만 본다:
 * 예전엔 고르는 칸이 목록을 따로 적어 두어, 한쪽만 고치면 화면에서 고른 값을 서버가 「구분을 다시 골라 주세요」로 막을 수 있었다.
 * DB를 읽지 않는 파일이라 브라우저에서도 쓴다.
 */
import { teamName } from "./roles";
import { eventDateOf, showDates } from "./dates";
import { won } from "./money";

/**
 * 카드 사용 내역에 함께 적는 행사명·행사일(CARD_USED.event_tit·event_date: 옛 표의 복사본, 전환 전엔 칸을 없앨 수 없다).
 * 이 값을 적는 곳(카드 사용 등록·수정, 프로젝트 저장, 가져오기의 번호 부여)은 모두 이 함수로 만든다(예전엔 세 곳이 자르는 길이·날짜 꼴을 따로 적었다).
 * 행사명 칸은 200자, 행사일 칸은 10자라 기간이면 시작일만 넣는다(옛 자료와 같은 꼴).
 */
export const cardEventOf = (p: { project_name: string | null; project_date: string | null } | null | undefined) => ({
  event_tit: (p?.project_name ?? "").slice(0, 200),
  event_date: p ? eventDateOf(p.project_date) : "",
});

/** 구분: 빈 값(옛 자료)·「행사관련 사용내역」은 행사 사용, 그 밖(야근식대(일반관리비)·접대비)은 행사 없는 일반 사용 */
export const CARD_GENERAL = ["일반관리비", "접대비"] as const;
/** 행사 사용의 화면 이름(저장 값은 "") */
export const CARD_EVENT_LABEL = "행사관련 사용내역";
/** 고르는 칸의 목록: 행사 사용 + CARD_GENERAL */
export const CARD_KINDS: readonly { value: string; label: string }[] = [
  { value: "", label: CARD_EVENT_LABEL },
  ...CARD_GENERAL.map((k) => ({ value: k, label: k })),
];
/**
 * 예전 이름(옛 인트라넷 자료에 남아 있는 값) → 지금 이름. 「야근식대(일반관리비)」는 「일반관리비」로 부른다(11-25 사용자 결정).
 * 새 인트라넷은 지금 이름만 저장한다. 옛 표에 남은 예전 이름은 전환 때 한 번 지금 이름으로 바꾼다(12-17 사용자 결정:
 * 지금 바꾸면 가져오기가 '고친 칸'으로 본다). 그때까지 읽기 규칙은 kindOf(한 건)·repo/cards.kindSql(목록) 둘뿐이고, 둘 다 이 표에서 나온다.
 */
export const KIND_ALIAS: Record<string, string> = { "야근식대(일반관리비)": "일반관리비" };
/** 저장된 구분 → 지금 이름("" = 행사 사용). 한 건 판단. 앞뒤 빈칸은 roles.teamName 과 같은 규칙으로 지운다 */
export const kindOf = (gubun: string | null | undefined) => {
  const raw = teamName(gubun);
  const g = KIND_ALIAS[raw] ?? raw;
  return (CARD_GENERAL as readonly string[]).includes(g) ? g : "";
};

/** 법인카드 사용자 칸: 직원 목록에서 고르고, 외부 사람만 이 항목을 골라 이름을 적는다 */
export const CARD_USER_ETC = "외부 사람(직접 입력)";
/** 삭제를 물을 때 어느 내역인지: 「식당 1,000원(2026.12.20) 내역을 삭제하시겠습니까?」. 법인카드 목록과 실행가 화면이 같은 글을 쓴다 */
export const cardDeleteAsk = (c: { used_reason: string | null; used_money: number | null; used_date: string | null }) =>
  `${(c.used_reason ?? "").trim() || "(업체 없음)"} ${won(c.used_money ?? 0)}원(${showDates(c.used_date)}) 내역을 삭제하시겠습니까?`;
/** 한 번에 등록할 수 있는 사용 내역 수 */
export const CARD_ITEM_MAX = 30;
const nameOf = (v: string | null | undefined) => (v ?? "").replace(/\s+/g, "");
/** 저장된 사용자 이름을 고르는 칸의 값으로: 직원이면 그 이름, 아니면 「외부 사람」과 적힌 이름(퇴사한 직원의 옛 내역도 이쪽) */
export function cardUserPick(saved: string | null | undefined, names: readonly string[]): { pick: string; typed: string } {
  const v = (saved ?? "").trim();
  if (!v) return { pick: "", typed: "" };
  const hit = names.find((n) => nameOf(n) === nameOf(v));
  return hit ? { pick: hit, typed: "" } : { pick: CARD_USER_ETC, typed: v };
}
/** 고른 값과 적은 이름 → 저장할 사용자 이름. 고르지 않았거나 목록에 없는 값이면 "". 직접 적은 이름이 직원이면 목록의 이름으로 맞춘다 */
export function cardUserName(pick: string, typed: string, names: readonly string[]): string {
  const { pick: p, typed: t } = cardUserPick(pick === CARD_USER_ETC ? typed : pick, names);
  return p !== CARD_USER_ETC ? p : pick === CARD_USER_ETC ? t : "";
}

/** 없앤 단추의 이름(2026-12-29 사용자 결정). 그 전에 이 단추로 반환된 내역은 프로젝트를 다시 고를 때까지 안내에 이 이름이 보인다 */
export const CARD_RETURN = "내 행사 아님";
