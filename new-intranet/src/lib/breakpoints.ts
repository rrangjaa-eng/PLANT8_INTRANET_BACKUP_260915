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
  /** 이 폭 미만 PC에서는 프로젝트 목록 승인 4칸 대신 「결재 차례」 한 칸(접힌 메뉴로 「삭제」까지 모든 칸이 다 들어가는 가장 좁은 폭) */
  stepOneBelow: 1280,
  /** 이 폭 미만 PC에서는 직접 고르지 않은 사람의 왼쪽 메뉴를 접는다(펼친 메뉴로 프로젝트 목록의 모든 칸이 다 들어가는 가장 좁은 폭). 직접 펼쳐 두면 접지 않고 승인을 한 칸으로 보인다 */
  railFoldBelow: 1440,
} as const;

/** 휴대폰 폭인가(matchMedia 용) */
export const PHONE_QUERY = `(max-width: ${BREAKPOINTS.phoneMax}px)`;
/** PC 폭 시작(matchMedia 용 조건 조각) */
export const PC_MIN_QUERY = `(min-width: ${BREAKPOINTS.phoneMax + 1}px)`;
