"use client";
import { useRef, useState } from "react";
import { nameKey } from "@/lib/roles";
import { sameMembers } from "@/lib/sameSaved";
import { ClashNote } from "./ClashNote";
import { goneText } from "./GoneOption";
import { useKeptValue } from "./keepGroup";
import { FieldName } from "./FieldName";

type Pick1 = { value: string; label: string };

/**
 * 참여 직원 여러 명 선택(12-30 사용자 요청). 목록에서 고르면 아래에 이름이 붙고, 이름 옆 단추로 제외한다.
 * 저장되는 값은 숨은 칸 member(직원마다 하나)다. gone: 이미 참여하지만 지금은 고를 수 없는 직원(퇴사·로그인 차단). 그대로 두거나 제외할 수 있다.
 * 그사이 차단되어 목록에서 사라진 직원(되돌아와 다시 채운 것)은 다른 목록 칸과 같은 글(goneText)로 보인다. locked: 고칠 수 없는 화면(이름만)
 */
export function MemberPick({ saved, options, gone, locked, className = "" }: { locked?: boolean; saved: string[]; options: Pick1[]; gone: Pick1[]; className?: string }) {
  const nameOf = (id: string) => [...options, ...gone].find((o) => nameKey(o.value) === nameKey(id))?.label ?? goneText(id);
  const say = (v: string[]) => v.map(nameOf).join(", ") || "없음";
  const { box, val, setVal, clash, take } = useKeptValue<string[]>({ key: "members", now: saved, same: sameMembers, tell: (v) => `참여 직원: ${say(v)}` });
  const has = new Set(val.map(nameKey));
  const pick = useRef<HTMLSelectElement>(null);
  const [said, setSaid] = useState("");
  if (locked) return <div className={`field-view ${className}`}><span>참여 직원</span><b>{say(val)}</b></div>;
  return (
    <div className={`mpick ${className}`} data-keep-own="" data-clash={clash ? "1" : undefined}>
      <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
      <label><FieldName opt>참여 직원</FieldName>
        <select ref={pick} value="" onChange={(e) => { const id = e.target.value; if (id) { setVal((o) => [...o, id]); setSaid(`${nameOf(id)} 추가함`); } }}>
          <option value="">직원 추가</option>
          {options.filter((o) => !has.has(nameKey(o.value))).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      <span className="sr" role="status">{said}</span>
      {val.length > 0 && (
        <ul aria-label="참여 직원">
          {val.map((id) => (
            <li key={id}>
              <input type="hidden" name="member" value={id} />
              {nameOf(id)}
              <button type="button" aria-label={`${nameOf(id)} 제외`} title="제외" onClick={() => { setVal((o) => o.filter((x) => x !== id)); setSaid(`${nameOf(id)} 제외함`); pick.current?.focus(); /* 누른 단추가 사라지므로 */ }}>×</button>
            </li>
          ))}
        </ul>
      )}
      {clash && <ClashNote box={box} label="참여 직원" other={say(clash)} onTake={take} />}
    </div>
  );
}
