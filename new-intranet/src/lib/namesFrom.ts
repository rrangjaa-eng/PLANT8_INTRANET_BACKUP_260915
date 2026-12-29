/** 목록 위 검색의 업체 칸이 추천을 받아 오는 곳. 칸은 data-list={namesList("payments")}, 화면에는 <PartnerNames from="payments" /> */
export const NAMES_FROM = ["payments", "projects", "cards", "partners"] as const;
export type NamesFrom = (typeof NAMES_FROM)[number];
export const isNamesFrom = (v: string | null): v is NamesFrom => (NAMES_FROM as readonly string[]).includes(v ?? "");
export const namesList = (from: NamesFrom) => `names-${from}`;
/** 추천은 한 번에 이만큼만 받는다: 업체가 늘어도 목록 화면이 무거워지지 않는다 */
export const NAMES_SHOWN = 30;
