/**
 * 전환 뒤 DB 장치: 중복·연결 제약.
 *
 * 병행 기간에는 예전 인트라넷 자료가 15분마다 들어오고, 예전 표 모양(중복·연결 제약 없음)을 그대로 따라야 해서 걸지 않는다.
 * 전환이 끝나면 새 인트라넷만 쓰므로, 앱 검사가 빠져도 DB가 막도록 건다:
 *   - 직원 아이디 하나에 한 줄(같은 아이디 두 줄이면 비밀번호 하나를 같이 쓴다), 클라이언트 코드·카드번호 하나에 한 줄, 대분류 안 소분류 이름 하나에 한 줄
 *   - 새 표(app_*)가 가리키는 업체·페이먼트·프로젝트·카드가 없어지면 그 기록도 함께 지워지고(CASCADE),
 *     페이먼트에 묶인 견적 줄은 지울 수 없다(RESTRICT. 지운 줄을 가리키는 페이먼트가 이미 있으면 치우지 않고 알린다:
 *     치우면 그 페이먼트의 실행가 합계가 남은 줄만으로 보이게 된다. rules.linkedExecSum 은 그런 페이먼트의 합계를 「없음」으로 본다)
 * app_member_auth(비밀번호)는 직원표와 글자 모양(utf8mb4/utf8mb3)이 달라 연결 제약을 걸 수 없다. 직원 삭제가 한 트랜잭션으로 함께 지운다.
 *
 * 거는 때: 전환 끝(scripts/sync-job.ts fullReplace)과, 전환이 끝난 뒤 표 맞추기(schema.applySchema)마다. 이미 있으면 아무것도 안 한다.
 * 겹친 아이디·코드가 있으면 그 장치만 걸지 않고 알린다(12-17 사용자 결정: 전환은 끝내고 겹친 것만 알림). 고치면 다음 회차에 걸린다.
 * 멈춘 전환을 다시 할 때(덤프로 옛 표를 갈아 끼움)는 먼저 모두 뺀다(dropCutoverConstraints).
 * tests/constraints.test.ts 가 로컬 DB에서 걸고 빼고, 겹침을 알리는지 본다.
 */
import type { Connection, Pool, PoolConnection } from "mysql2/promise";
import { PAYMENT_TABLES } from "./paymentTables";
import { RESERVE_CLIENT_REFS, RESERVE_PROJECT_REFS } from "./reserveRules";
import { josa } from "./josa";
import { teamNameSql } from "./roleSql";

type Queryable = Pool | PoolConnection | Connection;
const all = async <T>(c: Queryable, sql: string, params: unknown[] = []) => ((await c.query(sql, params)) as unknown as [T[]])[0];

/**
 * cols: 함께 겹치지 않아야 하는 칸들 (소분류 이름은 대분류 안에서만 겹치지 않으면 된다).
 * 겹치는지는 화면이 같은 것으로 보는 규칙(앞뒤 빈칸·탭 무시)으로 센다. DB 의 고유 장치는 탭이 붙은 값을 다른 값으로 보아 그대로 걸린다.
 * num: 글자로 적힌 번호 칸(「07」과 「7」은 같은 대분류)
 */
export type UniqueRule = { kind: "unique"; table: string; name: string; cols: string[]; num?: string; label: string };
export type LinkRule = {
  kind: "fk"; table: string; name: string; col: string; ref: string; refCol: string; onDelete: "CASCADE" | "RESTRICT"; label: string;
  /** 가리키는 곳이 없어진 기록: clean = 지우고 건다(쓰이지 않는 기록), report = 지우지 않고 장치를 미룬 채 알린다(지우면 뜻이 바뀌는 기록) */
  orphans: "clean" | "report";
  /** report 일 때 알림에 쓰는 말: 없어진 것의 이름(「지워진 견적 줄」)과 어떻게 고치면 걸리는지 */
  report?: { gone: string; fix: string };
};
export type ConstraintRule = UniqueRule | LinkRule;

const fk = (table: string, col: string, ref: string, refCol: string, onDelete: LinkRule["onDelete"], label: string, orphans: LinkRule["orphans"] = "clean", report?: LinkRule["report"]): LinkRule => ({
  kind: "fk", table, col, ref, refCol, onDelete, label, orphans, report, name: `fk_${table.replace(/^app_/, "")}_${col}`.slice(0, 64),
});

const reserveOrphan = (gone: string) => ({ gone, fix: "「리저브」(관리팀)에서 그 기록의 클라이언트·프로젝트를 다시 선택하면 다음 회차에 걸립니다." });

