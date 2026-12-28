/**
 * 프로젝트 번호(사내번호) "[26001] 행사명".
 * 옛 인트라넷에는 자동 채번이 없어 직원이 행사명 앞에 직접 적었다(9/15 자료 125건 모두 이 형식).
 * 새 시스템은 같은 형식을 행사명 앞에 붙여 저장하므로 옛 자료·검색·보고서와 그대로 이어진다.
 *   번호 = 행사 시작일의 연도 두 자리 + 그해 일련번호 세 자리(001부터, 999를 넘으면 자리 늘림). 시작일이 없으면 등록하는 해.
 *   다음 번호 = 그해에 지금까지 내준 가장 큰 번호 + 1 (남아 있는 프로젝트와 발번 기록 app_project_code_seq 중 큰 쪽).
 *   한 번 받은 번호는 바꿀 수 없고, 프로젝트를 지워도 그 번호는 다시 나오지 않는다.
 */
/** 해를 읽을 수 있는 번호의 자릿수(앞 두 자리 = 해, 그 뒤 일련번호). 등록·채번·해 판정은 이 자릿수 이상만 번호로 본다 */
export const CODE_DIGITS = 5;
/** 목록에서 번호로 보여 주는 최소 자릿수 — 옛 세 자리 번호([131])도 번호 칸에 보인다 */
export const LIST_CODE_DIGITS = 3;
const CODE_RE = new RegExp(`^\\s*\\[(\\d{${CODE_DIGITS},})\\]\\s*`);
const LIST_RE = new RegExp(`^\\s*\\[(\\d{${LIST_CODE_DIGITS},})\\]\\s*`);
/** 같은 규칙의 MySQL REGEXP 문자열(따옴표 포함). SQL 쪽은 이 두 값만 쓴다 */
export const LIST_CODE_SQL = `'^[[:space:]]*\\\\[[0-9]{${LIST_CODE_DIGITS},}\\\\][[:space:]]*'`;
export const CODE_SQL = `'^\\\\[[0-9]{${CODE_DIGITS},}\\\\]'`;

export function splitCode(name: string | null | undefined): { code: string; rest: string } {
  const s = name ?? "";
  const m = s.match(CODE_RE);
  return m ? { code: m[1], rest: s.slice(m[0].length) } : { code: "", rest: s };
}

export const composeName = (code: string, rest: string) => (code ? `[${code}] ${rest.trim()}`.trim() : rest.trim());

/** 등록 시각(KST 'YYYY-MM-DD ...')의 연도 두 자리 */
export const yearPrefix = (kst: string) => kst.slice(2, 4);

/**
 * 숫자로 적힌 번호(발번 기록 last_no 26234)에서 그해 일련번호만(234). 그해 번호가 아니면 0.
 * 2000~2009년·2100년은 해가 「05」·「00」이라 숫자로 적으면 앞자리 0이 없다([05001] → 5001, [00001] → 1). 해에서도 그 0을 떼고 견준다.
 */
function serialOf(prefix: string, used: number): number {
  const yy = prefix.replace(/^0+/, ""), s = String(used);
  return s.startsWith(yy) && (!yy || s.length >= yy.length + 3) ? Number(s.slice(yy.length)) : 0;
}

export function nextCode(prefix: string, usedMax: number | null): string {
  const n = (usedMax ? serialOf(prefix, usedMax) : 0) + 1;
  return `${prefix}${String(n).padStart(3, "0")}`;
}

/** 목록의 번호 칸과 같은 규칙으로 행사명에서 번호를 뗀다 (옛 3자리 번호도 인식) */
export function listCode(name: string | null | undefined): { code: string; rest: string } {
  const s = name ?? "";
  const m = s.match(LIST_RE);
  return m ? { code: m[1], rest: s.slice(m[0].length) } : { code: "", rest: s };
}

/** 목록의 행사명 칸에 보이는 꼴: "[26001] 행사명" (번호가 없으면 이름만). 옛 자료의 띄어쓰기 없는 "[26090]행사"도 같은 꼴로 맞춘다. */
export function shownName(name: string | null | undefined): string {
  const { code, rest } = listCode(name);
  return composeName(code, rest) || "(이름 없음)";
}

/* ───── 예전 인트라넷에서 가져온 프로젝트의 번호 정리 ─────
 * 예전 인트라넷은 번호를 손으로 적어 같은 번호가 여러 프로젝트에 붙거나 번호가 빠진다.
 *   - 손으로 적은 다섯 자리 번호(그해 999번까지 찬 뒤에는 긴 번호도, codeReader)가 다른 프로젝트와 겹치지 않으면 그대로 둔다.
 *   - 겹치면 먼저 등록된(pro_num이 작은) 쪽이 번호를 지킨다. 다만 행사일이 있는 프로젝트가 행사일이 빈 프로젝트보다 먼저다
 *     (예전 목록은 행사일이 없으면 보이지 않아, 날짜 없이 저장했다가 다시 등록한 흔적이 같은 번호로 남는다).
 *   - 번호를 못 지킨 프로젝트와 번호가 없는 프로젝트는 그해 가장 큰 번호 뒤로 등록 순서대로 새 번호를 받는다.
 *   - 2027년 번호부터만 손댄다. 해는 손으로 적은 번호의 앞 두 자리, 번호가 없으면 행사 시작일의 해, 그것도 없으면 등록한 해.
 */
