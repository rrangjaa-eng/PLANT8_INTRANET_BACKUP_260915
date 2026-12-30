/**
 * 목록 표의 머리글 정렬.
 * 머리글을 한 번 누르면 오름차순, 두 번 누르면 내림차순, 세 번 누르면 원래 순서로 돌아간다.
 * 정렬은 주소(sort·dir)에 담아 서버 쿼리에서 한다. 쪽이 나뉜 목록도 전체 자료를 기준으로 정렬되고,
 * 검색·쪽 이동·저장 뒤에도 유지된다.
 */
import { YEAR_MAX, YEAR_MIN } from "./dates";
import { noSpaceSql, teamNameSql } from "./roleSql";
export type SortDir = "asc" | "desc";
export type Sort = { key: string; dir: SortDir };

/** 주소의 sort·dir 값. 그 표에 없는 칸 이름이면 정렬하지 않는다(원래 순서). */
export function parseSort(q: { sort?: string; dir?: string }, keys: Record<string, unknown>): Sort | undefined {
  const key = q.sort ?? "";
  if (!key || !Object.prototype.hasOwnProperty.call(keys, key)) return undefined;
  return { key, dir: q.dir === "desc" ? "desc" : "asc" };
}

/** 주소에 실을 값 (정렬이 없으면 아무것도 싣지 않는다) */
export const sortParams = (s: Sort | undefined): { sort?: string; dir?: string } => (s ? { sort: s.key, dir: s.dir } : {});

/** 같은 머리글을 다시 눌렀을 때의 다음 상태: 없음 → 오름차순 → 내림차순 → 없음 */
export function nextSort(cur: Sort | undefined, key: string): Sort | undefined {
  if (!cur || cur.key !== key) return { key, dir: "asc" };
  return cur.dir === "asc" ? { key, dir: "desc" } : undefined;
}

/**
 * ORDER BY 뒤에 올 글. cols 는 칸 이름 → SQL 식(코드에 적어 둔 것만 쓰므로 주소 값이 쿼리에 섞이지 않는다).
 * 빈 값(NULL·빈 글자)은 오름차순·내림차순 모두 맨 뒤로 보내고, 값이 같은 줄은 원래 순서를 따른다.
 */
export function orderSql(sort: Sort | undefined, cols: Record<string, string>, fallback: string): string {
  const expr = sort && Object.prototype.hasOwnProperty.call(cols, sort.key) ? cols[sort.key] : "";
  if (!sort || !expr) return fallback;
  const dir = sort.dir === "desc" ? "DESC" : "ASC";
  return expr
    .split(/\s*;;\s*/)
    .map((e) => `(${e}) IS NULL, (${e}) ${dir}`)
    .concat(fallback)
    .join(", ");
}

/** 머리글 정렬 칸 하나의 값. 여러 값이면 앞의 것부터 견준다 */
export type SortValue = string | number | null | undefined;

/**
 * orderSql 의 JS 짝: 화면이 계산해 만든 목록(이월 후보·회계 원장 대조표)을 같은 규칙으로 정렬한다.
 * 빈 값(null·빈 글자)은 오름차순·내림차순 모두 맨 뒤, 같은 값은 원래 순서. 정렬이 없으면 받은 순서 그대로.
 */
export function sortList<T>(list: T[], sort: Sort | undefined, cols: Record<string, (x: T) => SortValue>): T[] {
  const get = sort && Object.prototype.hasOwnProperty.call(cols, sort.key) ? cols[sort.key] : undefined;
  if (!sort || !get) return list;
  const sign = sort.dir === "desc" ? -1 : 1;
  const blank = (v: SortValue) => v === null || v === undefined || v === "";
  return [...list].sort((a, b) => {
    const [x, y] = [get(a), get(b)];
    if (blank(x) || blank(y)) return Number(blank(x)) - Number(blank(y));
    return sign * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "ko"));
  });
}

/**
 * 「일부만 적어도 찾기」(LIKE)에 넣을 값. 검색어 안의 % 와 _ 는 글자 그대로 찾는다
 * (예전에는 "_" 나 "%" 만 적으면 조건이 없는 것처럼 전부 나왔다).
 */
export const likeOf = (v: string) => `%${v.trim().replace(/[\\%_]/g, "\\$&")}%`;

/**
 * 띄어쓰기를 무시하고 찾기: "LGCNS" 로 "LG CNS" 를, "LG CNS" 로 "LGCNS" 를 찾는다.
 * 조건은 looseSql(칸), 값은 looseOf(검색어)로 짝지어 쓴다.
 */
