"use client";
/** 휴대폰에서만 제목 옆에 보이는 「이 화면의 할 일로 내려가기」. 같은 화면 아래 자리로 옮겨 갈 뿐, 누른다고 결재하거나 저장하지 않는다 */
export function JumpDown({ to, text }: { to: string; text: string }) {
  return <a className="btn jump m-only" href={`#${to}`}>{text} <span aria-hidden="true">↓</span></a>;
}

/** 휴대폰에서 묶음 바로 가기: 단추가 여러 줄로 쌓여 첫 묶음이 밀려나므로 칸 하나로 고른다. 고른 값은 저장하지 않는다 */
export function JumpPick({ label, list }: { label: string; list: readonly (readonly [id: string, name: string])[] }) {
  return (
    <select className="m-only jump-pick" aria-label={`${label} 바로 가기`} value="" onChange={(e) => { location.hash = e.target.value; }}>
      <option value="">바로 가기</option>
      {list.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </select>
  );
}
