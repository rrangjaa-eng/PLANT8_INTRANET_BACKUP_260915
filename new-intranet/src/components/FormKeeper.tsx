"use client";
import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { rememberList } from "./ListLink";
import { REFILLED, SENT } from "./ActionForm";
import { DROPPED, markDirty, unmarkDirty } from "./dirtyForms";
import { fieldKeys, OWN_DUE, OWN_SEEN, ownKey, ownSeen, readOwn, withoutOf, type OwnOf } from "@/lib/formMatch";
import { isEl, isFilter, isGet, listen, type El } from "./formDom";
import { EDITED, FORM_SAVED, groupsOf, isLive, keptOf, type KeepItem, type KeptGroup } from "./keepGroup";
import { goneText } from "./GoneOption";
import { askOneMore } from "./oneMore";
import { giveOnce } from "./OnceField";
import { because, dropLeft, expireLeft, forgetLeft, hasLeft, leave, LeftOver, ownLeft, type Left, type Why } from "./leftOver";
import { forgetValues } from "./sendOnce";
import { readTab, whoNow, writeTab } from "./tabStore";
import { clashNoteName, clashText, mergeMine, savedNow, takeName } from "@/lib/mergeMine";
import { showDate } from "@/lib/dates";
import { sameField } from "@/lib/sameSaved";
import { isStaleVersion, STALE_MSG } from "@/lib/staleVersion";
import { newOnceToken } from "@/lib/onceToken";
import { listCond, withoutFlash } from "@/lib/flashParams";
import { baseAfter, findForm, identOf, inTime, MAX_AGE, oldTexts, ordOf, type FormMark } from "@/lib/keepForm";
import { ROUND_FIELD } from "@/lib/round";

/**
 * 모든 화면에 깔리는 보이지 않는 도우미.
 *  1) 저장을 눌렀는데 검증 오류·로그인 만료로 되돌아오면, 적던 내용을 다시 채운다.
 *  2) 저장 버튼을 빠르게 두 번 눌러도 한 번만 보낸다. 누르는 순간 막고, 전송이 끝나면 ActionForm 이 푼다(시간으로 짐작하지 않는다).
 *     (두 번 전송을 막는 곳은 셋이고 맡은 길이 다르다: 폼 전송은 여기, 표의 줄 「수정」「등록」은 그 단추가 저장 중에 잠기고,
 *      그래도 두 번 도착한 등록은 서버가 한 번용 표(Once)로 한 번만 받는다.)
 *  3) 검색 상자의 선택 칸을 바꾸면 바로 검색한다.
 *
 *  4) 저장하지 않은 내용은 폼마다 여기 한 곳(held)에 적는 대로 적어 두고, 적던 칸이 화면에서 빠지면 다시 채우거나 글로 남긴다(5차 검토 1·3·4·6·13).
 *     예전엔 「보내는 순간의 보내는 폼」만 보관해, 폼을 보내지 않는 길(줄의 「수정」, 팝업을 닫아 목록이 새로 읽힘)이나 함께 적던 다른 폼은 길마다 따로 막아야 했다.
 *  5) 한 폼이 저장 중이면 같은 화면의 다른 저장 폼은 끝날 때까지 기다린다(아래 sendingOf).
 *
 * 다시 채울 때는 내가 고친 칸만 채운다(사용자 결정 2026-12-28, 동시-12). 칸마다 화면을 열 때의 값(orig)을 함께 적어 두었다가,
 * 돌아온 화면의 지금 값과 견준다(lib/mergeMine). 여러 칸이 한 덩어리인 입력은 그 부품이 덩어리째 합친다(keepGroup). 예전엔 모든 칸을 내 화면 값으로 되돌려, 남이 먼저 고쳐 거절된 저장을
 * 그대로 다시 누르면 남이 고친 칸이 옛 값으로 돌아갔다. 둘이 같은 칸을 고쳤으면 내 값을 채우고 노랗게 칠해 다른 사람 값을 칸 아래에 보인다.
 * 적던 자료가 지워졌거나 잠겨 채울 칸이 없으면 적던 것을 글(text)로 남겨 보인다(leftOver, 4차 검토 6·8).
 * 적던 사람(who, 로그인한 직원 번호)도 함께 적어, 공용 PC에서 다른 사람이 로그인하면 채우지 않고 버린다(동시-19). 로그아웃하면 모두 지운다(forgetKept).
 */
/**
 * key: 칸의 이름표(formMatch.fieldKeys). 체크 칸은 값으로 부른다: 줄 차례가 바뀌어도 고른 건을 알아본다.
 * orig: 화면을 열 때(또는 마지막으로 서버가 그려 준) 값. 체크 칸은 체크 여부, 하나만 고르는 칸(라디오)은 고른 값. 모르면 없음(그냥 채운다). open: 겹친 표시가 붙어 있고 아직 정하지 않았다
 * text: 내가 고친 칸만 「라벨: 값」. 고치지 않은 칸은 없음
 */
type Field = [key: string, value: string, checked: boolean | null, orig?: string | boolean, open?: boolean, text?: string];
/**
 * 적어 두는 꼴의 판 번호. Rec·Field 나 부품이 맡기는 값(keepGroup 의 orig·mine·open)의 꼴을 바꾸면 하나 올린다.
 * 배포 전 화면이 적어 둔 것을 새 화면이 읽으면 꼴이 달라 되채우기 전체가 멈췄다(3차 검토 8). 판이 다르면 채우지 않고, 적던 글(Pack.texts)만 알린다(5차 검토 12).
 */
const FMT = 8;
/** 폼 하나에 적던 것 */
type Rec = {
  path: string; fields: Field[];
  /** 적던 화면의 주소 조건과 이름. 채우는 데는 쓰지 않고, 다른 화면으로 옮긴 것인지 가리고 어디서 적던 것인지 말할 때 쓴다 */ query?: string; title?: string;
  /** 어느 폼이었나 (lib/keepForm) */ mark: FormMark & { ord: number };
  /** 부품이 덩어리째 맡긴 값 (keepGroup) */ groups: KeptGroup[];
  /** 적던 사람(로그인한 직원 번호). 로그인 화면처럼 모르는 화면에서는 없음 */ who?: string;
  /** 적었던 비밀번호 칸의 이름과 라벨. 값은 보관하지 않고, 비워진 것만 알린다(5차 검토 15) */ pass: [name: string, label: string][];
  /**
   * 보낼 때의 두 번 눌림 방지 표(Once). 폼이 새로 서면 표도 새것이므로, 다시 채울 때 보낸 표로 되돌린다(OnceField):
   * 첫 전송이 저장됐는데 응답만 끊긴 것이면 서버가 같은 표를 알아보고 두 번 저장하지 않는다.
   * 첫 전송이 실패했으면 그 표는 저장과 함께 되돌아가 다시 쓸 수 있다(lib/once.ts).
   */
  once?: string;
  /**
   * 그 표로 이미 보냈는데 저장됐는지 모른다(답이 끊김, free 없는 거절). 저장된 것이 없음을 서버가 확인하면(주소의 free, action.noneMade) 푼다.
   *                    | 모름·저장됨(고쳐서 다시 보냄)            | 저장된 것 없음 확인(free)·보통 거절
   *   손댄 칸          | 내 값. 새로 불러온 값이 바뀌었으면 겹침  | 같음
   *   손대지 않은 칸   | 보낸 값. 새 기본값이 다르면 겹침         | 새 기본값(말없이)
   *   숨은 확인값(_…)  | 새 화면의 것(지금 화면이 본 것). 표(_once)만 보낸 것 | 같음
   *   저장된 자료에서 온 기본값(계좌·잔액)은 손대지 않은 칸과 같다. 딸린 것(업체·실행가)이 바뀌었으면 넣지 않고 글로 남긴다(keepGroup 의 of).
   * 규칙은 lib/mergeMine 하나이고 보통 칸(restoreOnce)과 덩어리(keepGroup)가 함께 쓴다
   */ sent?: boolean;
  /** 다른 화면에 두고 떠난 때(KEY_AWAY 에 둔 것만). 기한을 폼마다 센다 */ left?: number;
  /** 누른 저장 단추의 이름·값·글자: 하나 더 등록하겠다고 하면 같은 단추로 다시 보낸다 */ by?: [name: string, value: string, text: string];
};
/** 이 창에 보관하는 한 벌. fmt·at·path·who·texts 의 꼴은 판이 바뀌어도 그대로 둔다: 다른 판이 읽어 글이라도 알린다(lib/keepForm.oldTexts) */
type Pack = {
  fmt: number; at: number; path: string; who?: string; texts: string[];
  /** 보낸 폼. 폼을 보내지 않고 화면을 떠나게 됐으면 없음 */ main: Rec | null;
  /** 함께 적고 있던 다른 폼 */ others: Rec[];
  viaLogin?: boolean;
  /** 저장 중 연결이 끊겨 오류 화면이 떴다: 「다시 시도」로 화면이 돌아오면 채운다 */ retry?: boolean;
};

