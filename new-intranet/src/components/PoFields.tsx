"use client";
import { useRef } from "react";
import { poOf } from "@/lib/po";

/**
 * PO 여부·PO 번호 두 칸. 번호를 적으면 여부가 저절로 「있음」이 되고(lib/po), 「없음」을 고르면 번호를 비운다.
 * 잘못 골랐을 때 다시 「있음」으로 바꾸면 비운 번호가 돌아온다.
 * 칸의 값은 브라우저가 쥔다(FormKeeper 가 적던 내용을 그대로 되채울 수 있게).
 */
export function PoFields({ gbn, number }: { gbn: "Y" | "N"; number: string }) {
  const sel = useRef<HTMLSelectElement>(null);
  const no = useRef<HTMLInputElement>(null);
  const last = useRef(number);
  return (
    <>
      <label>PO 여부
        <select ref={sel} name="po_gbn" defaultValue={gbn} onChange={(e) => {
          const box = no.current!;
          if (e.target.value === "N") {
            if (box.value.trim()) last.current = box.value;
            box.value = "";
          } else if (!box.value.trim()) box.value = last.current;
        }}>
          <option value="N">없음</option>
          <option value="Y">있음</option>
        </select>
      </label>
      <label>PO 번호
        <input ref={no} name="po_number" defaultValue={number} maxLength={45} placeholder="적으면 PO 여부가 「있음」" onChange={(e) => {
          sel.current!.value = poOf(sel.current!.value, e.target.value).po_gbn;
        }} />
      </label>
    </>
  );
}
