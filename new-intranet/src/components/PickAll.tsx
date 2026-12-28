"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { REFILLED, SENT } from "./ActionForm";

/**
 * 이 폼(form)에 묶인 고르기 칸(name)을 한꺼번에 고르고, 몇 건 골랐는지 보인다. 고르기 칸은 표의 줄마다 있다.
 * rows: 표에 보이는 줄 번호들. 목록이 바뀌면 다시 센다.
 * 고르기 칸은 사람이 누를 때 말고도 바뀐다(저장 뒤 폼 비움, 오류로 돌아와 적던 내용 되살림). 그때도 다시 센다: 안 세면 「0건」이라 적힌 채 고른 건이 저장된다.
 */
export function PickAll({ form, name, rows }: { form: string; name: string; rows: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [n, setN] = useState({ on: 0, all: 0 });
  const boxes = useCallback(() => [...document.querySelectorAll<HTMLInputElement>(`input[type=checkbox][form="${form}"][name="${name}"]`)], [form, name]);
  const count = useCallback(() => {
    const all = boxes(), on = all.filter((b) => b.checked).length;
    setN((o) => (o.on === on && o.all === all.length ? o : { on, all: all.length }));
    if (ref.current) ref.current.indeterminate = on > 0 && on < all.length;
  }, [boxes]);
  useEffect(() => {
    count();
    const changed = (e: Event) => { if ((e.target as HTMLInputElement).name === name) count(); };
    const later = () => queueMicrotask(count); // reset 은 칸을 비우기 직전에 알린다: 비운 바로 뒤에 센다
    document.addEventListener("change", changed);
    document.addEventListener("reset", later);
    window.addEventListener(REFILLED, later);
    window.addEventListener(SENT, later);
    return () => {
      document.removeEventListener("change", changed);
      document.removeEventListener("reset", later);
      window.removeEventListener(REFILLED, later);
      window.removeEventListener(SENT, later);
    };
  }, [count, name, rows]);
  return (
    <label className="inline">
      <input ref={ref} type="checkbox" checked={n.on > 0 && n.on === n.all} onChange={(e) => { const v = e.target.checked; boxes().forEach((b) => (b.checked = v)); count(); }} />
      이 페이지 모두 선택 <b>{n.on}건</b>
    </label>
  );
}
