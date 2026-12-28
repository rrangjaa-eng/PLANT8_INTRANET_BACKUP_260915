/**
 * 저장이 되돌아왔을 때 「적던 그 폼」을 찾는 규칙 (FormKeeper 가 쓴다).
 * 목록에는 칸 이름이 똑같은 폼이 줄마다 있어, 칸 이름과 놓인 순번만으로 찾으면 그사이 줄이 바뀌었을 때 다른 건의 폼에 값이 들어간다.
 * 그래서 숨은 칸 가운데 「무엇을 어떻게 하는 폼인지」를 말하는 값(KEYS)이 같은 폼에만 채운다. 그 폼이 없으면 채우지 않는다.
 * 새 숨은 칸은 두 목록 가운데 한 곳에 적는다(tests/form-match.test.ts 가 빠진 이름을 찾는다).
 */
export const FORM_KEYS = new Set([
  "num", "pro_num", "line", "id", "bill_id", "reserve_id", "neo_no", "pro", "action", "carry_act", "level", "c1", "section", "stop", "state", "on", "year", "from_year",
]);
/** 숨은 칸이지만 폼을 가리는 데 쓰지 않는 것: 돌아갈 곳, 화면이 열 때 본 값, 사용자가 고르는 대로 바뀌는 값 */
export const NOT_KEYS = new Set([
  "l_num", "l_ver", "l_cate1_text", "n_cate1_text", "back", "next", "was", "note", "dump_ref", "taxRules", "cate1_text", "cate2", "cate2_text", "narrow", "gubun", "sort", "dir", "tab", "event_num",
]);

export type FormSig = { id: string; sig: string };

/** 숨은 칸들에서 폼의 정체를 만든다 */
export const formId = (hidden: [name: string, value: string][]): string =>
  JSON.stringify(hidden.filter(([n]) => FORM_KEYS.has(n)).sort((a, b) => (a[0] + "\0" + a[1] < b[0] + "\0" + b[1] ? -1 : 1)));

/** 한쪽 칸 이름이 다른 쪽에 모두 들어 있나. 고르면 생기는 칸(직접 적는 사유 등)은 새로 그린 폼에 아직 없다 */
const covers = (a: string, b: string) => {
  const [x, y] = [a.split(","), b.split(",")];
  const [few, many] = x.length <= y.length ? [x, y] : [y, x];
  const all = new Set(many);
  return few.every((n) => all.has(n));
};

/**
 * 적던 폼의 자리. 없으면 -1.
 * 정체가 같은 것 가운데 칸 이름까지 같은 폼을, 없으면 한쪽이 다른 쪽을 담는 폼을 고른다. 둘 이상이면 같은 순번을 먼저 본다.
 */
export function pickForm(forms: FormSig[], rec: FormSig & { idx: number }): number {
  const find = (ok: (f: FormSig) => boolean) => (forms[rec.idx] && ok(forms[rec.idx]) ? rec.idx : forms.findIndex(ok));
  const same = find((f) => f.id === rec.id && f.sig === rec.sig);
  return same >= 0 ? same : find((f) => f.id === rec.id && covers(f.sig, rec.sig));
}

/** 칸의 이름표. 체크·고르기 칸은 값으로 부른다: 줄 차례가 바뀌어도 고른 건을 알아본다 */
export function fieldKeys() {
  const count: Record<string, number> = {};
  return (name: string, type: string, value: string): string => {
    const key = type === "checkbox" || type === "radio" ? `${name}=${value}` : name;
    return `${key}#${(count[key] = (count[key] ?? -1) + 1)}`;
  };
}