const KEY = "p8keep";
const KEY_LOGIN = "p8keep-login";
/** 다른 화면으로 옮겨 두고 온 것(Pack.others). 그 화면으로 돌아오면 채운다 */
const KEY_AWAY = "p8keep-away";

const load = (k: string) => readTab(k) as Pack | null;
/** 그대로 채워도 되는 것인가: 판이 같고 두 시간이 지나지 않았다 */
const stale = (r: Pack) => r.fmt !== FMT || Date.now() - r.at > MAX_AGE;
const store = (k: string, r: Pack | null): boolean => writeTab(k, r);

const SKIP = new Set(["hidden", "password", "file", "submit", "button", "reset"]);
const isBox = (type: string) => type === "checkbox";
/** 같은 이름의 라디오 칸들. 하나만 고르는 한 칸으로 다룬다(하나씩 견주면 두 사람이 다른 것을 골랐을 때 겹친 것을 모른다) */
const radios = (el: El) =>
  Array.from(el.form?.elements ?? []).filter((x): x is HTMLInputElement => x instanceof HTMLInputElement && x.type === "radio" && x.name === el.name);
const valueOf = (el: El, type: string): string | boolean =>
  isBox(type) ? (el as HTMLInputElement).checked : type === "radio" ? radios(el).find((r) => r.checked)?.value ?? "" : el.value;

/**
 * 칸마다 서버가 그려 준 값(기준값). 칸이 처음 보일 때 적고, 서버를 다녀올 때마다(저장 성공·되채우기) 새로 적는다.
 * 브라우저의 defaultValue 는 쓰지 않는다: React 가 값을 쥔 칸(금액 칸 등)은 적는 대로 defaultValue 도 따라 바뀐다.
 */
const base = new WeakMap<El, string | boolean>();
/** 답을 못 받은 등록에서 되돌린, 사람이 고치지 않은 값. 다시 보내도 고친 것으로 세지 않게 기준값과 따로 적는다 */
const asSent = new WeakMap<El, string | boolean>();
/** 겹친 표시(노란 칸·다른 사람 값)가 붙어 있는 칸 */
const clashes = new Map<El, () => void>();
/** 겹친 표시를 뗀다(form 을 주면 그 폼 것만) */
const clearClash = (form?: HTMLFormElement) => clashes.forEach((off, el) => (!form || el.form === form || !el.isConnected) && off());
/**
 * 서버가 그려 보낸 값(HTML 에 적힌 값). 첫 화면에서만 쓴다: 화면이 다 켜지기 전에(느린 휴대폰) 적은 글자가 있으면
 * 지금 값은 이미 내 값이라, 그것을 기준값으로 적으면 저장이 거절돼 돌아왔을 때 「내가 안 고친 칸」으로 보여 적은 내용이 사라진다.
 * 이때는 아직 React 가 칸을 고치기 전이라 defaultValue 를 믿을 수 있다.
 */
const servedOf = (el: El, type: string): string | boolean => {
  if (isBox(type)) return (el as HTMLInputElement).defaultChecked;
  if (type === "radio") return radios(el).find((r) => r.defaultChecked)?.value ?? "";
  if (el instanceof HTMLSelectElement) return (Array.from(el.options).find((o) => o.defaultSelected) ?? el.options[0])?.value ?? "";
  return el.defaultValue;
};
/** 첫 화면에서 한 번: 기준값을 서버가 보낸 값으로 적고, 이미 적기 시작한 폼은 적던 중으로 센다 */
function markServed() {
  for (const form of posts()) {
    each(form, (el, _i, type) => {
      if (SKIP.has(type) || base.has(el)) return;
      const served = servedOf(el, type);
      base.set(el, served);
      if (!Object.is(served, valueOf(el, type))) hold(form);
    });
  }
}
/** fresh: 이미 적은 칸도 지금 값으로 새로 적는다(손대고 아직 저장하지 않은 폼은 빼고) */
function markBase(fresh = false) {
  for (const form of posts()) {
    const again = fresh && !held.has(form);
    each(form, (el, _i, type) => {
      if (SKIP.has(type) || (!again && base.has(el))) return;
      base.set(el, valueOf(el, type));
      asSent.delete(el);
    });
  }
}

function each(form: HTMLFormElement, fn: (el: El, key: string, type: string) => void) {
  const keyOf = fieldKeys();
  const seenRadio = new Set<string>();
  for (const el of Array.from(form.elements)) {
    if (!isEl(el) || !el.name || el.name.startsWith("$") || el.name.startsWith("_")) continue;
    if (el.closest("[data-keep-own]")) continue; // 값을 쥔 부품이 덩어리째 맡는다(keepGroup)
    const type = el instanceof HTMLInputElement ? el.type : "";
    if (type === "radio") {
      if (seenRadio.has(el.name)) continue;
      seenRadio.add(el.name);
    }
    fn(el, keyOf(el.name, type, el.value, el.dataset.of), type);
  }
}
/** 지금 보이는 폼인가. 접힌 창(details) 안의 폼은 그 창의 단추가 보이면 보이는 것으로 친다 */
function visible(form: Element): boolean {
  let at = form;
  for (let d = form.closest("details"); d; d = d.parentElement?.closest("details") ?? null) at = d;
  return at.getClientRects().length > 0;
}
const posts = () => Array.from(document.forms).filter((f) => !isGet(f));
function markOf(form: HTMLFormElement): FormMark {
  const names = new Set<string>();
  const hidden: [string, string][] = [];
  each(form, (el, _i, type) => (type === "hidden" ? hidden.push([el.name, el.value]) : names.add(el.name)));
  // 승인요청 차례: 요청이 거둬졌다가 다시 올라왔으면 같은 건이라도 다른 폼이다
  const round = form.elements.namedItem(ROUND_FIELD);
  if (round instanceof HTMLInputElement) hidden.push([ROUND_FIELD, round.value]);
  // form.id 로 읽으면 name="id" 인 칸이 있는 폼에서 그 칸이 나온다
  return { ident: identOf(form.getAttribute("id") ?? "", hidden, form.dataset.keep), names: [...names].sort(), shown: visible(form) };
}
function formOf(rec: Rec): HTMLFormElement | null {
  const forms = posts();
  return forms[findForm(rec.mark, forms.map(markOf))] ?? null;
}

const words = (el: Element) => Array.from(el.childNodes).filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join(" ");
/** 사람이 읽는 칸 이름: 칸을 감싼 이름표뿐 아니라 for 로 이은 이름표(직원·설정 양식)와 표 머리글을 가리키는 것까지 본다(5차 검토 64) */
const labelOf = (el: El) => {
  const by = (el.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => (id && document.getElementById(id)?.textContent) || "").join(" ");
  const tags = Array.from(el.labels ?? []).map((l) => (words(l).trim() ? words(l) : l.contains(el) ? "" : l.textContent)).join(" ");
  return [by, el.getAttribute("aria-label"), tags, el.title, el.getAttribute("placeholder")].map((t) => (t ?? "").replace(/\*/g, "").replace(/\s+/g, " ").trim()).find(Boolean) ?? "이름 없는 칸";
};
/** 보냈는데 저장됐는지 모르는 등록의 표 (Rec.sent) */
const sentOnce = new Set<string>();
/** 지금 채울 수 없는 칸인가. 묶음(fieldset)째 잠긴 것까지 본다(disabled 속성은 그 칸에 직접 단 것만 안다) */
const locked = (el: El) => el.matches(":disabled");

function snapshot(form: HTMLFormElement): Rec {
  const fields: Field[] = [];
  const pass: Rec["pass"] = [];
  const nokeep = form.dataset.nokeep !== undefined;
  if (!nokeep) each(form, (el, key, type) => {
    if (type === "password" && el.value && location.pathname !== "/login") pass.push([el.name, labelOf(el)]);
    if (SKIP.has(type)) return;
    const v = valueOf(el, type);
    const orig = base.get(el);
    const text = locked(el) || (orig !== undefined && sameField(orig, v, el.name)) ? undefined : `${labelOf(el)}: ${shown(el, type, v) || "(빈칸)"}`;
    const kept = asSent.get(el), asIs = kept !== undefined && sameField(kept, v, el.name);
    fields.push([key, typeof v === "string" ? v : el.value, typeof v === "boolean" ? v : null, kept ?? orig, clashes.has(el) && !asIs, text]);
  });
  const once = onceInput(form)?.value || undefined;
  const sent = !!once && sentOnce.has(once);
  const groups = nokeep ? [] : groupsOf(form).flatMap(({ it }) => keptOf(it, sent) ?? []);
  const forms = posts();
  const marks = forms.map(markOf);
  const at = forms.indexOf(form);
  const { ident, names } = marks[at];
  const who = whoNow() || undefined;
  return { path: location.pathname, query: withoutFlash(location.search.slice(1)), title: document.title.split(" · ")[0], mark: { ident, names, ord: ordOf(marks, at) }, fields, groups, pass, once, sent, who };
}

