/**
 * 페이먼트에 묶은 견적 줄 (2026-12-17 I-04, sql/052 app_payment_line).
 *
 * 읽기는 이 표로만 한다: 「이 줄을 담은 페이먼트」(색인으로 찾음), 페이먼트의 줄 목록(순서 pos).
 * 옛 칸 QUOTATION_PAYMENT.quo_num(「12,13」 쉼표 글)은 예전 인트라넷 모양 그대로 함께 적어 두는 사본이다.
 *   - 새 인트라넷이 쓸 때: setPaymentLines 한 곳에서 표와 옛 칸을 같은 트랜잭션에 적는다(다른 곳은 quo_num 을 쓰지 않는다)
 *   - 예전 인트라넷 자료가 들어올 때(가져오기·구버전 자료·전환): 옛 칸이 먼저 바뀌므로 같은 트랜잭션 끝에서 rebuildPaymentLines 로 표를 맞춘다
 *   - 표를 만들 때·배포할 때(applySchema)도 맞춘다. 맞출 것이 없으면 아무것도 쓰지 않는다
 * tests/payment-lines.test.ts 가 옛 칸을 읽는 곳이 여기뿐인지, 표와 옛 칸이 같은지 본다.
 */
import type { Connection, Pool, PoolConnection } from "mysql2/promise";
import { exec, pool, type Db } from "../db";
import { parseQuoNums } from "../rules";

/** 페이먼트를 읽을 때 함께 읽는 줄 번호 목록(JSON 배열, 순서대로). A = QUOTATION_PAYMENT 별칭 */
export const PAYMENT_LINES_SQL = `(SELECT CAST(CONCAT('[', COALESCE(GROUP_CONCAT(PL.line_num ORDER BY PL.pos), ''), ']') AS JSON)
  FROM app_payment_line PL WHERE PL.pay_num = A.num) AS line_nums`;

/** 이 줄(line)을 담은 페이먼트가 있는가: SQL 조건. pay = 페이먼트 번호 식 */
export const payHasLineSql = (pay: string, line: string) => `EXISTS (SELECT 1 FROM app_payment_line PLX WHERE PLX.pay_num = ${pay} AND PLX.line_num = ${line})`;

/** 새 인트라넷에서 페이먼트의 줄을 적는 곳은 여기 하나다. 표와 옛 칸(quo_num)을 함께 적는다 */
export async function setPaymentLines(payNum: number, lineNums: number[], db: Db) {
  const nums = [...new Set(lineNums)];
  await exec("UPDATE QUOTATION_PAYMENT SET quo_num = ? WHERE num = ?", [nums.join(","), payNum], db);
  await exec("DELETE FROM app_payment_line WHERE pay_num = ?", [payNum], db);
  if (nums.length)
    await exec(`INSERT INTO app_payment_line (pay_num, line_num, pos) VALUES ${nums.map(() => "(?,?,?)").join(",")}`, nums.flatMap((n, i) => [payNum, n, i]), db);
}

/** 옛 칸(quo_num) 글을 표의 모양으로: 같은 줄이 두 번 적혔으면 처음 것만 (parseQuoNums 와 같은 규칙) */
export const linesOfText = (quoNum: string | null | undefined): number[] => [...new Set(parseQuoNums(quoNum))];

type Queryable = Pool | PoolConnection | Connection;
const all = async <T>(c: Queryable, sql: string, params: unknown[] = []) => ((await c.query(sql, params)) as unknown as [T[]])[0];
const name = (db: string | undefined, table: string) => (db ? `\`${db}\`.\`${table}\`` : table);

/**
 * 옛 칸(quo_num)과 표가 다른 페이먼트만 표를 다시 적는다. 돌려주는 값 = 다시 적은 페이먼트 수.
 * 표에는 있는 견적 줄만 넣는다: 옛 칸이 지워진 줄 번호를 가리키면 그 번호는 잇지 않는다(전환 뒤 연결 제약과 같은 규칙, constraints.ts).
 * 같은 트랜잭션 안에서 부른다(가져오기는 합치기 트랜잭션 끝, 구버전 자료는 번호 기록 트랜잭션).
 * schema: 다른 DB 이름(가져오기는 운영 DB 이름을 붙여 부른다). 없으면 지금 DB.
 */
export async function rebuildPaymentLines(c: Queryable = pool(), schema?: string): Promise<number> {
  const P = name(schema, "QUOTATION_PAYMENT"), L = name(schema, "app_payment_line"), QL = name(schema, "QUOTATION_LINE");
  const pays = await all<{ num: number; quo_num: string | null }>(c, `SELECT num, quo_num FROM ${P} FOR SHARE`);
  const lines = new Set((await all<{ num: number }>(c, `SELECT num FROM ${QL} FOR SHARE`)).map((r) => Number(r.num)));
  const have = new Map<number, number[]>();
  for (const r of await all<{ pay_num: number; line_num: number }>(c, `SELECT pay_num, line_num FROM ${L} ORDER BY pay_num, pos FOR UPDATE`)) {
    const k = Number(r.pay_num);
    have.set(k, [...(have.get(k) ?? []), Number(r.line_num)]);
  }
  let n = 0;
  for (const p of pays) {
    const want = linesOfText(p.quo_num).filter((x) => lines.has(x));
    const got = have.get(Number(p.num)) ?? [];
    have.delete(Number(p.num));
    if (want.join(",") === got.join(",")) continue;
    await c.query(`DELETE FROM ${L} WHERE pay_num = ?`, [p.num]);
    if (want.length) await c.query(`INSERT INTO ${L} (pay_num, line_num, pos) VALUES ${want.map(() => "(?,?,?)").join(",")}`, want.flatMap((x, i) => [p.num, x, i]));
    n++;
  }
  // 없어진 페이먼트에 남은 줄
  for (const k of have.keys()) {
    await c.query(`DELETE FROM ${L} WHERE pay_num = ?`, [k]);
    n++;
  }
  return n;
}