export const CUTOVER_CONSTRAINTS: ConstraintRule[] = [
  { kind: "unique", table: "fone_member", name: "uq_member_id", cols: ["neo_id"], label: "직원 아이디" },
  { kind: "unique", table: "fone_client", name: "uq_client_code", cols: ["partner_id"], label: "클라이언트 코드" },
  // 앱은 같은 카드번호·같은 대분류 안 같은 소분류 이름을 막는다(masters.assertCardNumberFree·소분류 이름 검사). 전환 뒤에는 DB도 막는다
  { kind: "unique", table: "fone_card", name: "uq_card_num", cols: ["card_num"], label: "카드번호" },
  { kind: "unique", table: "REPORT_CATEGORY2", name: "uq_cate2_title", cols: ["CATE_NUM", "SUBCATE_TIT"], num: "CATE_NUM", label: "대분류 안 소분류 이름" },
  fk("app_partner_account", "partner_num", "fone_partners", "num", "CASCADE", "업체에 나눠 둔 계좌"),
  fk("app_partner_info", "partner_num", "fone_partners", "num", "CASCADE", "업체 사업자등록번호·사용 중지"),
  fk("app_card_return", "card_use_num", "CARD_USED", "num", "CASCADE", "프로젝트에서 떼어 낸 법인카드 표시"),
  ...PAYMENT_TABLES.map((t) => fk(t.table, "pay_num", "QUOTATION_PAYMENT", "num", "CASCADE", t.label)),
  fk("app_payment_line", "line_num", "QUOTATION_LINE", "num", "RESTRICT", "페이먼트에 묶인 견적 항목", "report", { gone: "삭제된 견적 항목", fix: "그 페이먼트를 삭제하고 다시 등록하면 다음 회차에 걸립니다." }),
  fk("app_line_order", "num", "QUOTATION_LINE", "num", "CASCADE", "견적 항목 순서"),
  fk("app_line_auto", "num", "QUOTATION_LINE", "num", "CASCADE", "자동 조정 항목 표시"),
  fk("app_project_carry", "pro_num", "fone_project", "pro_num", "CASCADE", "이월 기록"),
  fk("app_ledger", "pro_num", "fone_project", "pro_num", "CASCADE", "회계 원장 대조표"),
  fk("app_invoice_extra", "pro_num", "fone_project", "pro_num", "CASCADE", "계산서 발행처·메모"),
  fk("app_project_time", "pro_num", "fone_project", "pro_num", "CASCADE", "행사 시간"),
  fk("app_project_member", "pro_num", "fone_project", "pro_num", "CASCADE", "행사 참여 직원"),
  fk("app_calendar_member", "cal_id", "app_calendar", "id", "CASCADE", "캘린더 일정 참여 직원"),
  fk("app_card_off", "card_id", "fone_card", "num", "CASCADE", "카드 사용 중지 표시"),
  // 리저브 장부는 돈 기록이라 가리키는 클라이언트·프로젝트가 없어져도 지우지 않는다(RESTRICT · report). 화면 삭제는 repo 쪽이 먼저 막는다
  ...RESERVE_CLIENT_REFS.map((r) => fk(r.table, r.col, "fone_client", "num", "RESTRICT", "리저브 계산서의 클라이언트", "report", reserveOrphan("삭제된 클라이언트"))),
  ...RESERVE_PROJECT_REFS.map((r) => fk(r.table, r.col, "fone_project", "pro_num", "RESTRICT", `리저브 장부의 프로젝트(${r.table}.${r.col})`, "report", reserveOrphan("삭제된 프로젝트"))),
];

async function tablesOf(c: Queryable): Promise<Set<string>> {
  return new Set((await all<{ t: string }>(c, "SELECT TABLE_NAME t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()")).map((r) => r.t));
}
async function present(c: Queryable): Promise<Set<string>> {
  const r = await all<{ t: string; n: string }>(
    c,
    `SELECT TABLE_NAME t, CONSTRAINT_NAME n FROM information_schema.TABLE_CONSTRAINTS
     WHERE TABLE_SCHEMA = DATABASE() AND CONSTRAINT_TYPE IN ('UNIQUE', 'FOREIGN KEY')`,
  );
  return new Set(r.map((x) => `${x.t}.${x.n}`));
}

export type ConstraintResult = { added: string[]; cleaned: string[]; problems: string[] };

/**
 * 빠진 장치를 건다. 연결 제약 전에는 가리키는 곳이 없어진 기록(남아도 쓰이지 않는 것)을 지우고 그 수를 돌려준다.
 * 겹친 값이 있는 고유 장치는 걸지 않고 problems 에 적는다.
 */
