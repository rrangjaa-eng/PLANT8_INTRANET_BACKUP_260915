/**
 * 되돌아온 화면에서 「적던 그 폼」을 찾는 규칙과, 칸 기준값을 언제 새로 적는지 (components/FormKeeper 가 쓴다. 시험: tests/keep-form.test.ts).
 * 예전엔 폼을 화면에서의 차례와 칸 이름만으로 찾아, 그사이 남이 앞 건을 처리해 목록이 당겨지면 다른 건의 폼에 채웠다.
 */
import { withoutFlash } from "./flashParams";
import { FORM_KEYS } from "./formMatch";

export type FormMark = {
  /** 어느 자료의 폼인가: data-keep, 없으면 폼 id, 없으면 식별 숨은 칸들(formMatch.FORM_KEYS)의 값. 결재 폼은 승인요청 차례(round.ROUND_FIELD)까지 든다 */ ident: string;
  /** 보이는 칸 이름(정렬) */ names: string[];
  /** 지금 화면에 보이는가. 보관할 때는 적지 않는다: 돌아온 화면에서 다시 본다 */ shown?: boolean;
};

/**
 * id: 폼의 html id, hidden: 폼의 숨은 칸 [이름, 값], keep: 폼에 단 data-keep.
 * 같은 일을 하는 폼이 결재 단계나 화면에 따라 id·숨은 칸이 달라지면(지급예정일은 승인 단추가 있으면 승인 폼, 없으면 날짜만 저장하는 폼에 들어간다)
 * data-keep 으로 「무엇을 고치는 폼인가」를 바로 적는다. 있으면 이것만 본다(2차 검토 11).
 */
export function identOf(id: string, hidden: [string, string][], keep = ""): string {
  if (keep) return `@${keep}`;
  if (id) return `#${id}`;
  return JSON.stringify(hidden.filter(([n]) => FORM_KEYS.has(n)).sort((a, b) => (a.join("\0") < b.join("\0") ? -1 : 1)));
}

/** 지급예정일을 고치는 폼의 data-keep: 승인 폼에 함께 있든 날짜만 저장하는 폼이든, 목록이든 요청서든 같은 이름이다 */
export const dueKeep = (num: number) => `pay-due:${num}`;

const sameNames = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/** 겹치는 칸이 있고, 한쪽 칸 이름이 다른 쪽에 모두 들어 있나 */
const covers = (a: string[], b: string[]) => {
  const both = a.filter((n) => b.includes(n)).length;
  return both > 0 && both === Math.min(a.length, b.length);
};

/** 같은 표식의 폼이 여럿일 때 그 가운데 몇 번째인가. 숨은 짝(seenOf)은 세지 않는다 */
export const ordOf = (forms: FormMark[], at: number) =>
  forms.slice(0, at).filter((f) => f.ident === forms[at].ident && sameNames(f.names, forms[at].names) && !f.shown === !forms[at].shown).length;

/**
 * 같은 폼을 화면 폭에 따라 두 벌 그려 하나만 보이게 하는 화면이 있다(프로젝트 목록의 승인 네 칸과 「결재 차례」 한 칸). 보이는 것이 있으면 그것만 본다:
 * 예전엔 숨은 쪽에 채워, 적던 반려 사유가 말없이 사라진 것처럼 보였다.
 */
const seenOf = <T extends { f: FormMark }>(list: T[]) => (list.some(({ f }) => f.shown) ? list.filter(({ f }) => f.shown) : list);

/**
 * 적던 폼의 자리(없으면 -1). 같은 자료의 폼이 화면에서 사라졌으면 다른 폼에 채우지 않는다.
 * 고르면 칸이 더 생기는 폼(반려 사유 「기타」 등)은 칸 이름이 달라도 그 자료의 폼이 하나뿐이거나, 한쪽 칸이 다른 쪽을 담는 폼이 하나뿐이면 그 폼이다.
 */
export function findForm(want: FormMark & { ord: number }, forms: FormMark[]): number {
  const own = forms.map((f, i) => ({ f, i })).filter(({ f }) => f.ident === want.ident);
  const same = seenOf(own.filter(({ f }) => sameNames(f.names, want.names)));
  if (same.length) return same[want.ord]?.i ?? -1;
  if (own.length === 1) return own[0].f.names.some((n) => want.names.includes(n)) ? own[0].i : -1;
  const near = seenOf(own.filter(({ f }) => covers(f.names, want.names)));
  return near.length === 1 ? near[0].i : -1;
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
  return texts && who && k.who === who ? texts : ["입력하던 내용은 남아 있지 않습니다. 저장돼 있는지 확인하고 다시 입력해 주세요."];
}

/** 적던 것을 다시 채워 주는 기한 */
export const MAX_AGE = 2 * 60 * 60 * 1000;
/** 다른 화면에 두고 온 폼 가운데 기한이 남은 것. 기한은 폼마다 떠난 때(left)부터 센다: 예전엔 한 벌의 시각만 있어, 다른 폼을 두고 올 때마다 앞의 것도 늘어났다 */
export const inTime = <T extends { left?: number }>(recs: T[], now: number) => recs.filter((r) => now - (r.left ?? 0) <= MAX_AGE);
