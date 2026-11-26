import { exec } from "../db";

/**
 * 이월·지급예정일·회계 원장 대조표가 쓰는 app_ 표 (sql/007_carry_ledger_due.sql).
 * 배포만 다시 하고 표 만들기를 빠뜨려도 화면이 열리도록 처음 쓸 때 스스로 만든다.
 * 표 만들기는 진행 중인 트랜잭션을 끝내 버리므로, 반드시 트랜잭션을 시작하기 전에 부른다.
 */
const DDL = [
  `CREATE TABLE IF NOT EXISTS app_payment_due (
     pay_num INT NOT NULL PRIMARY KEY,
     due_date DATE NOT NULL,
     updated_by VARCHAR(45) NOT NULL DEFAULT '',
     updated_at DATETIME NOT NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS app_project_carry (
     pro_num INT NOT NULL PRIMARY KEY,
     to_year INT NULL,
     kept_year INT NULL,
     by_id VARCHAR(45) NOT NULL DEFAULT '',
     by_name VARCHAR(45) NOT NULL DEFAULT '',
     updated_at DATETIME NOT NULL,
     KEY idx_to_year (to_year)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
  `CREATE TABLE IF NOT EXISTS app_ledger (
     pro_num INT NOT NULL,
     year INT NOT NULL,
     sales BIGINT NULL,
     cost BIGINT NULL,
     memo VARCHAR(300) NOT NULL DEFAULT '',
     by_id VARCHAR(45) NOT NULL DEFAULT '',
     by_name VARCHAR(45) NOT NULL DEFAULT '',
     updated_at DATETIME NOT NULL,
     PRIMARY KEY (pro_num, year),
     KEY idx_year (year)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`,
];

let ready: Promise<void> | null = null;
export function ensureExtraTables(): Promise<void> {
  ready ??= (async () => {
    for (const sql of DDL) await exec(sql);
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

/** 프로젝트가 목록·합계에 나오는 해: 이월됐으면 이월된 해, 아니면 행사 시작일의 해. a 는 fone_project 별칭("p." 또는 "") */
export const yearSql = (a: string) =>
  `COALESCE((SELECT cy.to_year FROM app_project_carry cy WHERE cy.pro_num = ${a}pro_num), YEAR(${a}project_edate))`;

