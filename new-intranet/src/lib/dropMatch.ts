/** 펼침 목록(DropList)에서 입력한 글자로 항목을 추리는 규칙 한 곳. 띄어쓰기·대소문자는 가리지 않는다(ProjectPick 과 같다) */
export const dropNorm = (s: string) => s.normalize("NFC").replace(/\s+/g, "").toLowerCase();

/** 일치하는 항목의 자리. 그 글자로 시작하는 것을 위로, 나머지는 원래 차례. 입력이 없으면 모두 */
export function dropMatches(labels: readonly string[], word: string): number[] {
  const w = dropNorm(word);
  const all = labels.map((_, i) => i);
  if (!w) return all;
  const at = labels.map((l) => dropNorm(l).indexOf(w));
  return [...all.filter((i) => at[i] === 0), ...all.filter((i) => at[i] > 0)];
}

/** 이름에서 일치한 글자의 처음과 끝(굵게 표시할 자리). 띄어쓰기가 달라도 원래 글자의 자리를 찾는다. 없으면 null */
export function dropMark(label: string, word: string): [number, number] | null {
  const w = dropNorm(word);
  if (!w) return null;
  // 원래 글자 하나하나가 다듬은 글자의 어디에 놓이는지 적어 둔다
  let flat = "";
  const from: number[] = [];
  for (let i = 0; i < label.length; i++) {
    const c = dropNorm(label[i]);
    for (let k = 0; k < c.length; k++) from.push(i);
    flat += c;
  }
  const at = flat.indexOf(w);
  return at < 0 ? null : [from[at], from[at + w.length - 1] + 1];
}
