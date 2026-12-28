/**
 * 되돌아온 화면에서 「적던 그 폼」을 찾는 규칙과, 칸 기준값을 언제 새로 적는지 (components/FormKeeper 가 쓴다. 시험: tests/keep-form.test.ts).
 * 예전엔 폼을 화면에서의 차례와 칸 이름만으로 찾아, 그사이 남이 앞 건을 처리해 목록이 당겨지면 다른 건의 폼에 채웠다.
 */
import { withoutFlash } from "./flashParams";

/** 폼이 어느 자료의 것인지 말해 주는 숨은 칸. 저장 폼에 새 식별 칸을 쓰면 여기에 더한다 */
export const IDENT_FIELDS = ["num", "pro_num", "id", "neo_no", "bill_id", "reserve_id", "c1", "level", "action", "section", "year", "line"] as const;

export type FormMark = {
  /** 어느 자료의 폼인가: 폼 id 가 있으면 그것, 없으면 식별 숨은 칸들의 값 */ ident: string;
  /** 보이는 칸 이름(정렬) */ names: string[];
};

/** hidden: 폼의 숨은 칸 [이름, 값] */
export function identOf(id: string, hidden: [string, string][]): string {
  if (id) return `#${id}`;
  const known = new Set<string>(IDENT_FIELDS);
  return JSON.stringify(hidden.filter(([n]) => known.has(n)));
}

const sameNames = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** 같은 표식의 폼이 여럿일 때 그 가운데 몇 번째인가 */
export const ordOf = (forms: FormMark[], at: number) =>
  forms.slice(0, at).filter((f) => f.ident === forms[at].ident && sameNames(f.names, forms[at].names)).length;

/**
 * 적던 폼의 자리(없으면 -1). 같은 자료의 폼이 화면에서 사라졌으면 다른 폼에 채우지 않는다.
 * 고르면 칸이 더 생기는 폼(반려 사유 「기타」 등)은 칸 이름이 달라도 그 자료의 폼이 하나뿐이면 그 폼이다.
 */
export function findForm(want: FormMark & { ord: number }, forms: FormMark[]): number {
  const own = forms.map((f, i) => ({ f, i })).filter(({ f }) => f.ident === want.ident);
  const same = own.filter(({ f }) => sameNames(f.names, want.names));
  if (same.length) return same[want.ord]?.i ?? -1;
  return own.length === 1 && own[0].f.names.some((n) => want.names.includes(n)) ? own[0].i : -1;
}

/**
 * 주소가 바뀐 뒤 칸 기준값(내가 고쳤는지 견주는 값)을 어떻게 할지.
 *  - "saved": 저장이 끝나 돌아왔다. 저장한 폼과 손대지 않은 폼의 지금 값을 새 기준으로 적는다
 *  - "keep": 안내(msg·error)만 주소에서 뗀 것이라 같은 화면이다. 그대로 둔다. 예전엔 여기서도 새로 적어,
 *    되채운 내 값이 기준값이 되고 다음 충돌 때 「내가 안 고친 칸」으로 보여 내 입력이 사라졌다
 *  - "moved": 다른 화면·다른 조건이다. 손대지 않은 폼만 새로 적는다
 */
export function baseAfter(prev: { path: string; query: string } | null, now: { path: string; query: string }): "saved" | "keep" | "moved" {
  if (new URLSearchParams(now.query).has("msg")) return "saved";
  if (prev && prev.path === now.path && withoutFlash(prev.query) === withoutFlash(now.query)) return "keep";
  return "moved";
}

/**
 * 보관한 칸 하나. orig: 화면을 열 때(또는 마지막으로 서버가 그려 준) 값. 체크 칸은 체크 여부, 하나만 고르는 칸(라디오)은 고른 값. 모르면 없음(그냥 채운다).
 * open: 겹친 표시가 붙어 있고 아직 정하지 않았다
 */
export type Field = [name: string, index: number, value: string, checked: boolean | null, orig?: string | boolean, open?: boolean];

/** 내가 고쳤고 아직 저장하지 않은 칸인가 */
export const isEdited = ([, , value, checked, orig, open]: Field) => !!open || (orig !== undefined && !Object.is(checked ?? value, orig));

/** 칸 여럿을 한 덩어리로 묶은 입력: 칸 이름들과, 칸 값에서 덩어리를 만드는 법 */
export type Flat = { names: readonly string[]; make: (v: Record<string, string>) => unknown };

/** 묶기 전 화면이 칸마다 적어 둔 것을 덩어리로. 칸이 모두 있어야 한다 */
export function fromFields(flat: Flat, fields: Field[]): { orig: unknown; mine: unknown; open: boolean } | null {
  const own = flat.names.map((n) => fields.find((f) => f[0] === n && f[1] === 0));
  if (own.some((f) => !f)) return null;
  const pick = (get: (f: Field) => string) => flat.make(Object.fromEntries(own.map((f) => [f![0], get(f!)])));
  return { orig: pick((f) => String(f[4] ?? "")), mine: pick((f) => f[2]), open: own.some((f) => !!f![5]) };
}

/** 폼으로 보내는 내용을 한 글자로(같은 내용인지 견줄 때). 한 번용 표·지문처럼 화면이 붙이는 칸($·_ 로 시작)은 뺀다 */
export const contentOf = (entries: [string, string][]) => JSON.stringify(entries.filter(([k]) => !k.startsWith("$") && !k.startsWith("_")));