const onceInput = (form: HTMLFormElement) => {
  const el = form.elements.namedItem("_once");
  return el instanceof HTMLInputElement ? el : null;
};

function setValue(el: El, v: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, v);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function put(el: El, type: string, v: string | boolean) {
  if (type === "radio") {
    const r = radios(el).find((x) => x.value === v);
    if (r) r.checked = true;
    else if (v === "") radios(el).forEach((x) => (x.checked = false));
  } else if (isBox(type)) (el as HTMLInputElement).checked = v as boolean;
  else setValue(el, v as string);
}

/** 화면에 보이는 값 (고르는 칸은 고른 글자, 체크 칸은 체크함·체크 안 함) */
function shown(el: El, type: string, v: string | boolean): string {
  if (typeof v === "boolean") return v ? "체크함" : "체크 안 함";
  if (type === "radio") return radios(el).find((r) => r.value === v)?.closest("label")?.textContent?.trim() || v;
  if (el instanceof HTMLSelectElement) {
    const o = Array.from(el.options).find((x) => x.value === v);
    return o?.dataset.name ?? o?.text.trim() ?? v;
  }
  return type === "date" ? showDate(v) : v;
}

let notes = 0;
/** 칸 아래에 말을 붙인다. 날짜 칸은 겹쳐 보이는 글자까지 감싼 상자(.date-in) 뒤에 붙인다: 칸 바로 뒤에 끼우면 글자를 감추는 규칙이 끊겨 두 겹으로 보였다(5차 검토 86) */
function noteAt(el: El, at: HTMLElement, text: string) {
  const note = document.createElement("small");
  note.className = "clash-note";
  note.id = `clash-note-${++notes}`;
  note.append(text);
  const label = labelOf(el);
  const had = el.getAttribute("aria-label");
  const was = el.getAttribute("aria-describedby");
  // 이름표가 칸을 감싸면 그 안에 붙은 말까지 칸 이름으로 읽힌다: 붙어 있는 동안만 이름을 못 박는다(5차 검토 88)
  if (had === null && el.closest("label")) el.setAttribute("aria-label", label);
  el.setAttribute("aria-describedby", [was, note.id].filter(Boolean).join(" "));
  (at.closest(".date-in") ?? at).insertAdjacentElement("afterend", note);
  return {
    note, label,
    remove: () => {
      note.remove();
      if (had === null) el.removeAttribute("aria-label");
      if (was === null) el.removeAttribute("aria-describedby");
      else el.setAttribute("aria-describedby", was);
    },
  };
}

/** 두 사람이 같은 칸을 고쳤다: 칸을 노랗게 칠하고(CSS [data-clash]) 아래에 다른 사람 값과 「그 값으로」 단추를 붙인다 */
function markClash(el: El, type: string, other: string | boolean) {
  const last = type === "radio" ? radios(el).at(-1)! : el;
  const at: HTMLElement = type === "radio" || isBox(type) ? last.closest("label") ?? last : el;
  at.dataset.clash = "1";
  const { note, label, remove } = noteAt(el, at, clashText(shown(el, type, other)) + " ");
  note.setAttribute("role", "note");
  note.setAttribute("aria-label", clashNoteName(label));
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn small";
  btn.textContent = "그 값으로";
  // 폼 밖에 둔 칸이면 단추도 그 폼에 잇는다: 보내는 동안 칸과 함께 잠긴다(ActionForm)
  if (el.hasAttribute("form")) btn.setAttribute("form", el.getAttribute("form")!);
  btn.setAttribute("aria-label", takeName(label));
  // 다른 사람 값과 같게 적고 칸을 떠났으면 정한 것이다(keepGroup.useSettled 와 같은 규칙)
  const settled = () => { if (sameField(valueOf(el, type), other, el.name)) off(); };
  const unlisten = listen((type === "radio" ? radios(el) : [el]).flatMap((x) => [[x, "focusout", settled], [x, "change", settled]] as [EventTarget, string, () => void][]));
  const off = () => {
    unlisten();
    delete at.dataset.clash;
    remove();
    clashes.delete(el);
  };
  clashes.set(el, off);
  btn.addEventListener("click", () => {
    put(el, type, other);
    off();
    // 단추가 이 안내와 함께 사라진다: 초점을 그 칸에 둔다(ClashNote 와 같다)
    (type === "radio" ? radios(el).find((r) => r.checked) ?? el : el).focus();
    if (el.form) edited(el.form);
  });
  note.append(btn);
}

/** 적었던 비밀번호 칸이 비워졌다고 알린다. 다시 적기 시작하면 치운다 */
function notePass(el: El) {
  if (el.dataset.passNote) return;
  el.dataset.passNote = "1";
  const { remove } = noteAt(el, el, "비밀번호는 보관하지 않아 비워졌습니다. 바꾸려면 다시 적어 주세요.");
  el.addEventListener("input", () => { delete el.dataset.passNote; remove(); }, { once: true });
}
/** 채운 칸이 접힌 곳(반려 사유 창, 접어 둔 목록) 안에 있으면 펼친다: 접힌 채로는 채운 것이 보이지 않는다(5차 검토 17) */
function unfold(el: Element) {
  for (let d = el.closest("details"); d; d = d.parentElement?.closest("details") ?? null) d.open = true;
}

/** lost: 이제 다른 자료라 넣을 수 없다고 정해진 덩어리 */
type Decided = Map<string, { fill: string | boolean | null; lost?: boolean }>;
/** 고르는 칸에 그 값의 선택지가 있는가. 없는 값을 넣으면 고른 것이 없어진다 */
const canHold = (el: El, type: string, v: string | boolean) =>
  type === "radio" ? v === "" || radios(el).some((r) => r.value === v) : !(el instanceof HTMLSelectElement) || Array.from(el.options).some((o) => o.value === v);

/** f[5](「라벨: 값」)에서 값만 */
const valueText = (el: El, text: string) => text.slice(labelOf(el).length + 2) || text;
/**
 * 고르는 칸에 이제 목록에 없는 값(그사이 지워지거나 사용 중지된 팀·클라이언트·프로젝트 등)을 선택지로 붙여 그대로 고른 채 둔다(GoneOption 과 같은 모양).
 * 두지 않으면 브라우저가 첫 선택지나 저장된 값으로 되돌려, 고른 것과 다른 것이 저장된다. 저장하면 서버가 까닭을 알린다.
 * 다른 것을 고르거나 부품이 같은 선택지를 스스로 그리면(GoneOption) 뗀다.
 */
function addGone(el: HTMLSelectElement, v: string, name: string) {
  const o = new Option(goneText(name), v);
  o.dataset.name = name;
  el.append(o);
  const off = () => { el.removeEventListener("change", see); o.remove(); };
  const see = () => { if (el.value !== v) off(); };
  el.addEventListener("change", see);
  requestAnimationFrame(() => {
    if (!Array.from(el.options).some((x) => x !== o && x.value === v)) return;
    const on = el.value === v;
    off();
    if (on) el.value = v;
  });
}

/**
 * 함께 정하는 칸(칸에 같은 data-together 를 단 것들: 행사 시작일·종료일, 메일 서버 주소·포트·계정 등). 두 사람이 저마다 그 가운데 하나라도 고쳤으면 내 것을 통째로 두고
 * 다른 칸마다 다른 사람 값을 보인다. 칸마다 따로 합치면 한 사람의 시작일에 다른 사람의 종료일이 붙어 아무도 정하지 않은 것이 저장된다.
 * 돌려주는 것: 그렇게 겹친 묶음
 */
function togetherClash(form: HTMLFormElement, saved: Map<string, Field>): Set<string> {
  const seen = new Map<string, { mine: boolean; other: boolean }>();
  each(form, (el, key, type) => {
    const set = el.dataset.together;
    const f = saved.get(key);
    if (!set || !f || f[3] === undefined) return;
    const mine = isBox(type) ? !!f[2] : f[1];
    const s = seen.get(set) ?? { mine: false, other: false };
    s.mine ||= !!f[4] || !sameField(f[3], mine, el.name);
    s.other ||= !sameField(f[3], savedNow(valueOf(el, type), mine, base.get(el)), el.name);
    seen.set(set, s);
  });
  return new Set([...seen].filter(([, s]) => s.mine && s.other).map(([set]) => set));
}

/**
 * 한 번 채운다. missing: 아직 못 채운 것의 수. 칸·덩어리가 아직 안 생겼거나, 고르는 칸에 그 값의 선택지가 아직 없어 값이 들어가지 않은 것(폼이 없으면 전부).
 * left: 못 채운 것 가운데 내가 적던 것(글로). 칸이 늦게 생겨 채우면 다음 번에 빠진다.
 * decided: 칸마다 처음 본 때 정한 것(채울 값, 또는 null = 지금 값 그대로). 늦게 생긴 칸 때문에 여러 번 불려도 처음 판단을 지킨다.
 */
