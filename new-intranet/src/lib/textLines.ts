/** 한 줄에 하나씩 적은 목록 → 배열 (빈 줄·앞뒤 공백·중복 제거). 저장(settings/actions)과 「저장되는 모습」 비교(lib/sameSaved)가 함께 쓴다 */
export function linesOf(v: string): string[] {
  return [...new Set(v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean))];
}
