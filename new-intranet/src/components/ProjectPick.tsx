/**
 * 프로젝트 고르기. 열린 프로젝트가 수십 개라 글자로 찾아야 하는데, 찾는 칸은 펼친 목록(DropList) 안에 있다.
 * 예전엔 목록에 찾는 칸이 없어 위에 따로 두었고, 목록에 생긴 뒤에도 남아 한 칸이 두 칸 크기로 보였다(12-30 사용자 지적).
 */
export function ProjectPick({ name, options, defaultValue, required, empty }: {
  name: string;
  options: { value: string; label: string }[];
  defaultValue: string;
  required?: boolean;
  /** 아무것도 고르지 않았을 때의 첫 줄 */
  empty: string;
}) {
  return (
    <select name={name} defaultValue={defaultValue} required={required}>
      <option value="">{empty}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}
