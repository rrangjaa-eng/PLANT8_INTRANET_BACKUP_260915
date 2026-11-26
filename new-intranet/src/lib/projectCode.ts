/**
 * 프로젝트 번호(사내번호) "[26001] 행사명".
 * 옛 인트라넷에는 자동 채번이 없어 직원이 행사명 앞에 직접 적었다(9/15 자료 125건 모두 이 형식).
 * 새 시스템은 같은 형식을 행사명 앞에 붙여 저장하므로 옛 자료·검색·보고서와 그대로 이어진다.
 *   번호 = 행사 시작일의 연도 두 자리 + 그해 일련번호 세 자리(001부터, 999를 넘으면 자리 늘림). 시작일이 없으면 등록하는 해.
 *   다음 번호 = 그해에 지금까지 내준 가장 큰 번호 + 1 (남아 있는 프로젝트와 발번 기록 app_project_code_seq 중 큰 쪽).
 *   한 번 받은 번호는 바꿀 수 없고, 프로젝트를 지워도 그 번호는 다시 나오지 않는다. (사용자 결정 2026-11-25)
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

/** 목록의 번호 칸과 같은 규칙으로 행사명에서 번호를 뗀다 (옛 3자리 번호도 인식) */
export function listCode(name: string | null | undefined): { code: string; rest: string } {
  const s = name ?? "";
  const m = s.match(/^\s*\[(\d{3,})\]\s*/);
  return m ? { code: m[1], rest: s.slice(m[0].length) } : { code: "", rest: s };
}

/** 목록의 행사명 칸에 보이는 꼴: "[26001] 행사명" (번호가 없으면 이름만). 옛 자료의 띄어쓰기 없는 "[26090]행사"도 같은 꼴로 맞춘다. */
export function shownName(name: string | null | undefined): string {
  const { code, rest } = listCode(name);
  return composeName(code, rest) || "(이름 없음)";
}