export type ImportedRow = { pro_num: number; name: string | null; /** 행사 시작일의 해. 없으면 0 */ year: number; /** 등록한 해. 없으면 0 */ regYear: number };
export type CodePlan = { pro_num: number; oldCode: string; newCode: string; name: string; /** 같은 번호를 지킨 프로젝트. 겹친 것이 아니면(번호가 없었거나 쓸 수 없는 자릿수) null */ holder: number | null };

const FIVE_RE = /^\s*\[(\d{5})\]/;
const ANY_CODE_RE = /^\s*\[(\d+)\]\s*/;
/** 손으로 적은 다섯 자리 번호. 없으면 빈칸. 겹침 판단·발번 기록에는 긴 번호까지 읽는 codeReader 를 쓴다 */
export const fiveCode = (name: string | null | undefined) => (name ?? "").match(FIVE_RE)?.[1] ?? "";
/**
 * 행사명에서 쓸 수 있는 번호를 읽는 함수를 만든다(없으면 빈칸). 다섯 자리이거나, 그해 999번까지 다 쓴 뒤의 긴 번호([271000]부터).
 * 그해 999번이 없는데 적힌 긴 번호와 0으로 시작하는 일련번호([270002])는 잘못 적은 손번호다(채번 repo/projects.maxCodeForYear 와 같은 규칙).
 * names: 함께 보는 행사명 전부
 */
export function codeReader(names: (string | null)[]): (name: string | null | undefined) => string {
  const full = new Set(names.map(fiveCode).filter((c) => c.endsWith("999")).map((c) => c.slice(0, 2)));
  return (name) => {
    const long = (name ?? "").match(/^\s*\[(\d{2}[1-9]\d{3,6})\]/)?.[1] ?? "";
    return fiveCode(name) || (full.has(long.slice(0, 2)) ? long : "");
  };
}
/** 앞의 [번호]를 자릿수와 상관없이 뗀 행사명 (가져오기 기록·중복 찾기에 쓴다) */
export const withoutAnyCode = (name: string | null | undefined) => (name ?? "").replace(ANY_CODE_RE, "");
/** withoutAnyCode 의 SQL 짝(따옴표 포함 REGEXP) */
export const ANY_CODE_SQL = `'^[[:space:]]*\\\\[[0-9]+\\\\][[:space:]]*'`;
/** 새 번호를 붙이기 시작하는 해(두 자리) */
export const RENUMBER_FROM_YY = 27;

export function planImportedCodes(rows: ImportedRow[], otherNames: (string | null)[] = [], fromYY = RENUMBER_FROM_YY): CodePlan[] {
  const codeOf = codeReader([...rows.map((r) => r.name), ...otherNames]);
  const ordered = [...rows].sort((a, b) => Number(a.year <= 0) - Number(b.year <= 0) || a.pro_num - b.pro_num);
  const holderOf = new Map<string, number>();
  const need: { row: ImportedRow; yy: string; holder: number | null }[] = [];
  for (const row of ordered) {
    const code = codeOf(row.name);
    if (code && !holderOf.has(code)) {
      holderOf.set(code, row.pro_num);
      continue;
    }
    const y = row.year >= 2000 ? row.year : row.regYear;
    const yy = code ? code.slice(0, 2) : y >= 2000 ? String(y).slice(2, 4) : "";
    if (yy && Number(yy) >= fromYY) need.push({ row, yy, holder: code ? holderOf.get(code)! : null });
  }
  // 그해 지금까지 쓰인 가장 큰 일련번호
  const last = new Map<string, number>();
  for (const code of [...holderOf.keys(), ...otherNames.map(codeOf).filter(Boolean)]) {
    const yy = code.slice(0, 2);
    last.set(yy, Math.max(last.get(yy) ?? 0, Number(code.slice(2))));
  }
  return need
    .sort((a, b) => a.row.pro_num - b.row.pro_num)
    .map(({ row, yy, holder }) => {
      const n = (last.get(yy) ?? 0) + 1;
      last.set(yy, n);
      const newCode = `${yy}${String(n).padStart(3, "0")}`;
      const name = row.name ?? "";
      return { pro_num: row.pro_num, oldCode: name.match(ANY_CODE_RE)?.[1] ?? "", newCode, name: composeName(newCode, withoutAnyCode(name)), holder };
    });
}
