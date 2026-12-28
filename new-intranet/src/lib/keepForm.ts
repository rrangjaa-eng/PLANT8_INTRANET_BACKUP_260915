/**
 * 되돌아온 화면에서 「적던 그 폼」을 찾는 규칙과, 칸 기준값을 언제 새로 적는지 (components/FormKeeper 가 쓴다. 시험: tests/keep-form.test.ts).
 * 예전엔 폼을 화면에서의 차례와 칸 이름만으로 찾아, 그사이 남이 앞 건을 처리해 목록이 당겨지면 다른 건의 폼에 채웠다.
 */
import { withoutFlash } from "./flashParams";

/** 폼이 어느 자료의 것인지 말해 주는 숨은 칸. 저장 폼에 새 식별 칸을 쓰면 여기에 더한다 */
export const IDENT_FIELDS = ["num", "pro_num", "id", "neo_no", "bill_id", "reserve_id", "c1", "level", "action", "section", "year", "line"] as const;

export type FormMark = {
  /** 어느 자료의 폼인가: data-keep, 없으면 폼 id, 없으면 식별 숨은 칸들의 값 */ ident: string;
  /** 보이는 칸 이름(정렬) */ names: string[];
};

/**
 * id: 폼의 html id, hidden: 폼의 숨은 칸 [이름, 값], keep: 폼에 단 data-keep.
 * 같은 일을 하는 폼이 결재 단계나 화면에 따라 id·숨은 칸이 달라지면(지급예정일은 승인 단추가 있으면 승인 폼, 없으면 날짜만 저장하는 폼에 들어간다)
 * data-keep 으로 「무엇을 고치는 폼인가」를 바로 적는다. 있으면 이것만 본다(2차 검토 11).
 */
export function identOf(id: string, hidden: [string, string][], keep = ""): string {
  if (keep) return `@${keep}`;
  if (id) return `#${id}`;
  const known = new Set<string>(IDENT_FIELDS);
  return JSON.stringify(hidden.filter(([n]) => known.has(n)));
}

/** 지급예정일을 고치는 폼의 data-keep: 승인 폼에 함께 있든 날짜만 저장하는 폼이든, 목록이든 요청서든 같은 이름이다 */
export const dueKeep = (num: number) => `pay-due:${num}`;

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
 * 판이 다르거나 오래돼 그대로 채울 수 없는 보관에서 적던 글을 꺼낸다(5차 검토 12). 예전엔 말없이 버렸다.
 * 보관의 texts·who 는 판이 바뀌어도 꼴을 바꾸지 않는다. 누가 적은 것인지 모르거나 글이 없는 옛 꼴이면 적던 것이 있었다는 것만 알린다.
 */
export function oldTexts(kept: unknown, who: string): string[] {
  const k = (kept ?? {}) as { who?: unknown; texts?: unknown };
  const texts = Array.isArray(k.texts) ? k.texts.filter((t): t is string => typeof t === "string" && t !== "") : null;
  if (texts && !texts.length) return [];
  return texts && who && k.who === who ? texts : ["적던 내용은 남아 있지 않습니다. 저장돼 있는지 확인하고 다시 적어 주세요."];
}
