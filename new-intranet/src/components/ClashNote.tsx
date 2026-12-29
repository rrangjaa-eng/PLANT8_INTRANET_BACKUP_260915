"use client";
import { useEffect, useId, useRef, type RefObject } from "react";
import { clashNoteName, clashText, takeName } from "@/lib/mergeMine";
import { isEl, type El } from "./formDom";

/**
 * 두 사람이 같은 칸을 다르게 고친 곳 아래에 붙는 말과 「그 값으로」 단추. 값을 부품이 쥔 칸에서 쓴다(폼의 보통 칸은 FormKeeper 가 같은 모양으로 붙인다).
 * box: 여러 칸이 나란히 선 묶음(계좌·행사일·세금 등)의 첫 칸 바로 앞에 둔 숨은 칸(useKeptValue 의 box). 안내가 그 칸들을 감싼 곳 안에 있지 않아 이것으로 첫 칸을 찾는다.
 * 폼 밖에 둔 칸이면(form 속성) 단추도 같은 폼에 잇는다: 저장을 보내는 동안 칸과 함께 잠긴다(ActionForm).
 * 그 칸(묶음이면 첫 칸)이 이 말을 가리키게 한다(aria-describedby): 읽어 주는 프로그램이 칸에서 다른 사람의 값을 함께 읽는다.
 */
export function ClashNote({ other, onTake, label, box }: { box?: RefObject<HTMLElement | null>; other: string; onTake: () => void; /** 칸 이름(읽어 주는 프로그램용) */ label: string }) {
  const id = useId();
  const note = useRef<HTMLElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const cell = () => {
    const at = box?.current;
    if (!(at instanceof HTMLInputElement)) return near();
    const all = Array.from(at.form?.elements ?? []);
    return all.slice(all.indexOf(at) + 1).find((el): el is El => isEl(el) && el.type !== "hidden");
  };
  const near = () => note.current?.closest("td, [data-keep-own]")?.querySelector<HTMLElement>("input:not([type=hidden]), select");
  useEffect(() => {
    const el = cell();
    const form = el?.getAttribute("form");
    if (form) btn.current?.setAttribute("form", form);
    if (!el || el.hasAttribute("aria-describedby")) return;
    el.setAttribute("aria-describedby", id);
    return () => el.removeAttribute("aria-describedby");
  }, [id]);
  // 누르면 이 안내가 단추째 사라진다: 초점을 잃지 않게 먼저 그 칸으로 옮긴다
  const take = () => {
    cell()?.focus();
    onTake();
  };
  return (
    <small ref={note} id={id} className="clash-note" role="note" aria-label={clashNoteName(label)}>
      {clashText(other)}{" "}
      <button ref={btn} type="button" className="btn small" onClick={take} aria-label={takeName(label)}>그 값으로</button>
    </small>
  );
}
