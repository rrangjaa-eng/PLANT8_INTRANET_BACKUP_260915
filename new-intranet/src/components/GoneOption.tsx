/**
 * 고르는 칸에 쥔 값이 지금 목록에 없으면(그사이 사용 중지·삭제) 그 값의 선택지를 그대로 둔다.
 * 없으면 브라우저가 첫 선택지를 고른 것처럼 보내, 화면이 쥔 값과 다른 것이 말없이 저장된다(4차 검토 10). 새로 고른 값이면 저장할 때 서버가 까닭을 알리고 다시 고르게 한다.
 * saved: 이미 저장돼 있던 값(그대로 두면 저장되므로 다시 고르라고 하지 않는다)
 */
export function GoneOption({ value, list, name, saved = false }: { value: string | number; list: readonly (string | number)[]; name: string; saved?: boolean }) {
  if (value === "" || list.includes(value)) return null;
  return <option value={value}>{name}{saved ? "" : " (지금은 고를 수 없음, 다시 골라 주세요)"}</option>;
}