function restoreOnce(rec: Rec, decided: Decided, other?: Other): { missing: number; left: Left[] } {
  const form = targetOf(rec, other);
  if (!form) return { missing: rec.fields.length + rec.groups.length, left: because("form", textsOf(rec)) };
  const left: Left[] = [];
  const miss = (why: Why, text?: string) => left.push(...because(why, [text ?? ""]));
  const once = onceInput(form);
  if (once && rec.once && form !== other?.form) giveOnce(form, rec.once);
  if (rec.once && rec.sent) sentOnce.add(rec.once); // 화면을 새로 읽었으면 이 창의 기억에는 없다
  let changed = false;
  let missing = 0;
  const saved = new Map(rec.fields.map((f) => [f[0], f]));
  // 체크 칸은 값(「무엇에 체크했나」)까지 이름표다: 그사이 대상이 바뀌었으면(비슷한 업체가 더 생김 등) 본 적 없는 것에 체크하지 않고 글로 남긴다
  const seen = new Set<string>();
  /** 무엇을 보고 고른 것인지(data-of)를 뺀 이름표: 건은 있는데 그사이 요청이 다시 올라왔거나 날짜가 바뀌었다 */
  const rows = new Set<string>();
  const both = togetherClash(form, saved);
  each(form, (el, key, type) => {
    if (type === "password" && !el.value && !other?.own.has(el) && rec.pass.some(([n]) => n === el.name)) {
      if (!decided.has(key)) notePass(el);
      decided.set(key, { fill: null });
    }
    const f = saved.get(key);
    if (el.dataset.of) rows.add(withoutOf(key));
    // 숨은 칸은 보관하지 않는다: 같은 이름의 보이는 칸이 나중에 생기는 자리(직접 적는 분류 이름)이므로 아직 안 생긴 것으로 센다
    if (!f || SKIP.has(type)) return;
    seen.add(key);
    if (other?.own.has(el)) return;
    if (locked(el)) {
      miss("locked", f[5]);
      missing++; // 고르면 열리는 칸이면 열린 뒤 채운다
      return;
    }
    const mine: string | boolean = isBox(type) ? !!f[2] : f[1];
    const now = valueOf(el, type);
    let d = decided.get(key);
    if (!d) {
      const server = savedNow(now, mine, base.get(el));
      const whole = both.has(el.dataset.together ?? ""); // 함께 정하는 칸이 겹쳤다: 내가 안 고친 칸도 내 것으로 둔다
      const m = whole ? { value: mine, clash: sameField(mine, server, el.name) ? undefined : server } : f[3] === undefined ? { value: mine } : mergeMine<string | boolean>(f[3], mine, server, (a, b) => sameField(a, b, el.name), f[4], f[3], server, rec.sent);
      d = { fill: Object.is(m.value, now) && m.clash === undefined ? null : m.value };
      decided.set(key, d);
      base.set(el, server); // 다음 저장의 기준값
      if (rec.sent && f[3] !== undefined && sameField(f[3], mine, el.name)) asSent.set(el, mine);
      else asSent.delete(el);
      if (rec.sent && Object.is(mine, now)) put(el, type, now); // 적어 넣은 값으로 둔다: 뒤에 화면이 새 기본값을 보내도 바뀌지 않는다
      if (m.clash !== undefined) {
        markClash(el, type, m.clash);
        unfold(el);
      }
    }
    if (d.fill === null || now === d.fill) return;
    if (!canHold(el, type, d.fill)) {
      if (el instanceof HTMLSelectElement && (f[5] || rec.sent)) addGone(el, d.fill as string, f[5] ? valueText(el, f[5]) : String(d.fill));
      else {
        miss("option", f[5]);
        missing++;
        return;
      }
    }
    put(el, type, d.fill);
    unfold(el);
    changed = true;
    if (valueOf(el, type) !== d.fill) missing++;
  });
  missing += saved.size - seen.size;
  for (const [key, f] of saved) if (!seen.has(key)) miss(rows.has(withoutOf(key)) ? "base" : "gone", f[5]);
  for (const [name, label] of rec.pass) if (![...form.elements].some((e) => isEl(e) && e.name === name)) miss("gone", passText(label));
  const groups = new Map(groupsOf(form).map((x) => [x.g.key, x]));
  for (const x of rec.groups) {
    const key = `group:${x.key}`;
    const was = decided.get(key);
    if (was?.lost) miss("base", x.text);
    if (was) continue;
    const hit = groups.get(x.key);
    // 그 줄이 지워졌거나 아직 안 그려졌다(다른 줄에는 채우지 않는다). 또는 승인으로 잠겼다
    if (!hit || hit.g.locked?.()) {
      miss(hit ? "locked" : "gone", x.text);
      missing++;
    } else {
      const d: { fill: null; lost?: boolean } = { fill: null };
      decided.set(key, d);
      if (other?.own.has(hit.it)) continue;
      try {
        const r = hit.g.put(x.orig, x.mine, x.open, rec.sent);
        if (r) {
          changed = true;
          unfold(form);
        }
        if (r === null) {
          d.lost = true;
          miss("base", x.text);
        }
      } catch (e) {
        // 한 덩어리가 잘못돼도 나머지 칸은 채운다. 못 넣은 것은 글로 남긴다
        d.lost = true;
        miss("form", x.text);
        reportError(e);
      }
    }
  }
  // 되살린 값은 아직 저장되지 않은 내용이다: 보관하고, 떠날까요 보호가 이 폼을 적던 중으로 센다
  if (!other || changed) edited(form, changed);
  if (changed) window.dispatchEvent(new CustomEvent<HTMLFormElement>(REFILLED, { detail: form }));
  return { missing, left };
}

const passText = (label: string) => `${label}: 비밀번호는 보관하지 않습니다`;
/** 적던 것 전부(고친 것만)를 글로 */
const textsOf = (rec: Rec) => [...rec.fields.flatMap((f) => f[5] ?? []), ...rec.pass.map(([, l]) => passText(l)), ...rec.groups.map((g) => g.text)].filter(Boolean);
/** 한 폼을 두 길(held·보관한 것)이 함께 부르므로 폼마다 자리가 하나다. 식별 칸이 없는 폼이 여럿일 수 있어 칸 이름까지 넣어 가린다(5차 검토 63) */
const slotOf = (rec: Rec) => `form:${rec.path}|${rec.mark.ident}|${rec.mark.names.join()}#${rec.mark.ord}`;
/**
 * 적던 폼을 두고 다른 화면에 왔다: 적던 것을 모두 글로 남긴다.
 * form: 저장이 거절되며 다른 화면으로 돌아왔다(그 자료가 지워졌거나 볼 수 없게 됐다). away: 옮겨 왔을 뿐이다. 어디서 적던 것인지 말하고, 돌아가면 채우게 둔다(takeAway).
 * 예전엔 옮겨 왔을 뿐인데도 지워졌거나 잠겼다고 했다.
 */
function leaveOf(rec: Rec, why: "form" | "away") {
  const slot = slotOf(rec), texts = textsOf(rec);
  if (why === "form" || !texts.length) return leave(slot, because("form", texts));
  leave(slot, because("away", texts.map((t) => (rec.title ? `[${rec.title}] ${t}` : t))).map((x) => ({ ...x, slot })));
  const now = Date.now();
  const others = [...awayOf(rec.who).filter((r) => slotOf(r) !== slot), { ...rec, left: now }];
  store(KEY_AWAY, { fmt: FMT, at: now, path: rec.path, who: rec.who, texts: [], main: null, others });
  watchAway();
}
/** 이 사람이 다른 화면에 두고 온 것 가운데 아직 채워도 되는 것 */
function awayOf(who?: string): Rec[] {
  const p = load(KEY_AWAY);
  return p && !stale(p) && p.who === who ? inTime(p.others, Date.now()) : [];
}
let expiring: ReturnType<typeof setTimeout> | undefined;
/** 두고 온 것의 기한이 지나는 때마다 「다시 열면 채웁니다」를 거둔다: 예전엔 화면을 옮길 때만 봐, 화면을 그대로 두면 지난 약속이 남았다 */
function watchAway() {
  clearTimeout(expiring);
  const who = whoNow();
  if (!who) return; // 로그인 화면: 누구의 것인지 모른다
  const all = awayOf(who);
  expireLeft(all.map(slotOf));
  if (all.length) expiring = setTimeout(watchAway, Math.min(...all.map((r) => r.left ?? 0)) + MAX_AGE - Date.now() + 1000);
}
/**
 * 적던 화면과 주소 조건이 다른가. 업체·리저브처럼 고치는 대상이나 새 양식을 주소 조건(edit=번호·new=1)으로 여는 화면은 경로가 같아도 다른 화면일 수 있다.
 * 다른 화면인지는 화면이 다 선 뒤에도 그 폼이 없을 때 정한다(restore): 주소가 먼저 바뀌고 폼은 조금 뒤에 선다. 예전엔 그 사이에 정해, 폼이 그대로 있는데 고칠 수 없다고 하고 채우지 않았다
 */
