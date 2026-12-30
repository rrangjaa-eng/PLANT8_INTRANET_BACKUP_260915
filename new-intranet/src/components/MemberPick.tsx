"use client";
import { nameKey } from "@/lib/roles";
import { sameMembers } from "@/lib/sameSaved";
import { ClashNote } from "./ClashNote";
import { useKeptValue } from "./keepGroup";

type Pick1 = { value: string; label: string };

/**
 * 참여 직원 여러 명 선택(12-30 사용자 요청). 목록에서 고르면 아래에 이름이 붙고, 이름 옆 단추로 제외한다.
 * 저장되는 값은 숨은 칸 member(직원마다 하나)다. gone: 이미 참여하지만 지금은 고를 수 없는 직원(퇴사·로그인 차단). 그대로 두거나 제외할 수 있다.
 */
export function MemberPick({ saved, options, gone, className = "" }: { saved: string[]; options: Pick1[]; gone: Pick1[]; className?: string }) {
  const nameOf = (id: string) => [...options, ...gone].find((o) => nameKey(o.value) === nameKey(id))?.label ?? id;
  const say = (v: string[]) => v.map(nameOf).join(", ") || "없음";
  const { box, val, setVal, clash, take } = useKeptValue<string[]>({ key: "members", now: saved, same: sameMembers, tell: (v) => `참여 직원: ${say(v)}` });
  const has = new Set(val.map(nameKey));
  return (
    <div className={`who ${className}`} data-keep-own="" data-clash={clash ? "1" : undefined}>
      <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
      <label>참여 직원 (선택)
        <select value="" onChange={(e) => { const id = e.target.value; if (id) setVal((o) => [...o, id]); }}>
          <option value="">직원 추가</option>
          {options.filter((o) => !has.has(nameKey(o.value))).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </label>
      {val.length > 0 && (
        <ul>
          {val.map((id) => (
            <li key={id}>
              <input type="hidden" name="member" value={id} />
              {nameOf(id)}
              <button type="button" aria-label={`${nameOf(id)} 제외`} title="제외" onClick={() => setVal((o) => o.filter((x) => x !== id))}>×</button>
            </li>
          ))}
        </ul>
      )}
      {clash && <ClashNote box={box} label="참여 직원" other={say(clash)} onTake={take} />}
    </div>
  );
}
