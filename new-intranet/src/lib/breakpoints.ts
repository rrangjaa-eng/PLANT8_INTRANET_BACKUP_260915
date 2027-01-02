/**
 * 화면 폭 기준(px) 한 곳. 화면 모양을 폭으로 가르는 숫자는 여기에만 둔다.
 *
 * CSS의 @media 는 변수(var)를 못 쓰므로 globals.css 는 숫자를 그대로 적는다. 대신 tests/breakpoints.test.ts 가
 * globals.css 의 모든 @media 폭 숫자가 아래 값(또는 「값 - 1」, 휴대폰은 「값 + 1」)인지, 화면 코드(.ts·.tsx)가
 * 폭 숫자를 직접 적지 않고 여기 값을 쓰는지 검사한다. 기준을 바꿀 땐 여기와 globals.css 를 같이 고친다.
 */
export const BREAKPOINTS = {
  /** 이 폭 이하는 휴대폰 모양(표 → 카드, 아래쪽 메뉴). PC 모양은 이 값 + 1부터 */
  phoneMax: 760,
  /** 등록·수정 칸 묶음(form-grid)이 두 줄로 바뀌는 폭(이하) */
  formTwoColMax: 900,
  /** 좁은 PC: 칸 여백·글자 줄임 1단계(이하). 1366 화면 125% 확대 = 1093, 1280 화면 125% = 1024 */
  narrowPcMax: 1300,
  /** 좁은 PC: 칸 여백 줄임 2단계(이하) */
  tightPcMax: 1100,
  /** PC 화면의 기본 배율. CSS 는 globals.css 의 :root { --big }. 창 폭을 이 값으로 나눈 것이 화면 안의 자리다.
   * 본문 13px × 0.985 = 12.8px: 노트북에서 왼쪽 메뉴를 펼친 채 행사명에 자리를 주려고 사용자가 고른 크기다(2027-01-02, docs/decisions.md). 메뉴를 접는 폭(railFoldBelow)과 한 벌이라 하나만 바꾸지 않는다 */
  pcZoom: 0.985,
  /** pcWideMin 미만 창에서 「크게 보기」를 켰을 때의 배율 */
  pcZoomBig: 1.17,
  /** 이 폭 이상 창에서는 배율을 pcZoomWide 로 키운다 */
  pcWideMin: 1600,
  pcZoomWide: 1.17,
  /** 이 폭 이하는 작은 창: 기본 배율을 걸지 않고(본문 13px 그대로), 직접 고르지 않은 사람의 왼쪽 메뉴를 접는다 */
  pcZoomOffMax: 1280,
  /** 이 폭 미만 PC에서는 직접 고르지 않은 사람의 왼쪽 메뉴를 접는다(2027-01-02 사용자가 pcZoom 과 함께 고른 값, docs/decisions.md). 직접 펼쳐 두면 접지 않는다 */
  railFoldBelow: 1281,
  /** 「크게 보기」를 켠 화면은 그만큼 자리가 줄어 더 넓은 창에서부터 접는다 */
  railFoldBelowBig: 1500,
} as const;

/** 휴대폰 폭인가(matchMedia 용) */
export const PHONE_QUERY = `(max-width: ${BREAKPOINTS.phoneMax}px)`;
/** PC 폭 시작(matchMedia 용 조건 조각) */
export const PC_MIN_QUERY = `(min-width: ${BREAKPOINTS.phoneMax + 1}px)`;
/** 직접 고르지 않은 사람의 왼쪽 메뉴를 접는 창(matchMedia 용): 기본 크기와 「크게 보기」. RailToggle 과 아래 스크립트가 함께 쓴다 */
export const RAIL_FOLD_QUERY = `${PC_MIN_QUERY} and (max-width: ${BREAKPOINTS.railFoldBelow - 1}px)`;
export const RAIL_FOLD_QUERY_BIG = `${PC_MIN_QUERY} and (max-width: ${BREAKPOINTS.railFoldBelowBig - 1}px)`;
/** 고른 적 없는 사람의 왼쪽 메뉴 모양. fits 는 matchMedia(q).matches */
export const railFor = (big: boolean, fits: (q: string) => boolean) => (fits(big ? RAIL_FOLD_QUERY_BIG : RAIL_FOLD_QUERY) ? "mini" : "wide");
/** .shell 바로 안에 두는 스크립트: 첫 화면을 그리기 전에 접는다. 서버는 창 폭을 모르므로, 켜진 뒤에 접으면 열 때마다 펼쳐졌다 접히며 화면이 밀린다 */
export const RAIL_FOLD_SCRIPT = `{const s=document.currentScript.parentElement;if(matchMedia(s.dataset.big?"${RAIL_FOLD_QUERY_BIG}":"${RAIL_FOLD_QUERY}").matches)s.dataset.rail="mini"}`;
