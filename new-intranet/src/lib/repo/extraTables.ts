import { CODE_SQL } from "../projectCode";
import { yearOfDateSql } from "../dates";

/*
 * 파일 이름과 달리 새 표(app_*)의 정의는 여기 없다(정의는 sql/ 폴더, 적용은 lib/schema.ts).
 * 이 파일에는 프로젝트가 속하는 해를 고르는 SQL 조각 두 개(yearSql·baseYearSql)만 있다.
 */

/**
 * 프로젝트가 목록·합계에 나오는 해: 이월됐으면 이월된 해, 아니면 행사 시작일의 해. a 는 fone_project 별칭("p." 또는 "").
 * 행사일이 아직 없으면 프로젝트 번호 앞 두 자리의 해([26057] → 2026)로 본다.
 * 예전에는 어느 해에도 속하지 않아 년도를 「전체」로 해야만 보였다. 옛 세 자리 번호([131])는 해를 알 수 없어 그대로 둔다.
 */
export const yearSql = (a: string) => `COALESCE((SELECT cy.to_year FROM app_project_carry cy WHERE cy.pro_num = ${a}pro_num), ${baseYearSql(a)})`;

/**
 * 이월을 빼고 본 프로젝트의 해: 행사 시작일의 해(범위 안일 때만), 없으면 번호 앞 두 자리의 해.
 * JS 쪽 같은 규칙: carryRules.baseYearOf. 날짜의 해는 dates.yearOfDateSql, 번호 앞 빈칸은 탭까지 지운다(JS \s 와 같게).
 * 두 판이 같은 답인지 tests/money-pairs.test.ts 가 DB의 모든 프로젝트와 끝값(1985·1999·2100·탭)으로 본다 (K3-15)
 */
export const baseYearSql = (a: string) => {
  const name = `REGEXP_REPLACE(${a}project_name, '^[[:space:]]+', '')`;
  return `COALESCE(${yearOfDateSql(`${a}project_edate`)},
    CASE WHEN ${name} REGEXP ${CODE_SQL} THEN 2000 + CAST(SUBSTRING(${name}, 2, 2) AS UNSIGNED) END)`;
};

