/**
 * 입력 칸의 이름. 꼭 적는 칸(req)의 「*」와 안 적어도 되는 칸(opt)의 「(선택)」을 이름과 다른 색으로 보인다.
 * 이름표(label)는 이름 아래에 칸을 놓는 세로 배치라, 이름과 표시를 한 덩어리(.f-name)로 묶어야 표시만 다음 줄로 떨어지지 않는다.
 * 칸의 이름을 읽는 곳(FormKeeper)도 이 덩어리에서 읽는다.
 */
export function FieldName({ children, req, opt }: { children: React.ReactNode; req?: boolean; opt?: boolean }) {
  return <span className="f-name">{children}{req && <span className="req"> *</span>}{opt && <span className="opt"> (선택)</span>}</span>;
}