const otherQuery = (r: Rec) => r.query !== undefined && r.query !== withoutFlash(location.search.slice(1));
/** 두고 온 폼 가운데 이 경로의 것이 남아 있다: 폼이 늦게 서면 그때 채운다(settle) */
let awayHere = false;
/** 두고 왔던 폼이 있는 화면으로 돌아왔다: 채울 것을 꺼내고 그 안내를 지운다. 안내를 닫았거나 다른 사람이 적던 것, 오래된 것은 버린다 */
function takeAway(who: string): Rec[] {
  const p = load(KEY_AWAY);
  const all = awayOf(who).filter((r) => hasLeft(slotOf(r)));
  expireLeft(all.map(slotOf)); // 기한이 지난 것은 「다시 열면 채웁니다」라고 하지 않는다
  awayHere = false;
  if (!p) return [];
  const here = all.filter((r) => r.path === location.pathname && formOf(r));
  const rest = all.filter((r) => !here.includes(r));
  if (here.length || rest.length < p.others.length) store(KEY_AWAY, rest.length ? { ...p, others: rest } : null);
  awayHere = rest.some((r) => r.path === location.pathname);
  here.forEach((r) => dropLeft(slotOf(r)));
  return here;
}

type Marked = Pick<HTMLElement, "dataset">;
/**
 * 지금 저장 중인 폼. 저장은 한 화면에서 한 번에 하나만 보낸다.
 * 돌아온 화면이 「어느 폼의 답인지」는 주소의 msg·error 뿐이라 알 수 없고, 그래서 보낸 폼(lastSent)과 보관(KEY)은 자리가 하나다.
 * 예전엔 막기를 폼마다 따로 해, 앞 저장이 끝나기 전에 다른 묶음을 저장하면 그 자리를 덮어써 앞 폼에 적은 내용을 잃거나 다른 폼에 답을 붙였다.
 * Next 도 저장을 하나씩 차례로 보내므로(app-router-instance) 기다려도 늦어지지 않는다.
 * 따로 적어 두지 않고 화면에 있는 폼의 표시(data-busy="1")를 그때그때 본다: 폼이 화면에서 떨어지거나(저장 뒤 화면 이동·오류 화면)
 * ActionForm 이 전송이 끝나 표시를 떼면 저절로 풀린다.
 */
export const sendingOf = <T extends Marked>(forms: T[]): T | undefined => forms.find((f) => f.dataset.busy === "1");
/** 보내는 폼에 저장 중 표시를, 나머지에는 기다림 표시("wait")를 단다. 모양은 같다(CSS form[data-busy]: 저장 단추가 흐려지고 눌리지 않음) */
export function markSending<T extends Marked>(form: T, forms: T[]) {
  for (const f of forms) f.dataset.busy = "wait";
  form.dataset.busy = "1";
}
/** 저장 중인 폼이 없으면 기다리던 폼을 푼다 */
export function freeWaiting(forms: Marked[]) {
  if (sendingOf(forms)) return;
  for (const f of forms) if (f.dataset.busy === "wait") delete f.dataset.busy;
}

/** 마지막으로 보낸 저장 폼: 완료 안내로 돌아오면 이 폼이 저장된 것이다 */
let lastSent: HTMLFormElement | null = null;
/** 그때 적던 것 */
let sentRec: Rec | null = null;
/** 보낸 저장의 답을 기다리는 중: 그동안 화면에서 빠진 것은 저장돼 빠진 것인지 아직 모른다(5차 검토 62) */
let waiting = false;
/** 폼을 보내지 않는 저장(줄의 「수정」「등록」·작은 창) 가운데 답을 기다리는 수와, 답이 끊긴 일들. 끊긴 일은 바로 그 일의 답을 받아야 풀린다: 예전엔 다른 줄이 저장되면 앞 줄도 된 것으로 봤다 */
let asked = 0;
const cuts = new Set<string>();
/** 저장됐는지 모르는 것이 있는가: 이때 새로고침하면 적던 것을 넘겨 다시 채운다(keptForReload) */
export const unsure = () => waiting || asked > 0 || cuts.size > 0;
/** 폼을 보내지 않는 저장은 이것을 거쳐 보낸다: 답이 오기 전이나 답이 끊긴 뒤 새로고침해도 적던 것이 남는다. job: 어느 일인가(줄 번호·한 번용 표 등). 다시 누르면 같은 이름이다 */
export async function asking<T>(act: () => Promise<T>, job: string): Promise<T> {
  asked++;
  try {
    const r = await act();
    cuts.delete(job);
    return r;
  } catch (e) {
    if (movedAway(e)) cuts.delete(job);
    else cuts.add(job);
    throw e;
  } finally {
    asked--;
  }
}

/**
 * 저장하지 않은 폼마다 적던 것. rec: 마지막으로 고친 때의 모습, els: 고친 칸, items: 그때 있던 덩어리(값은 덩어리가 쥔 것을 그때그때 읽는다),
 * own: 그때 있던 칸·덩어리 전부(그대로 남아 있으면 값도 남아 있으니 건드리지 않는다).
 * 폼 되채우기가 필요 없는 폼(data-nokeep)도 넣어 두되 담는 칸이 없다: 기준값을 지키는 것은 같다.
 */
type Held = { rec: Rec; own: WeakSet<object>; els: El[]; items: KeepItem[] };
const held = new Map<HTMLFormElement, Held>();
/**
 * 폼에 적은 것을 보관한다. 부품이 새 값으로 다시 그린 뒤에 부른다.
 * 로그인 폼은 담지 않는다(주소가 아니라 폼으로 가린다): 로그인한 뒤 주소가 먼저 바뀐 사이에 담기면 새 화면에서 적던 것이 되어 아이디가 못 채운 글로 떴다.
 */
function hold(form: HTMLFormElement) {
  if (!form.isConnected || isGet(form) || form.closest(".login")) return;
  const own = new WeakSet<object>();
  const rec = snapshot(form);
  const typed = new Set(rec.fields.filter((f) => f[5]).map((f) => f[0]));
  const els: El[] = [];
  each(form, (el, key, type) => {
    own.add(el);
    if (typed.has(key) || (type === "password" && rec.pass.some(([n]) => n === el.name))) els.push(el);
  });
  const items = form.dataset.nokeep !== undefined ? [] : groupsOf(form).filter(({ g }) => !g.locked?.()).map(({ it }) => it);
  items.forEach((it) => own.add(it));
  held.set(form, { rec, own, els, items });
  // 저장이 끝나기를 기다리며 더 적은 것까지, 로그인·오류 화면을 거쳐 올 때를 위해 보관한 것에 더한다
  if (waiting && form !== lastSent) keep();
}
const recOf = (h: Held): Rec => ({ ...h.rec, groups: h.items.flatMap((it) => keptOf(it, h.rec.sent) ?? []) });
/** 이 폼을 사람이 고쳤거나 되채웠다 */
function edited(form: HTMLFormElement, dirty = true) {
  if (isGet(form)) return;
  if (dirty) markDirty(form);
  queueMicrotask(() => hold(form));
}

/** 보관할 한 벌을 만든다. 적던 것이 없으면 null */
function pack(main: Rec | null): Pack | null {
  const others = [...held].filter(([f, h]) => f !== lastSent && h.rec.path === location.pathname).map(([, h]) => recOf(h)).filter((r) => textsOf(r).length);
  if (!others.length && !(main && (main.fields.length || main.groups.length || main.pass.length || main.once))) return null;
  const texts = [...(main ? textsOf(main) : []), ...others.flatMap(textsOf)];
  // 틀까지 깨진 오류 화면(global-error)에는 누구인지가 없다: 적을 때 함께 적은 사람을 쓴다
  const who = whoNow() || main?.who || others.find((r) => r.who)?.who;
  return { fmt: FMT, at: Date.now(), path: main?.path ?? location.pathname, who, texts, main, others };
}
const keep = () => {
  const p = pack(sentRec);
  if (p) store(p.path === "/login" ? KEY_LOGIN : KEY, p);
};

