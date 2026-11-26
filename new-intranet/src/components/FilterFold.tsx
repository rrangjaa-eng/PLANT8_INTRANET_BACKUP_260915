/**
 * 휴대폰 폭에서 검색 조건을 접어 두는 단추. 바로 뒤에 오는 검색 양식(form.filters)을 누를 때마다 펴고 접는다(CSS만으로 동작).
 * PC 폭에서는 단추가 보이지 않고 양식은 늘 펴져 있다. 조건이 걸려 있으면 단추에 표시한다.
 */
export function FilterFold({ id, on }: { id: string; on: boolean }) {
  return (
    <>
      <input type="checkbox" id={id} className="ff" aria-hidden="true" tabIndex={-1} />
      <label htmlFor={id} className="ff-btn btn">검색 조건{on ? <b> · 적용 중</b> : null}</label>
    </>
  );
}
