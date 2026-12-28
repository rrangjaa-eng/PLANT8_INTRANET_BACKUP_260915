import { halfWidth } from "./money";

/**
 * 업체 등록 규칙(화면·저장이 함께 쓴다): 비슷한 업체명 찾기, 사업자등록번호 읽기·검사.
 */

/** 업체명 앞뒤에 붙는 법인 표시. 있고 없고는 다른 업체라는 뜻이 아니다 */
const CORP = /주식회사|유한회사|유한책임회사|합자회사|합명회사|\((?:주|유|합|사|재)\)|㈜|㈔/g;

/** 견줄 때 쓰는 업체명: 법인 표시·띄어쓰기·문장 부호를 빼고, 전각 글자는 반각으로, 영문은 소문자로 */
export const nameKey = (name: string) =>
  halfWidth(name).replace(CORP, "").toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** 글자 하나를 넣거나 빼거나 바꾸면 같아지는가 */
function oneApart(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}

/**
 * 비슷한 업체명인가: 법인 표시·띄어쓰기를 빼면 같거나, 한쪽이 다른 쪽을 품거나(「가나기획」·「가나기획실」),
 * 한 글자만 다르다(「삼성전저」·「삼성전자」). 짧은 이름은 우연히 겹치기 쉬워, 품는 것은 두 글자·한 글자 차이는 네 글자부터 본다.
 */
export function similarName(a: string, b: string): boolean {
  const [x, y] = [nameKey(a), nameKey(b)];
  if (!x || !y) return false;
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  if (s.length >= 2 && l.includes(s) && s.length * 2 >= l.length) return true;
  return s.length >= 4 && oneApart(s, l);
}

const CHECK = [1, 3, 7, 1, 3, 7, 1, 3, 5];

/** 사업자등록번호를 숫자 10자리로. 빈 칸은 "", 10자리가 아니거나 검증 숫자가 틀리면 null(잘못 적음) */
export function readBizNo(raw: string): string | null {
  const t = halfWidth(raw).replace(/[\s\-‐-―]/g, "");
  if (!t) return "";
  if (!/^\d{10}$/.test(t) || /^0+$/.test(t)) return null;
  const d = [...t].map(Number);
  // 국세청 검증식: 앞 9자리에 정해진 수를 곱해 더하고, 아홉째 자리×5 의 십의 자리를 더한다
  const sum = CHECK.reduce((a, w, i) => a + w * d[i], 0) + Math.floor((d[8] * 5) / 10);
  return (10 - (sum % 10)) % 10 === d[9] ? t : null;
}

/** 화면에 보이는 꼴: 123-45-67891 */
export const showBizNo = (v: string | null | undefined) => (v && /^\d{10}$/.test(v) ? `${v.slice(0, 3)}-${v.slice(3, 5)}-${v.slice(5)}` : v ?? "");

/** 「위와 다른 업체입니다」 표시 칸의 이름. 값은 화면이 보여 준 비슷한 곳의 번호들(쉼표) */
export const SIMILAR_OK = "similar_ok";
/** 저장 폼에 담겨 온 확인 표시. 길이를 자르지 않는다: 비슷한 곳이 많으면 뒤쪽 번호가 잘려, 표시해도 계속 다시 물었다 */
export const similarOk = (fd: FormData) => String(fd.get(SIMILAR_OK) ?? "");
/** 비슷한 곳 가운데 저장하는 사람이 아직 보고 확인하지 않은 것 */
export function similarLeft<T extends { num: number }>(hits: T[], ok: string): T[] {
  const seen = new Set(ok.split(",").map(Number));
  return hits.filter((h) => !seen.has(h.num));
}
/** 아직 확인하지 않은 비슷한 이름이 있을 때의 안내 */
export const similarNote = (names: string[], what: string) => {
  const u = [...new Set(names.map((n) => n.trim()))];
  return `비슷한 이름의 ${what}가 이미 있습니다: ${u.slice(0, 5).map((n) => `「${n}」`).join(", ")}${u.length > 5 ? ` 외 ${u.length - 5}곳` : ""}. 같은 ${what}면 목록에서 찾아 써 주시고, 다른 ${what}면 이름 칸 아래의 「위와 다른 ${what}입니다」에 표시한 뒤 저장해 주세요.`;
};
