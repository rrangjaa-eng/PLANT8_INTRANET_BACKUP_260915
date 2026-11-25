/**
 * 프로젝트 번호(사내번호) "[26001] 행사명".
 * 옛 인트라넷에는 자동 채번이 없어 직원이 행사명 앞에 직접 적었다(9/15 자료 125건 모두 이 형식).
 * 새 시스템은 같은 형식을 행사명 앞에 붙여 저장하므로 옛 자료·검색·보고서와 그대로 이어진다.
 *   번호 = 등록일(한국 시간) 연도 두 자리 + 그해 일련번호 세 자리(001부터, 999를 넘으면 자리 늘림)
 *   다음 번호 = 그해 접두어로 이미 쓰인 가장 큰 번호 + 1 → 옮겨 온 옛 자료 뒤로 이어지고, 해가 바뀌면 YY001부터.
 */
const CODE_RE = /^\s*\[(\d{5,})\]\s*/;

export function splitCode(name: string | null | undefined): { code: string; rest: string } {
  const s = name ?? "";
  const m = s.match(CODE_RE);
  return m ? { code: m[1], rest: s.slice(m[0].length) } : { code: "", rest: s };
}

export const composeName = (code: string, rest: string) => (code ? `[${code}] ${rest.trim()}`.trim() : rest.trim());

/** 등록 시각(KST 'YYYY-MM-DD ...')의 연도 두 자리 */
export const yearPrefix = (kst: string) => kst.slice(2, 4);

export function nextCode(prefix: string, usedMax: number | null): string {
  const used = usedMax ? String(usedMax) : "";
  const n = used.length >= prefix.length + 3 && used.startsWith(prefix) ? Number(used.slice(prefix.length)) + 1 : 1;
  return `${prefix}${String(n).padStart(3, "0")}`;
}

/** 직접 적는 번호: 숫자 5자리 (연도 2자리 + 일련번호 3자리) */
export const validCode = (c: string) => /^\d{5}$/.test(c);
