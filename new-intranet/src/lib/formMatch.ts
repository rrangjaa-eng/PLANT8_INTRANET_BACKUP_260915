import { ROUND_FIELD } from "./round";

/**
 * 저장이 되돌아왔을 때 「적던 그 폼」과 「적던 그 칸」을 알아보는 이름표. 폼을 고르는 규칙은 lib/keepForm(identOf·findForm)이, 쓰는 곳은 FormKeeper 다.
 * 목록에는 칸 이름이 똑같은 폼이 줄마다 있어, 숨은 칸 가운데 「무엇을 어떻게 하는 폼인지」를 말하는 값(FORM_KEYS)이 같은 폼에만 채운다.
 * 새 숨은 칸은 두 목록 가운데 한 곳에 적는다(tests/form-match.test.ts 가 빠진 이름을 찾는다).
 */
export const FORM_KEYS = new Set([
  "num", "pro_num", "line", "id", "bill_id", "reserve_id", "neo_no", "pro", "action", "carry_act", "level", "c1", "section", "stop", "state", "on", "year", "from_year", ROUND_FIELD,
]);
/** 숨은 칸이지만 폼을 가리는 데 쓰지 않는 것: 돌아갈 곳, 화면이 열 때 본 값, 사용자가 고르는 대로 바뀌는 값 */
export const NOT_KEYS = new Set([
  "l_num", "l_ver", "l_cate1_text", "n_cate1_text", "back", "next", "was", "note", "dump_ref", "taxRules", "cate1_text", "cate2", "cate2_text", "narrow", "gubun", "sort", "dir", "tab", "event_num",
  "view", "returned", "any", "find", "search", "company", "client_id", "fp", "seen", "l_dirty", "n_once", "ref", "editor",
  "invoice_raw", "pay_date_raw", // 날짜로 읽을 수 없는 옛 원문: 화면이 열 때 본 값이고, 날짜를 고르면 빈다
]);

/**
 * 칸의 이름표. 체크·고르기 칸은 값으로 부른다: 줄 차례가 바뀌어도 고른 건을 알아본다.
 * of(칸의 data-of): 무엇을 보고 고른 것인가. 여러 건을 골라 지급예정일을 넣는 칸은 건 번호가 같아도 승인요청 차례나 저장된 날짜가 바뀌면 다른 칸이다.
 */
export function fieldKeys() {
  const count: Record<string, number> = {};
  return (name: string, type: string, value: string, of = ""): string => {
    const key = type === "checkbox" || type === "radio" ? `${name}=${value}${of && `\n${of}`}` : name;
    return `${key}#${(count[key] = (count[key] ?? -1) + 1)}`;
  };
}
/** 내가 저장해 바뀐 of: 그 칸(name=value)을 고를 때 본 것(from)과 저장한 뒤의 것(to) */
export type OwnOf = { box: string; from: string; to: string };
/** 팝업이 내 저장(OwnOf)을 원래 창에 알리는 이벤트: FormKeeper 가 고른 표시의 이름표를 옮기고, PopBridge 가 화면을 새로 읽는다 */
export const OWN_DUE = "p8:owndue";
/** 그 새로 읽기가 화면에 다 들어왔다(PopBridge → FormKeeper) */
export const OWN_SEEN = "p8:ownseen";
/** 고른 표시를 새 화면에서 찾을 이름표. of 가 바뀐 것이 내 저장 때문이면 바뀐 뒤의 이름으로 찾는다. 다른 사람이 바꿨으면 그대로 두어 다시 고르지 않는다 */
export function ownKey(key: string, x: OwnOf): string {
  const was = `${x.box}\n${x.from}`;
  return key.startsWith(`${was}#`) ? `${x.box}\n${x.to}${key.slice(was.length)}` : key;
}
/** of 를 뺀 이름표: 건은 그대로인데 of 가 바뀐 칸을 알아본다 */
export const withoutOf = (key: string) => key.replace(/\n.*(?=#\d+$)/, "");