/** 띄어쓰기를 모두 지운 값. JS 의 \s 와 SQL 의 noSpaceSql(roles.EDGE_SPACE)은 같은 글자 모음이다(얇은 빈칸·전각 빈칸까지). 한쪽 모음만 좁으면 같은 이름을 못 알아본다 */
export const tightOf = (v: string) => v.replace(/\s+/g, "");
export const tightSql = noSpaceSql;
export const looseSql = (col: string) => `${tightSql(col)} LIKE ?`;
export const looseOf = (v: string) => `%${tightOf(v).replace(/[\\%_]/g, "\\$&")}%`;

/** looseSql·looseOf 의 JS 짝: 띄어쓰기·대소문자를 무시하고 text 안에 q 가 있는가. q 가 비면 늘 맞다 */
export const looseHas = (text: string | null | undefined, q: string) => {
  const flat = (v: string) => v.replace(/\s+/g, "").toLowerCase();
  return flat(text ?? "").includes(flat(q));
};

/** 조건 한 토막: SQL 과 그 자리의 값 */
export type Cond = { sql: string; params: unknown[] };
/** 띄어쓰기를 무시하고 찾는 조건 한 토막 (looseSql 과 looseOf 의 짝) */
export const looseIs = (col: string, v: string): Cond => ({ sql: looseSql(col), params: [looseOf(v)] });
/** 하나라도 맞으면 (목록마다 「찾는 말」 any 조건). null 은 찾지 않는 칸 */
export function anyOf(list: (Cond | null)[]): Cond {
  const on = list.filter((c): c is Cond => !!c);
  return on.length ? { sql: `(${on.map((c) => c.sql).join(" OR ")})`, params: on.flatMap((c) => c.params) } : { sql: "1=0", params: [] };
}

/** 시작일·종료일을 거꾸로 넣었으면 바꿔서 돌려준다 (한 건도 안 나오는 대신 그 기간을 찾는다) */
export function orderRange<T>(from: T | null, to: T | null, cmp: (a: T, b: T) => number): [T | null, T | null] {
  return from && to && cmp(from, to) > 0 ? [to, from] : [from, to];
}

/** 글자 칸: 앞뒤 빈칸(JS trim 과 같은 글자 모음, roleSql.teamNameSql)을 떼고 빈 글자는 빈 값으로 */
export const sqlText = (col: string) => `NULLIF(${teamNameSql(col)}, '')`;
/** "2026.09.01" · "2026-09-01" · "2026.09.01-2026.09.03"(기간은 시작일) 글자 칸을 날짜로 */
export const sqlDate = (col: string) => {
  // 맨 앞의 날짜 토막만 읽는다. 글자 수(10자)로 자르면 0 을 채우지 않은 기간(「2026.2.7-2026.2.9」)을 읽지 못했다.
  // 날짜 꼴이 아니면 토막이 없어 NULL 이다: 빈 칸·잘못 적힌 날짜를 DB 종류·설정에 따라 0000-00-00 으로 읽어 맨 앞에 오는 일이 없다
  return `STR_TO_DATE(REGEXP_REPLACE(REGEXP_SUBSTR(${teamNameSql(col)}, '^[0-9]{4}[./-][0-9]{1,2}[./-][0-9]{1,2}(?![0-9])'), '[/-]', '.'), '%Y.%m.%d')`;
};
/** 글자 금액을 숫자로 (규칙은 money.ts 의 storedAmount 와 한 곳) */
export { sqlMoney } from "./money";

/**
 * 행사가 끝나는 날(DATE, 못 읽으면 NULL). dates.eventEndIso 의 SQL 짝: 기간이면 끝일, 하루면 그날. 두 판이 같은 답인지 tests/multi-user-queue.test.ts 가 본다.
 * 모양이 맞는 값만 날짜로 바꾼다(날짜가 아닌 글자를 바꾸다 나는 경고·오류를 만들지 않게).
 */
export const eventEndSql = (col: string) => {
  const D = "[0-9]{4}[./-][0-9]{1,2}[./-][0-9]{1,2}";
  const v = teamNameSql(col);
  // 받아들이는 해도 parseYmd 와 같게: 범위 밖이면 읽을 수 없는 날짜
  const day = (re: string) => {
    const s = `REGEXP_SUBSTR(${v}, '${re}')`;
    return `CASE WHEN CAST(LEFT(${s}, 4) AS UNSIGNED) BETWEEN ${YEAR_MIN} AND ${YEAR_MAX} THEN STR_TO_DATE(REGEXP_REPLACE(${s}, '[/-]', '.'), '%Y.%m.%d') END`;
  };
  return `CASE WHEN ${v} REGEXP '^${D}([[:space:]]*[-~][[:space:]]*${D})?$' THEN COALESCE(${day(`${D}$`)}, ${day(`^${D}`)}) END`;
};
