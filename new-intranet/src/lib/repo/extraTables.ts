import { CODE_SQL } from "../projectCode";

/**
 * 프로젝트가 목록·합계에 나오는 해: 이월됐으면 이월된 해, 아니면 행사 시작일의 해. a 는 fone_project 별칭("p." 또는 "").
 * 행사일이 아직 없으면 프로젝트 번호 앞 두 자리의 해([26057] → 2026)로 본다 (사용자 결정 2026-11-26).
 * 예전에는 어느 해에도 속하지 않아 년도를 「전체」로 해야만 보였다. 옛 세 자리 번호([131])는 해를 알 수 없어 그대로 둔다.
 */
export const yearSql = (a: string) => `COALESCE((SELECT cy.to_year FROM app_project_carry cy WHERE cy.pro_num = ${a}pro_num), ${baseYearSql(a)})`;

/** 이월을 빼고 본 프로젝트의 해: 행사 시작일의 해, 없으면 번호 앞 두 자리의 해. (JS 쪽 같은 규칙: carryRules.baseYearOf) */
export const baseYearSql = (a: string) =>
  `COALESCE(NULLIF(YEAR(${a}project_edate), 0),
    CASE WHEN TRIM(${a}project_name) REGEXP ${CODE_SQL} THEN 2000 + CAST(SUBSTRING(TRIM(${a}project_name), 2, 2) AS UNSIGNED) END)`;

