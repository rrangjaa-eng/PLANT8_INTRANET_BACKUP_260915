"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { REFILLED } from "./ActionForm";
import { ProjectPick } from "./ProjectPick";
import { clientFirst, type Party } from "@/lib/reserveRules";

/**
 * 같은 양식에서 고른 클라이언트(client_num)의 프로젝트를 맨 위에 두는 프로젝트 칸.
 * 프로젝트를 고른 뒤에는 차례를 바꾸지 않는다. clients: 클라이언트 번호로 찾는 목록, start: 열 때 고른 클라이언트의 아이디
 */
export function ClientFirstPick({ name, options, empty, clients, start }: { name: string; options: { value: string; label: string; client: Party }[]; empty: string; clients: Record<string, Party>; start: string }) {
  const spot = useRef<HTMLSpanElement>(null), picked = useRef("");
  const [code, setCode] = useState(start);
  const pick = () => spot.current?.closest("form")?.elements.namedItem(name) as HTMLSelectElement | null | undefined;
  useEffect(() => {
    const form = spot.current?.closest("form");
    if (!form) return;
    const again = () => {
      picked.current = pick()?.value ?? "";
      if (!picked.current) setCode(clients[(form.elements.namedItem("client_num") as HTMLSelectElement | null)?.value ?? ""]?.code ?? "");
    };
    again();
    form.addEventListener("input", again);
    window.addEventListener(REFILLED, again);
    return () => { form.removeEventListener("input", again); window.removeEventListener(REFILLED, again); };
  }, [clients, name]);
  // 차례를 바꾸는 사이 되채워진 값은 선택지가 옮겨져도 그대로 둔다
  useLayoutEffect(() => {
    const el = pick();
    if (el && picked.current && el.value !== picked.current) el.value = picked.current;
  }, [code, options, name]);
  return (
    <>
      <span ref={spot} hidden />
      <ProjectPick name={name} options={clientFirst(options, code)} defaultValue="" empty={empty} />
    </>
  );
}
