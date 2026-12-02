/** 받침에 맞춰 조사를 고른다: josa("GIFT", "은는") → "는"(글자 이름으로 읽을 수 없는 영문·기호는 받침 없는 쪽), josa("예금주", "이가") → "가" */
const PAIRS = { 은는: ["은", "는"], 이가: ["이", "가"], 을를: ["을", "를"], 과와: ["과", "와"], 으로: ["으로", "로"] } as const;
/** 숫자를 읽었을 때 받침이 있는 것: 0(영) 1(일) 3(삼) 6(육) 7(칠) 8(팔) */
const DIGIT_FINAL = "013678";
/** 영문 끝 글자를 우리말로 읽었을 때 받침이 있는 것: L(엘) M(엠) N(엔) R(알) */
const ALPHA_FINAL = "lmnr";
export function josa(word: string, kind: keyof typeof PAIRS): string {
  const [withFinal, without] = PAIRS[kind];
  const w = word.replace(/[\s"'」』)\]]+$/g, "");
  const ch = w.charAt(w.length - 1);
  if (!ch) return without;
  const code = ch.charCodeAt(0);
  let final = false;
  let rieul = false;
  if (code >= 0xac00 && code <= 0xd7a3) {
    const j = (code - 0xac00) % 28;
    final = j !== 0;
    rieul = j === 8;
  } else if (/[0-9]/.test(ch)) {
    final = DIGIT_FINAL.includes(ch);
    rieul = ch === "1" || ch === "7" || ch === "8";
  } else if (/[a-z]/i.test(ch)) {
    final = ALPHA_FINAL.includes(ch.toLowerCase());
    rieul = ch.toLowerCase() === "l" || ch.toLowerCase() === "r";
  }
  // 「으로/로」는 ㄹ 받침 뒤에도 「로」
  if (kind === "으로") return final && !rieul ? withFinal : without;
  return final ? withFinal : without;
}
