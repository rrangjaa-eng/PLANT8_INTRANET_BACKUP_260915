/** 프로젝트가 목록·합계에 나오는 해: 이월됐으면 이월된 해, 아니면 행사 시작일의 해. a 는 fone_project 별칭("p." 또는 "") */
export const yearSql = (a: string) =>
  `COALESCE((SELECT cy.to_year FROM app_project_carry cy WHERE cy.pro_num = ${a}pro_num), YEAR(${a}project_edate))`;

