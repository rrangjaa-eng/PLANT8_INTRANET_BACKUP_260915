import { ROUND_FIELD } from "./round";

/**
 * 저장이 되돌아왔을 때 「적던 그 폼」과 「적던 그 칸」을 알아보는 이름표. 폼을 고르는 규칙은 lib/keepForm(identOf·findForm)이, 쓰는 곳은 FormKeeper 다.
 * 목록에는 칸 이름이 똑같은 폼이 줄마다 있어, 숨은 칸 가운데 「무엇을 어떻게 하는 폼인지」를 말하는 값(FORM_KEYS)이 같은 폼에만 채운다.
 * 새 숨은 칸은 두 목록 가운데 한 곳에 적는다(tests/form-match.test.ts 가 빠진 이름을 찾는다).
 */
export const FORM_KEYS = new Set([
  "num", "pro_num", "line", "id", "bill_id", "reserve_id", "neo_no", "pro", "action", "carry_act", "level", "c1", "section", "stop", "state", "on", "year", "from_year", "step",
  "where", // 연차 메모: 부여 내역과 신청 내역은 번호가 겹친다
  ROUND_FIELD,
]);
/** 사람이 적은 것이 아니라 확인 창에서 「예」를 누르면 화면이 채우는 칸. 다시 보낸 것이 첫 전송과 같은지 볼 때(action.typedOf) 견주지 않는다 */
export const SCREEN_OKS = ["invoice_ok", "done_ok", "year_ok", "odd_ok"] as const;
/** 숨은 칸이지만 폼을 가리는 데 쓰지 않는 것: 돌아갈 곳, 화면이 열 때 본 값, 사용자가 고르는 대로 바뀌는 값 */
export const NOT_KEYS = new Set([
  "l_num", "l_ver", "l_cate1_text", "n_cate1_text", "back", "next", "was", "note", "dump_ref", "taxRules", "cate1_text", "cate2", "cate2_text", "gubun", "sort", "dir", "tab", "blank", "event_num",
  "view", "returned", "any", "find", "search", "company", "client_id", "fp", "seen", "l_dirty", "n_once", "n_gone", "invoice_once", ...SCREEN_OKS, "move", "moved_from", "ref", "editor",
  "seen_day", // 캘린더: 저장한 뒤 돌아갈 보던 날
  "kind", // 캘린더: 고를 종류가 하나뿐일 때만 숨은 칸이다. 어느 일정인지는 id 가 말한다
  "key", // 연차 부여: 화면이 열 때 본 부여할 연차
  "hire_date", // 시작할 때 남은 연차: 화면이 열 때 본 입사일. 어느 직원인지는 data-keep 이 말한다
  "member", // 참여 직원: 사용자가 고르는 대로 늘고 준다
  "invoice_raw", "pay_date_raw", // 날짜로 읽을 수 없는 옛 원문: 화면이 열 때 본 값이고, 날짜를 고르면 빈다
]);

/**
 * 칸의 이름표. 체크·고르기 칸은 값으로 부른다: 줄 차례가 바뀌어도 고른 건을 알아본다.
 */
export function fieldKeys() {
  const count: Record<string, number> = {};
  return (name: string, type: string, value: string): string => {
    const key = type === "checkbox" || type === "radio" ? `${name}=${value}` : name;
    return `${key}#${(count[key] = (count[key] ?? -1) + 1)}`;
  };
}
