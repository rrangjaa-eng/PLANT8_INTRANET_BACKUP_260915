"use client";
import { useEffect, useRef, useState } from "react";

/** 이 폼(form)에 묶인 고르기 칸(name)을 한꺼번에 고르고, 몇 건 골랐는지 보인다. 고르기 칸은 표의 줄마다 있다 */
export function PickAll({ form, name }: { form: string; name: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [n, setN] = useState({ on: 0, all: 0 });
  const boxes = () => [...document.querySelectorAll<HTMLInputElement>(`input[type=checkbox][form="${form}"][name="${name}"]`)];
  const count = () => {
    const all = boxes(), on = all.filter((b) => b.checked).length;
    setN({ on, all: all.length });
    if (ref.current) ref.current.indeterminate = on > 0 && on < all.length;
  };
  useEffect(() => {
    count();
    const f = (e: Event) => { if ((e.target as HTMLInputElement).name === name) count(); };
    document.addEventListener("change", f);
    return () => document.removeEventListener("change", f);
  });
  return (
    <label className="inline">
      <input ref={ref} type="checkbox" checked={n.on > 0 && n.on === n.all} onChange={(e) => { const v = e.target.checked; boxes().forEach((b) => (b.checked = v)); count(); }} />
      이 페이지 모두 선택 <b>{n.on}건</b>
    </label>
  );
}
