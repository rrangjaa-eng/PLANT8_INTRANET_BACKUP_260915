import { exec, rows, type Db } from "../db";
import type { Moved } from "../lineNotes";

/**
 * 견적 항목의 순서(app_line_order). 실행가·견적서·완료보고서·페이먼트가 항목을 늘어놓는 차례는 이 식 하나로 정한다
 * (결정 2026-12-28: 바꾼 순서를 모든 화면과 인쇄에). 순서를 정하지 않은 항목은 등록한 차례(num)로 맨 뒤.
 * a: 항목 표 별칭(점 포함, 예 "l.").
 */
export const lineOrderSql = (a: string) =>
  `COALESCE((SELECT lo.pos FROM app_line_order lo WHERE lo.num = ${a}num AND lo.pro_num = ${a}pro_num), 2147483647), ${a}num`;

/**
 * 프로젝트의 항목 전부를 번호 순으로 잠그고 그 번호들을 돌려준다. 부르는 쪽이 프로젝트를 잠근 직후에 부른다.
 * 순서를 읽거나 적는 저장(옮기기·복사·삭제)은 항목을 하나라도 잠그기 전에 이것부터 부른다: 한 항목을 먼저 잠그고 나머지를 잠그면,
 * 항목을 번호 순으로 잠그는 페이먼트 저장(payments.lockLines)과 서로 상대가 쥔 항목을 기다리다 교착이 난다.
 */
export const lockProjectLines = async (proNum: number, c: Db): Promise<number[]> =>
  (await rows<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE pro_num = ? ORDER BY num FOR UPDATE", [proNum], c)).map((r) => Number(r.num));

/** 지금 보이는 차례의 항목 번호들. 부르는 쪽이 프로젝트를 잠근 트랜잭션(lockOpenProject) 안이어야 한다 */
async function orderedNums(proNum: number, c: Db) {
  await lockProjectLines(proNum, c);
  return (await rows<{ num: number }>(`SELECT l.num FROM QUOTATION_LINE l WHERE l.pro_num = ? ORDER BY ${lineOrderSql("l.")}`, [proNum], c)).map((r) => Number(r.num));
}

/** 순서를 적는다. 줄은 번호 순으로 넣고(두 저장이 같은 차례로 잠그게), 이 프로젝트에 없는 항목의 순서만 지운다 */
async function writeOrder(proNum: number, nums: number[], c: Db) {
  if (!nums.length) return void (await exec("DELETE FROM app_line_order WHERE pro_num = ?", [proNum], c));
  await exec("DELETE FROM app_line_order WHERE pro_num = ? AND num NOT IN (?)", [proNum, nums], c);
  const list = nums.map((num, i) => ({ num, pos: i + 1 })).sort((a, b) => a.num - b.num);
  await exec(
    `INSERT INTO app_line_order (num, pro_num, pos) VALUES ${list.map(() => "(?,?,?)").join(",")} ON DUPLICATE KEY UPDATE pro_num = VALUES(pro_num), pos = VALUES(pos)`,
    list.flatMap((x) => [x.num, proNum, x.pos]), c,
  );
}

/** 항목이 지금 몇 번째인가(1부터, 없으면 0). 삭제 기록에 적는다 */
export const linePos = async (proNum: number, num: number, c: Db) => (await orderedNums(proNum, c)).indexOf(num) + 1;

/** 항목이 없어졌거나 다른 프로젝트로 옮겨졌다: 정해 둔 순서도 지운다. 남기면 같은 번호가 다시 쓰일 때 엉뚱한 자리에 놓인다 */
export const dropOrder = (num: number, c: Db) => exec("DELETE FROM app_line_order WHERE num = ?", [num], c);

/**
 * 항목을 beside 바로 위(-1)나 아래(1)에 놓는다. 화면에서 맞붙어 보이던 항목을 함께 받으므로,
 * 저장됐는데 응답만 끊겨 같은 전송이 다시 와도 한 번만 옮겨진다(이미 바로 그 옆이면 그대로 둔다).
 * 「그쪽 어딘가」가 아니라 「바로 옆」인지 본다: 그사이 더 멀리 옮겨진 항목도 마지막에 놓은 자리로 간다. 항목이나 beside 가 없으면 null
 */
export async function moveBeside(proNum: number, num: number, by: -1 | 1, beside: number, c: Db): Promise<Moved | null> {
  const nums = await orderedNums(proNum, c);
  const i = nums.indexOf(num), k = nums.indexOf(beside);
  if (i < 0 || k < 0 || i === k) return null;
  if (i === k + by) return { from: i + 1, to: i + 1 };
  nums.splice(i, 1);
  const at = nums.indexOf(beside) + (by > 0 ? 1 : 0);
  nums.splice(at, 0, num);
  await writeOrder(proNum, nums, c);
  return { from: i + 1, to: at + 1 };
}

/** 새 항목(made)을 다른 항목(num) 바로 아래에 놓는다. 돌려주는 값: 놓은 자리(1부터) */
export async function placeAfter(proNum: number, num: number, made: number, c: Db): Promise<number> {
  const nums = (await orderedNums(proNum, c)).filter((n) => n !== made);
  const i = nums.indexOf(num);
  const at = i < 0 ? nums.length : i + 1;
  nums.splice(at, 0, made);
  await writeOrder(proNum, nums, c);
  return at + 1;
}