export async function ensureCutoverConstraints(c: Queryable): Promise<ConstraintResult> {
  const out: ConstraintResult = { added: [], cleaned: [], problems: [] };
  const tables = await tablesOf(c);
  const have = await present(c);
  for (const r of CUTOVER_CONSTRAINTS) {
    if (!tables.has(r.table) || (r.kind === "fk" && !tables.has(r.ref))) continue;
    if (have.has(`${r.table}.${r.name}`)) continue;
    if (r.kind === "unique") {
      const cols = r.cols.map((x) => `\`${x}\``).join(", ");
      const key = r.cols.map((x, i) => `${x === r.num ? `CAST(${teamNameSql(`\`${x}\``)} AS SIGNED)` : teamNameSql(`\`${x}\``)} k${i}`).join(", ");
      const ks = r.cols.map((_, i) => `k${i}`).join(", ");
      const dup = await all<{ v: string; n: number }>(
        c,
        `SELECT CONCAT_WS(' / ', ${ks}) v, COUNT(*) n FROM (SELECT ${key} FROM \`${r.table}\` WHERE ${r.cols.map((x) => `\`${x}\` IS NOT NULL`).join(" AND ")}) x GROUP BY ${ks} HAVING COUNT(*) > 1 ORDER BY ${ks} LIMIT 20`,
      );
      if (dup.length) {
        out.problems.push(`${r.label}${josa(r.label, "이가")} 겹쳐 「${r.label} 하나에 한 건」 장치를 걸지 못했습니다: ${dup.map((d) => `「${d.v}」 ${d.n}건`).join(", ")}. 한 건만 남도록 수정하면 다음 회차에 걸립니다.`);
        continue;
      }
      await c.query(`ALTER TABLE \`${r.table}\` ADD UNIQUE KEY \`${r.name}\` (${cols})`);
    } else if (r.orphans === "report") {
      const lost = await all<{ v: string; n: number }>(
        c,
        `SELECT x.\`${r.col}\` v, COUNT(*) n FROM \`${r.table}\` x LEFT JOIN \`${r.ref}\` p ON p.\`${r.refCol}\` = x.\`${r.col}\` WHERE x.\`${r.col}\` IS NOT NULL AND p.\`${r.refCol}\` IS NULL GROUP BY x.\`${r.col}\` ORDER BY x.\`${r.col}\` LIMIT 20`,
      );
      if (lost.length) {
        out.problems.push(`${r.label}: ${r.report?.gone ?? `삭제된 ${r.ref}`}(${lost.map((d) => `${d.v}번`).join(", ")})을 가리키는 기록이 있어 「연결된 자료 삭제 방지」 장치를 걸지 못했습니다. ${r.report?.fix ?? ""}`.trim());
        continue;
      }
      await c.query(
        `ALTER TABLE \`${r.table}\` ADD CONSTRAINT \`${r.name}\` FOREIGN KEY (\`${r.col}\`) REFERENCES \`${r.ref}\` (\`${r.refCol}\`) ON DELETE ${r.onDelete}`,
      );
    } else {
      const [res] = (await c.query(
        `DELETE x FROM \`${r.table}\` x LEFT JOIN \`${r.ref}\` p ON p.\`${r.refCol}\` = x.\`${r.col}\` WHERE x.\`${r.col}\` IS NOT NULL AND p.\`${r.refCol}\` IS NULL`,
      )) as unknown as [{ affectedRows: number }];
      if (res.affectedRows) out.cleaned.push(`${r.label} ${res.affectedRows}건(가리키던 곳이 없어짐)`);
      await c.query(
        `ALTER TABLE \`${r.table}\` ADD CONSTRAINT \`${r.name}\` FOREIGN KEY (\`${r.col}\`) REFERENCES \`${r.ref}\` (\`${r.refCol}\`) ON DELETE ${r.onDelete}`,
      );
    }
    out.added.push(`${r.table}.${r.name}`);
  }
  return out;
}

/** 멈춘 전환을 다시 하기 전에(옛 표를 덤프로 갈아 끼우기 전에) 모두 뺀다. 돌려주는 값 = 뺀 장치 이름 */
export async function dropCutoverConstraints(c: Queryable): Promise<string[]> {
  const have = await present(c);
  const out: string[] = [];
  for (const r of CUTOVER_CONSTRAINTS) {
    if (!have.has(`${r.table}.${r.name}`)) continue;
    await c.query(r.kind === "unique" ? `ALTER TABLE \`${r.table}\` DROP INDEX \`${r.name}\`` : `ALTER TABLE \`${r.table}\` DROP FOREIGN KEY \`${r.name}\``);
    out.push(`${r.table}.${r.name}`);
  }
  return out;
}

/** 아직 걸리지 않은 장치(전환이 끝났는데 남아 있으면 겹친 값이 있는 것). 시험·화면 확인용 */
export async function missingCutoverConstraints(c: Queryable): Promise<string[]> {
  const tables = await tablesOf(c);
  const have = await present(c);
  return CUTOVER_CONSTRAINTS.filter((r) => tables.has(r.table) && !have.has(`${r.table}.${r.name}`)).map((r) => `${r.table}.${r.name}`);
}
