/** 전체 찾기 칸: 어느 화면에서든 /search 로 보낸다. label 은 한 화면에 칸이 둘일 때(찾기 화면) 화면 읽기 프로그램이 가려 읽게 하는 이름 */
export function SearchBox({ q = "", label = "통합 검색" }: { q?: string; label?: string }) {
  return (
    <form method="GET" action="/search" role="search" aria-label={label} className="search-box noprint">
      <input type="search" name="q" defaultValue={q} aria-label={label} placeholder="행사명, 업체, 담당자, 번호, 금액" maxLength={100} />
      <button className="btn" type="submit">검색</button>
    </form>
  );
}
