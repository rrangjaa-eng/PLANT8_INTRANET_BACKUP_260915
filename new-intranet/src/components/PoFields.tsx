"use client";
import { useRef } from "react";
import { yes } from "@/lib/flags";
import { poOf, samePo, type Po } from "@/lib/po";
import { ClashNote } from "./ClashNote";
import { useKeptValue } from "./keepGroup";

/** 두 칸을 따로 보관하던 화면이 적어 둔 것도 읽는다(keepGroup.flat) */
const FLAT = { names: ["po_gbn", "po_number"], make: (v: Record<string, string>) => poOf(v.po_gbn, v.po_number) };
const say = (v: Po) => (yes(v.po_gbn) ? `있음 ${v.po_number}`.trim() : "없음");

/**
 * PO 여부·PO 번호 두 칸. 번호를 적으면 여부가 저절로 「있음」이 되고(lib/po), 「없음」을 고르면 번호를 비운다.
 * 잘못 골랐을 때 다시 「있음」으로 바꾸면 비운 번호가 돌아온다. 번호를 직접 지웠으면 지운 것이므로 돌아오지 않는다.
 * 두 칸은 서로를 바꾸므로 한 덩어리로 쥔다: 저장이 거절된 뒤 한 칸씩 되채우면 여부를 넣는 순간 번호가 지워졌다.
 */
export function PoFields({ saved }: { saved: Po }) {
  const { box, val, setVal, clash, take } = useKeptValue<Po>("po", saved, samePo, (v) => v, FLAT);
  const last = useRef(saved.po_number);
  return (
    <div className="keep-own" data-keep-own="" data-clash={clash ? "1" : undefined} ref={box as React.Ref<HTMLDivElement>}>
      <label>PO 여부
        <select name="po_gbn" value={val.po_gbn} onChange={(e) => {
          if (e.target.value === "N") {
            if (val.po_number.trim()) last.current = val.po_number;
            setVal(poOf("N", ""));
          } else setVal(poOf("Y", val.po_number.trim() ? val.po_number : last.current));
        }}>
          <option value="N">없음</option>
          <option value="Y">있음</option>
        </select>
      </label>
      <label>PO 번호
        <input name="po_number" value={val.po_number} maxLength={45} placeholder="적으면 PO 여부가 「있음」"
          onChange={(e) => {
            last.current = e.target.value;
            setVal({ po_gbn: poOf(val.po_gbn, e.target.value).po_gbn, po_number: e.target.value });
          }} />
        {clash && <ClashNote label="PO" other={say(clash)} onTake={take} />}
      </label>
    </div>
  );
}
