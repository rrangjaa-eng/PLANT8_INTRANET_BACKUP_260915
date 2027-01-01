/** 휴대폰에서만 제목 옆에 보이는 「이 화면의 할 일로 내려가기」. 같은 화면 아래 자리로 옮겨 갈 뿐, 누른다고 결재하거나 저장하지 않는다 */
export function JumpDown({ to, text }: { to: string; text: string }) {
  return <a className="btn jump m-only" href={`#${to}`}>{text} <span aria-hidden="true">↓</span></a>;
}