/** 화면이 서 있는가: 저장 뒤 화면 이동(redirect) 때 Next 는 화면을 통째로 떼었다 새로 붙인다. 빈 사이와 오류 화면에서는 없어진 것을 가릴 수 없다 */
const standing = () => !document.querySelector("[data-oops]") && !!document.querySelector("#main .box > *, .login");
/** 고른 선택지가 새로 읽힌 목록에서 빠졌다: 칸은 그대로라 아래 lost 로는 모르고, 브라우저가 말없이 다른 것을 고른다 */
function keepPicks(form: HTMLFormElement, h: Held) {
  const was = new Map(h.rec.fields.map((f) => [f[0], f]));
  each(form, (el, key) => {
    const f = was.get(key);
    if (!(el instanceof HTMLSelectElement) || !f?.[5] || !h.own.has(el) || el.value === f[1] || canHold(el, "", f[1])) return;
    addGone(el, f[1], valueText(el, f[5]));
    el.value = f[1];
  });
}
/** 적던 칸이 화면에서 빠졌는가 */
const lost = (form: HTMLFormElement, h: Held) => !form.isConnected || h.els.some((el) => !el.isConnected) || h.items.some((it) => !isLive(it) && it.last);
/**
 * 적던 칸이 화면에서 빠진 폼을 다시 채운다. 채울 칸이 없으면 글로 남긴다(restore).
 * 왜 빠졌는지는 가리지 않는다: 다른 폼의 저장, 줄 저장, 팝업을 닫아 새로 읽힌 목록, 다른 사람이 지우거나 잠근 자료가 모두 이 길이다.
 */
function settle() {
  if (waiting || !standing()) return;
  const who = whoNow();
  if (awayHere) bringBack(who);
  repick();
  for (const [form, h] of [...held]) {
    if (h.rec.path !== location.pathname) continue;
    keepPicks(form, h);
    if (!lost(form, h)) continue;
    held.delete(form);
    const rec = coming.length ? movedOf(recOf(h), coming) : recOf(h);
    if ((!rec.who || !who || rec.who === who) && textsOf(rec).length) restore(rec, { form, own: h.own }, undefined, "away");
    hold(form);
  }
}
/**
 * 내 저장으로 바뀌었다고 서버가 답한 것(own, 규칙은 formMatch.OwnOf)으로 고른 표시를 잇는다. 한 번만 쓰고 버린다: 쌓아 두면 나중에 남이 같은 값으로 바꾼 것까지 내 것으로 본다.
 *  - 저장하며 화면을 옮겼으면(주소의 own) 새 화면이 이미 섰으므로 바로 옮긴다(takeOwn).
 *  - 화면을 그대로 둔 저장(줄의 「수정」, 팝업)은 이제 새로 읽는다(PopBridge). 다 읽힐 때까지(OWN_SEEN) coming 에 두고 옛 화면과도 새 화면과도 견준다.
 *    그사이 온 것은 온 차례대로 모두 쓴다(팝업은 여럿 띄울 수 있다).
 */
let coming: OwnOf[] = [];
const movedOf = (rec: Rec, own: readonly OwnOf[]): Rec => ({ ...rec, fields: rec.fields.map(([key, ...f]): Field => [ownKey(key, own), ...f]) });
/** 이 창(줄의 「수정」)이나 팝업을 연 창(win)에 알려 새로 읽게 한다. 알릴 것이 없으면 false */
export function tellOwn(mark: string | null | undefined, win: Window = window): boolean {
  const x = readOwn(mark);
  if (!x.length) return false;
  win.dispatchEvent(new (win as typeof globalThis & Window).CustomEvent(OWN_DUE, { detail: JSON.stringify({ who: whoNow(), x }) }));
  return true;
}
function takeOwn(mark: string | null) {
  const x = readOwn(mark);
  if (!x.length) return;
  held.forEach((h) => (h.rec = movedOf(h.rec, x)));
  picks?.on.forEach((p, box) => (p.of = ownSeen(box, p.of, x)));
  try {
    const o = window.opener as Window | null;
    if (o && !o.closed && o.location.origin === location.origin) tellOwn(mark, o);
  } catch {
    /* 다른 사이트로 옮긴 창에는 알릴 것이 없다 */
  }
}

/**
 * 저장하지 않는 고르기: 다른 화면으로 보내려고 고른 것(실행가 화면에서 그룹페이먼트로 묶을 항목). 저장 폼이 아니라 held 에 들지 않는다.
 * 저장하고 돌아오면 Next 가 화면을 통째로 새로 붙여(standing) 고른 표시가 사라지므로 다시 고른다. 줄만 새로 읽힌 때도 같은 규칙이다.
 * 고른 것은 「이 직원이 이 업체·실행가로 본 이 항목」이다. 본 것(of)은 체크한 때의 것을 그대로 지키고, 내 저장이 바꾼 항목만 서버의 답으로 옮긴다(takeOwn·coming).
 */
/** cond: 체크한 때의 검색 조건. sent: 그룹페이먼트로 보냈다 */
type Picked = { of: string; name: string; cond: string; sent?: boolean };
let picks: { who: string; path: string; form: HTMLFormElement; on: Map<string, Picked> } | null = null;
const pickBoxes = (form: HTMLFormElement) => Array.from(form.elements).filter((x): x is HTMLInputElement => x instanceof HTMLInputElement && isBox(x.type) && !!x.name);
const pickKey = (x: HTMLInputElement) => `${x.name}=${x.value}`;
const isPicks = (f: HTMLFormElement): boolean => isGet(f) && !!f.getAttribute("id") && !isFilter(f);
/** 사람이 한 칸(only)을 눌렀거나, 단추로 여럿을 골랐다(「같은 업체 모두 고르기」는 고르기만 한다) */
function notePicks(form: HTMLFormElement, only?: HTMLInputElement) {
  if (picks?.form !== form) repick();
  if (picks?.form !== form) picks = { who: whoNow(), path: location.pathname, form, on: new Map() };
  const { on } = picks;
  for (const x of only ? [only] : pickBoxes(form)) {
    const key = pickKey(x);
    if (!x.checked) { if (only) on.delete(key); }
    else if (!on.has(key)) on.set(key, { of: x.dataset.of ?? "", name: x.getAttribute("aria-label") ?? "", cond: listCond(location.search) });
  }
}
/** 다른 탭에서 다른 직원으로 로그인했으면 앞 직원이 고른 것을 화면에서도 지우고 잊는다 */
function ownPicks() {
  const who = whoNow();
  if (!picks || !who || picks.who === who) return;
  const { form } = picks;
  picks = null;
  pickBoxes(form).forEach((x) => (x.checked = false));
  if (form.isConnected) form.dispatchEvent(new Event("change", { bubbles: true }));
}
function repick() {
  ownPicks();
  if (!picks || picks.path !== location.pathname) return;
  const { on, form: old } = picks;
  const form = old.isConnected ? old : Array.from(document.forms).find((f) => isPicks(f) && f.getAttribute("id") === old.getAttribute("id"));
  if (!form) return;
  picks.form = form;
  const now = new Map(pickBoxes(form).filter((x) => !locked(x)).map((x) => [pickKey(x), x]));
  const other: string[] = [], gone: string[] = [];
  let again = false;
  for (const [key, p] of [...on]) {
    const x = now.get(key), of = x?.dataset.of ?? "";
    if (x && (of === p.of || of === ownSeen(key, p.of, coming))) {
      p.of = of;
      again ||= !x.checked;
      x.checked = true;
      continue;
    }
    on.delete(key);
    if (x) x.checked = false;
    // 내가 검색 조건을 바꿔 숨었거나 그룹페이먼트로 보낸 항목은 알리지 않는다
    if (x || !(p.sent || p.cond !== listCond(location.search))) (x ? other : gone).push(`${p.name}: 체크함`);
    again = true;
  }
  if (other.length || gone.length) leave({}, [...because("base", other), ...because("gone", gone)]);
  if (again) form.dispatchEvent(new Event("change", { bubbles: true })); // 고른 건수와 합계를 다시 센다(PickSum)
}
let settling = 0;
/** 사람이 줄을 빼거나 고르는 값을 바꿔 칸이 빠진 것이면 그 사이 hold 가 먼저 불려 빠진 칸을 잊는다 */
const settleSoon = () => {
  cancelAnimationFrame(settling);
  settling = requestAnimationFrame(settle);
};

type Other = { form: HTMLFormElement; own: WeakSet<object> };
const targetOf = (rec: Rec, other?: Other) => (other?.form.isConnected ? other.form : formOf(rec));

const stops = new Set<() => void>();
/** 채울 폼이 아직 서지 않아 다른 화면인지 정하지 못한 것(restore). 그사이 화면이 또 바뀌면 거기서 이어서 정한다 */
const looking = new Map<Rec, "form" | "away">();
/**
 * 적던 내용을 다시 채운다. 대분류를 고르면 소분류·직접 입력 칸이 뒤따라 생기고, 줄 수를 되살리는 표는 칸이 늦게 생기므로
 * 화면이 바뀔 때마다(MutationObserver) 다시 채운다. 시간 간격으로 짐작하지 않는다(느린 기기에서 늦게 생긴 줄이 빠졌다).
 * 멈추는 때: 저장해 둔 칸이 모두 생겼다 · 사용자가 직접 누르거나 쓰기 시작했다 · 다른 화면으로 옮겼다.
 * full: 적던 것이 빠짐없이 채워져 화면에 보인 뒤 한 번 부른다
 * gone: 화면이 다 선 뒤에도 그 폼이 없을 때. form 이면 고칠 수 없게 된 것(저장이 거절되며 돌아왔다), away 면 주소 조건이 다를 때 옮겨 온 것으로 남긴다
 */
