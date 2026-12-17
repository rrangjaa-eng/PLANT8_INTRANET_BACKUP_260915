/**
 * 법인카드 사용 구분 규칙 하나(K3-23). 서버(repo/cards.ts)와 고르는 칸(components/CardKind.tsx, 브라우저)이 이 파일만 본다:
 * 예전엔 고르는 칸이 목록을 따로 적어 두어, 한쪽만 고치면 화면에서 고른 값을 서버가 「구분을 다시 골라 주세요」로 막을 수 있었다.
 * DB를 읽지 않는 파일이라 브라우저에서도 쓴다.
 */
import { teamName } from "./roles";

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
