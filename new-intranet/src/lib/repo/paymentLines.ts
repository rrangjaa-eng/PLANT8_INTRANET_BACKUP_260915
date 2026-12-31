/**
 * 페이먼트에 묶은 견적 줄 (sql/052 app_payment_line).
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

/**
 * 묶인 항목이 삭제되었는가(1·0): 묶인 번호 가운데 그 프로젝트의 줄로 찾지 못하는 것이 있거나 묶인 번호가 없다. rules.linkedExecSum 이 null 인 것과 같은 뜻.
 * 새 인트라넷은 페이먼트에 묶인 항목을 지우지 못하게 막으므로(lineLock·lineActions·cards) 예전 인트라넷에서 지운 자료에서만 생긴다. 막는 곳은 rules.approveBlock.
 */
export const LINES_GONE_SQL = `(NOT EXISTS (SELECT 1 FROM app_payment_line GL WHERE GL.pay_num = A.num)
  OR EXISTS (SELECT 1 FROM app_payment_line GL LEFT JOIN QUOTATION_LINE GQ ON GQ.num = GL.line_num AND GQ.pro_num = A.pro_num WHERE GL.pay_num = A.num AND GQ.num IS NULL)) AS lines_gone`;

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
 * 옛 칸이 지워진 줄 번호를 가리켜도 그대로 잇는다: 빼면 그 페이먼트의 실행가 합계가 남은 줄만으로 보인다(rules.linkedExecSum 은 그런 합계를 「없음」으로 본다).
 * 그런 페이먼트가 있으면 전환 뒤 「묶인 줄은 못 지움」 장치는 걸지 않고 알린다(constraints.ts).
 *
 * 잠금은 다시 적을 페이먼트만: 먼저 잠그지 않고 읽어 어긋난 페이먼트를 고른 뒤, 그 페이먼트 행(FOR SHARE)과 그 줄(FOR UPDATE)만 잠가
 * 다시 보고 고친다(차례는 페이먼트 → 그 줄, 페이먼트 번호 순: setPaymentLines 와 같은 차례). 예전에는 두 표 전체를 잠가,
 * 15분 가져오기가 반영하는 동안 모든 페이먼트 저장·결재가 기다리다 15초 뒤 실패했다.
 *
 * c 가 연결 묶음(pool)이면 페이먼트마다 짧은 트랜잭션을 연다(서버 시작·전환·시험). 연결을 주면 그 연결의 트랜잭션 안에서 고친다
 * (가져오기는 합치기 트랜잭션 끝, 구버전 자료는 번호 기록 트랜잭션). 트랜잭션 밖의 연결이면 ownTx 로 페이먼트마다 묶는다(지우고 다시 넣는
 * 사이에 줄이 빈 페이먼트가 보이지 않게).
 * schema: 다른 DB 이름(가져오기는 운영 DB 이름을 붙여 부른다). 없으면 지금 DB.
 */
export async function rebuildPaymentLines(c: Queryable = pool(), schema?: string, opts: { ownTx?: boolean } = {}): Promise<number> {
  const P = name(schema, "QUOTATION_PAYMENT"), L = name(schema, "app_payment_line");
  // 1) 잠그지 않고 어긋난 페이먼트를 고른다
  const have = new Map<number, number[]>();
  for (const r of await all<{ pay_num: number; line_num: number }>(c, `SELECT pay_num, line_num FROM ${L} ORDER BY pay_num, pos`)) {
    const k = Number(r.pay_num);
    have.set(k, [...(have.get(k) ?? []), Number(r.line_num)]);
  }
  const todo = new Set<number>();
  for (const p of await all<{ num: number; quo_num: string | null }>(c, `SELECT num, quo_num FROM ${P}`)) {
    const k = Number(p.num);
    if (linesOfText(p.quo_num).join(",") !== (have.get(k) ?? []).join(",")) todo.add(k);
    have.delete(k);
  }
  for (const k of have.keys()) todo.add(k); // 없어진 페이먼트에 남은 줄
  if (!todo.size) return 0;
  // 2) 고를 페이먼트만 잠가 다시 보고 고친다
  const fixOne = async (q: Queryable, payNum: number): Promise<boolean> => {
    const p = (await all<{ quo_num: string | null }>(q, `SELECT quo_num FROM ${P} WHERE num = ? FOR SHARE`, [payNum]))[0];
    const got = (await all<{ line_num: number }>(q, `SELECT line_num FROM ${L} WHERE pay_num = ? ORDER BY pos FOR UPDATE`, [payNum])).map((r) => Number(r.line_num));
    const want = p ? linesOfText(p.quo_num) : [];
    if (want.join(",") === got.join(",")) return false;
    await q.query(`DELETE FROM ${L} WHERE pay_num = ?`, [payNum]);
    if (want.length) await q.query(`INSERT INTO ${L} (pay_num, line_num, pos) VALUES ${want.map(() => "(?,?,?)").join(",")}`, want.flatMap((x, i) => [payNum, x, i]));
    return true;
  };
  const order = [...todo].sort((a, b) => a - b);
  const own = "getConnection" in c;
  if (!own && !opts.ownTx) {
    let n = 0;
    for (const k of order) if (await fixOne(c, k)) n++;
    return n;
  }
  const conn = own ? await (c as Pool).getConnection() : (c as PoolConnection | Connection);
  try {
    let n = 0;
    for (const k of order) {
      await conn.query("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      await conn.beginTransaction();
      try {
        if (await fixOne(conn, k)) n++;
        await conn.commit();
      } catch (e) {
        await conn.rollback();
        throw e;
      }
    }
    return n;
  } finally {
    if (own) (conn as PoolConnection).release();
  }
}