function restore(rec: Rec, other?: Other, full?: () => void, gone: "form" | "away" = "form") {
  const decided: Decided = new Map();
  let off = () => {};
  const observer = new MutationObserver(() => run());
  const stop = () => {
    observer.disconnect();
    off();
    stops.delete(stop);
  };
  let cleared = false;
  let frame = 0;
  function run() {
    if (location.pathname !== rec.path) return stop();
    // 채울 폼에 붙어 있던 겹친 표시만 떼고 새로 단다. 다른 폼에서 아직 정하지 않은 표시는 그대로 둔다(2차 검토 2)
    const form = other ? null : formOf(rec);
    if (form && !cleared) {
      cleared = true;
      clearClash(form);
    }
    if (targetOf(rec, other)) looking.delete(rec);
    else looking.set(rec, gone);
    const { missing, left } = restoreOnce(rec, decided, other);
    // 이어서 생기는 칸이 다 선 뒤에 알린다(생기는 동안 깜빡이지 않게 두 번 그린 다음)
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
      if (location.pathname !== rec.path || !standing()) return;
      looking.delete(rec);
      if (gone === "away" && otherQuery(rec) && !targetOf(rec, other)) {
        stop();
        awayHere = true; // 그 뒤에라도 폼이 서면 settle 이 채운다
        return leaveOf(rec, "away");
      }
      leave(decided, left);
      if (left.length || !full) return;
      const then = full;
      full = undefined;
      then();
    }); });
    if (missing === 0) stop();
  }
  const byUser = (e: Event) => {
    if (e.isTrusted && standing()) stop();
  };
  off = listen([
    [window, "pointerdown", byUser, true],
    [window, "keydown", byUser, true],
  ]);
  stops.add(stop);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
  run();
}

/** 두고 왔던 폼이 있으면 채운다 */
function bringBack(who: string): boolean {
  const came = takeAway(who);
  if (!came.length) return false;
  markBase();
  came.forEach((r) => restore(r));
  return true;
}

/** 처음 것은 이미 등록됐고 고친 내용이 다시 채워졌다: 물어보고 「확인」이면 새 표로 바꿔 누른 단추로 다시 보낸다. 「취소」면 옛 표 그대로라, 다시 눌러도 또 묻는다 */
function oneMore(rec: Rec) {
  const form = formOf(rec);
  if (!form || !onceInput(form) || !askOneMore()) return;
  giveOnce(form, newOnceToken());
  const same = (x: Element): x is HTMLButtonElement =>
    x instanceof HTMLButtonElement && x.type === "submit" && !!rec.by && [x.name, x.value, x.textContent].every((v, i) => v === rec.by![i]);
  form.requestSubmit(Array.from(form.elements).find(same));
}

/** 오류 화면(app/error.tsx)이 부른다: 저장하던 중 연결이 끊겼거나 화면을 다시 읽지 못했으면 「다시 시도」로 폼이 돌아올 때 채우도록 표시한다 */
export function markRetry() {
  const was = load(KEY);
  const p = was && !stale(was) && was.path === location.pathname ? was : pack(null);
  if (p && !p.retry) store(KEY, { ...p, retry: true });
}
/** 이 화면에서 적던 것이 새로고침 뒤에도 남게 적혀 있는가(오류 화면의 안내). 저장 공간을 못 쓰는 브라우저면 false: 「다시 채워집니다」라고 약속하지 않는다 */
export function keptForm(): boolean {
  const p = load(KEY);
  return !!p && p.path === location.pathname && store(KEY, p);
}
/**
 * 적어 둔 것을 모두 버린다: 로그아웃했을 때, 그리고 전환·되살리기로 자료가 통째로 바뀌었을 때(DataEpoch). 같은 번호가 다른 자료일 수 있어 채우면 안 된다.
 * 보낸 등록의 표(p8once)는 남기고 적은 내용만 지운다: 답이 끊긴 등록을 다시 눌러도 한 번만 등록되게.
 */
export function forgetKept() {
  [...stops].forEach((stop) => stop());
  looking.clear();
  held.clear();
  picks = null;
  coming = [];
  sentRec = null;
  store(KEY, null);
  store(KEY_LOGIN, null);
  store(KEY_AWAY, null);
  forgetValues();
  forgetLeft();
}
/** 부른 저장 동작이 다른 화면(로그인·목록)으로 옮기라고 했다: Next 는 답을 주지 않고 이 오류로 알리며 화면을 옮긴다. 저장 실패·끊김으로 다루지 않는다 */
export const movedAway = (e: unknown) => String((e as { digest?: unknown } | null)?.digest ?? "").startsWith("NEXT_REDIRECT");
/** 새 버전이 나와 이 화면에서는 저장할 수 없는가. 한 번 그러면 새로고침할 때까지 그렇다 */
let old = false;
/**
 * 폼을 보내지 않는 저장(줄의 「수정」「등록」·작은 창)이 새 버전 때문에 안 됐을 때의 안내 글. 다른 오류면 "".
 * 화면을 스스로 새로 열지 않는다(사용자 결정 2026-12-28: 안내하고 입력을 지킨다). 적던 것은 화면을 떠나는 순간에 적는다(keptForReload): 안내 뒤에 더 적은 것까지 남는다.
 * 예전엔 새로 고칠 때까지 「인터넷 연결을 확인하고」만 되풀이됐다(5차 검토 12).
 */
export function staleNotice(e: unknown): string {
  if (!isStaleVersion(e)) return "";
  old = true;
  return STALE_MSG;
}
/**
 * 새 버전 안내를 봤거나 저장됐는지 모르는 채로(unsure) 화면을 떠나는 순간(beforeunload·pagehide): 지금 적힌 것을 새로고침 뒤 채울 것으로 모두 적는다. 적었으면 true(「떠날까요?」를 묻지 않는다).
 * 저장이 실은 됐어도 두 번 저장되지 않는다: 고친 칸은 지금 값과 견주어 같으면 고친 것이 아니고, 새 등록은 보낸 표로 다시 보내 서버가 알아본다.
 * 오류 화면이면 markRetry 가 적어 둔 것을 그대로 둔다: 보낸 폼은 거기에만 있다.
 */
export function keptForReload(): boolean {
  if (!(old || unsure()) || location.pathname === "/login" || document.querySelector("[data-oops]")) return false;
  const p = pack(waiting ? sentRec : null);
  return !!p && store(KEY, { ...p, retry: true });
}

