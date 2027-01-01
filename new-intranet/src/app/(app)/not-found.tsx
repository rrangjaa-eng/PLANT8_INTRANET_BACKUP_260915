export default function NotFound() {
  return (
    <div className="oops">
      <b className="no" aria-hidden="true">404</b>
      <h1>존재하지 않는 주소입니다</h1>
      <p>주소가 바뀌었거나 잘못 입력되었습니다.</p>
      <div className="row-actions"><a className="btn primary" href="/projects">프로젝트 목록으로</a></div>
    </div>
  );
}