export function FormKeeper() {
  const pathname = usePathname();
  const search = useSearchParams();
  const query = search.toString();
  const was = useRef<{ path: string; query: string } | null>(null);

  useEffect(() => {
    const onSubmit = (e: Event) => {
      const form = e.target;
      if (!(form instanceof HTMLFormElement)) return;
      if (isGet(form)) {
        if (picks?.form === form) picks.on.forEach((p) => (p.sent = true)); // 내가 그룹페이먼트로 보냈다: 묶여서 칸이 없어져도 알리지 않는다
        return;
      }
      if (sendingOf(posts())) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      // 전송이 끝나면 ActionForm 이 실제 전송 상태(useFormStatus)를 보고 뗀다. 화면이 바뀌면 아래에서 모두 뗀다
      markSending(form, posts());
      lastSent = form;
      waiting = true;
      // data-nokeep(줄 삭제 등)은 「이 폼의 칸은 되채우지 않는다」는 뜻이다. 함께 적던 다른 폼은 똑같이 지킨다
      const once = onceInput(form)?.value;
      if (once) sentOnce.add(once);
      sentRec = snapshot(form);
      ownPicks();
      const by = (e as SubmitEvent).submitter;
      if (by instanceof HTMLButtonElement) sentRec.by = [by.name, by.value, by.textContent];
      store(location.pathname === "/login" ? KEY_LOGIN : KEY, null);
      keep();
    };
    const onTouch = (e: Event) => {
      if (!e.isTrusted || !isEl(e.target) || !e.target.form || isGet(e.target.form)) return;
      // 글자 칸은 적을 때마다 input 이 온다. change 는 칸을 떠날 때 오는데, 적던 채로 화면이 새로 붙으면 폼이 떼어지는 도중에 와서
      // 이미 사라진 부품(keepGroup)의 값을 빈 것으로 덮어썼다
      if (e.type === "change" && !(e.target instanceof HTMLSelectElement || e.target.type === "checkbox" || e.target.type === "radio")) return;
      edited(e.target.form, false);
    };
    // 단추로 칸을 빼거나(줄 빼기) 접은 것은 사람이 한 일이다: 남은 것으로 다시 적어 둔다
    const onClick = (e: Event) => {
      if (e.isTrusted && !waiting) queueMicrotask(() => [...held.keys()].forEach(hold));
    };
    const onChange = (e: Event) => {
      const el = e.target;
      const form = isEl(el) ? el.form : el; // 「같은 업체 모두 고르기」는 폼에 바로 알린다(PickSum)
      if (form instanceof HTMLFormElement && isPicks(form)) {
        ownPicks();
        notePicks(form, el instanceof HTMLInputElement ? el : undefined);
      }
      if (!(el instanceof HTMLSelectElement) || !e.isTrusted) return;
      if (isFilter(el.form)) el.form.requestSubmit();
    };
    // 늦게 생기는 칸(줄 추가·고르면 열리는 칸)도 처음 보일 때 기준값을 적는다. 되채우기의 감시보다 먼저 만들어 먼저 불린다
    const seenObs = new MutationObserver(() => {
      freeWaiting(posts()); // 저장 중이던 폼이 화면에서 떨어졌다(화면 이동·오류 화면)
      markBase();
      if (held.size || awayHere || picks) settleSoon();
    });
    seenObs.observe(document.body, { childList: true, subtree: true });
    markServed();
    const off = listen([
      [window, "submit", onSubmit, true],
      [window, SENT, () => {
        freeWaiting(posts());
        // 주소가 바뀌지 않는 답이면 아래 주소 보는 곳이 모른다: 답이 그려진 다음 기다림을 푼다
        requestAnimationFrame(() => {
          waiting = false;
          settleSoon();
        });
      }],
      // 값을 쥔 부품이 새 값을 받은 뒤에 적도록 마지막(bubble)에 듣는다. 먼저 들으면 마지막 한 번 고친 것이 빠진다
      [window, "input", onTouch],
      [window, "change", onTouch],
      [window, "click", onClick],
      // 줄 삭제·순서 바꾸기·「그 값으로」처럼 단추로 고친 것(input 이벤트가 없다)
      [window, EDITED, (e: CustomEvent<HTMLFormElement>) => edited(e.detail)],
      [window, OWN_DUE, (e: CustomEvent<string>) => { const { who, x } = JSON.parse(e.detail) as { who: string; x: OwnOf[] }; if (who && who === whoNow()) coming.push(...x); }],
      [window, OWN_SEEN, () => { if (coming.length) settle(); coming = []; }],
      // 「떠날까요?」에 떠난다고 답했다
      [window, DROPPED, () => held.clear()],
      // beforeunload 를 주지 않는 휴대폰 브라우저도 있다
      [window, "pagehide", keptForReload],
      // 잠들었던 기기에서는 시계(watchAway)가 늦는다
      [document, "visibilitychange", watchAway],
      [window, "change", onChange],
      // 기준값을 아직 못 적은 칸을 사용자가 처음 건드리기 직전에 적는다(감시가 놓친 칸 대비)
      [window, "focusin", () => markBase(), true],
    ]);
    return () => {
      seenObs.disconnect();
      off();
      clearTimeout(expiring);
    };
  }, []);

  useEffect(() => {
    rememberList(pathname, query);
    const q = new URLSearchParams(query);
    const hasErr = q.has("error");
    const from = was.current?.path;
    const how = baseAfter(was.current, { path: pathname, query });
    was.current = { path: pathname, query };
    // 앞 저장의 안내를 주소에서 떼는 사이(FlashUrl) 다음 저장을 눌렀다: 저장의 답이 온 것이 아니므로 저장 중 표시와 방금 적어 둔 것을 지우지 않는다
    if (how === "keep" && !hasErr && sendingOf(posts())) return;
    document.querySelectorAll<HTMLFormElement>("form[data-busy]").forEach((f) => delete f.dataset.busy);
    const moved = from !== undefined && from !== pathname;
    ownLeft(whoNow());
    // 칸이 화면에서 빠졌으면 거기 붙은 겹친 표시도 잊는다
    clashes.forEach((off, el) => !el.isConnected && off());
    const sent = lastSent;
    const drops = sent?.dataset.drops;
    if (moved) picks = null;
    if (how !== "keep" || hasErr) {
      [...stops].forEach((stop) => stop());
      lastSent = sentRec = null;
      waiting = false;
      const left = [...looking];
      looking.clear();
      if (pathname !== "/login") for (const [rec, why] of left) if (rec.path === pathname) restore(rec, undefined, undefined, why); else leaveOf(rec, why);
    }
    if (moved) cuts.clear();
    if (sent) {
      // 오류로 돌아왔으면 보낸 폼은 아래에서 보관한 것으로 채우거나 글로 남긴다
      if (!hasErr || !moved) held.delete(sent);
      if (how === "saved") {
        unmarkDirty(sent);
        clearClash(sent);
        takeOwn(q.get("own"));
        if (drops) picks?.on.delete(drops.replace(":", "="));
        // 내가 지운 줄에 적던 것은 알리지 않는다(삭제 폼의 data-drops)
        if (drops) held.forEach((h) => { h.items = h.items.filter((it) => it.now.key !== drops); });
        if (sent.isConnected) window.dispatchEvent(new CustomEvent<HTMLFormElement>(FORM_SAVED, { detail: sent }));
      }
    }
    if (moved) {
      if (pathname === "/login") {
        // 폼을 보내지 않고(줄의 「수정」·새로 읽기) 로그인이 풀렸다. 적던 화면은 이미 떠나 주소가 다르므로 그때의 자리로 적는다
        const others = [...held.values()].filter((h) => h.rec.path !== "/login").map(recOf).filter((r) => textsOf(r).length);
        if (others.length && !load(KEY)) store(KEY, { fmt: FMT, at: Date.now(), path: others[0].path, who: others[0].who, texts: others.flatMap(textsOf), main: null, others });
      } else if (from !== "/login" && (hasErr || (how === "saved" && sent && sent.dataset.nokeep === undefined))) {
        // 그 자료가 지워졌거나 볼 수 없게 되어 다른 화면으로 돌아왔다. 또는 함께 적던 다른 폼을 두고 저장한 폼만 끝났다
        held.forEach((h) => h.rec.path === from && leaveOf(recOf(h), hasErr ? "form" : "away"));
      }
      held.clear();
    }

    if (pathname === "/login") {
      markBase(true);
      // 주소에 아무것도 없으면 스스로 로그아웃한 것이다(login/actions.logoutAction). 로그인이 풀린 것이면 돌아갈 곳(next)·까닭(expired)이 붙어 온다
      if (!query) return forgetKept();
      const mine = load(KEY_LOGIN);
      if (mine?.main && !stale(mine) && hasErr) restore(mine.main);
      store(KEY_LOGIN, null);
      const p = load(KEY);
      if (p && !p.viaLogin) store(KEY, { ...p, viaLogin: true });
      return;
    }
    const p = load(KEY);
    // 저장하는 순간 연결이 끊기면 폼 대신 오류 화면이 뜬다. 그때는 적던 내용을 버리지 않고 두었다가 「다시 시도」로 화면이 돌아오면 채운다
    if (p?.retry && document.querySelector("[data-oops]")) return;
    store(KEY, null);
    // 이 표로 저장된 것이 없다: 처음 보내는 것과 같으므로 손대지 않은 칸은 새 기본값을 받는다
    if (p?.main?.sent && q.has("free")) {
      sentOnce.delete(p.main.once ?? "");
      p.main.sent = false;
    }
    const who = whoNow();
    // 로그인·오류 화면을 거쳤으면 이 창의 기억(held)이 없을 수 있어 보관한 것으로 채운다. 바로 돌아왔으면 함께 적던 폼은 settle 이 채운다
    const back = !!(p?.viaLogin || p?.retry);
    let restoring = false;
    // 공용 PC: 앞사람이 적던 것은 버린다(동시-19). 누가 적었는지 모르면(사람을 적지 않던 옛 화면의 보관) 채우지도 내용을 보이지도 않고, 적던 그 화면에서만 다시 채우지 못했다고 알린다(오-08)
    const nobody = !!who && !!p && !p.who;
    if (p && (nobody ? p.path === pathname : !who || p.who === who) && how !== "saved" && (hasErr || back)) {
      if (nobody || stale(p)) leave("old", because("old", oldTexts(p, who)));
      else {
        const recs = [p.main, ...(back ? p.others : [])].filter((r) => r !== null);
        for (const r of recs) {
          if (r.path !== pathname) leaveOf(r, hasErr ? "form" : "away");
          else {
            restoring = true;
            markBase();
            restore(r, undefined, r === p.main && q.has("again") ? () => oneMore(r) : undefined, hasErr ? "form" : "away");
          }
        }
      }
    }
    if (bringBack(who)) restoring = true;
    watchAway();
    // 저장이 끝났거나 다른 화면이면 지금 값을 새 기준값으로 적는다. 안내만 주소에서 뗀 것이면 두고, 새로 생긴 칸만 적는다(lib/keepForm)
    if (!restoring) markBase(how !== "keep");
    settleSoon();
  }, [pathname, query]);

  return <LeftOver hide={pathname === "/login"} />;
}
