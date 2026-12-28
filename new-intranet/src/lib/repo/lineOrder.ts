import { exec, rows, type Db } from "../db";

/**
 * 견적 항목의 순서(app_line_order). 실행가·견적서·완료보고서·페이먼트가 항목을 늘어놓는 차례는 이 식 하나로 정한다
 * (결정 2026-12-28: 바꾼 순서를 모든 화면과 인쇄에). 순서를 정하지 않은 항목은 등록한 차례(num)로 맨 뒤.
 * a: 항목 표 별칭(점 포함, 예 "l.").
 */
export const lineOrderSql = (a: string) =>
  `COALESCE((SELECT lo.pos FROM app_line_order lo WHERE lo.num = ${a}num AND lo.pro_num = ${a}pro_num), 2147483647), ${a}num`;

/** 지금 보이는 차례의 항목 번호들. 부르는 쪽이 프로젝트를 잠근 트랜잭션(lockOpenProject) 안이어야 한다 */
const orderedNums = async (proNum: number, c: Db) =>
  (await rows<{ num: number }>(`SELECT l.num FROM QUOTATION_LINE l WHERE l.pro_num = ? ORDER BY ${lineOrderSql("l.")}`, [proNum], c)).map((r) => Number(r.num));

async function writeOrder(proNum: number, nums: number[], c: Db) {
  await exec("DELETE FROM app_line_order WHERE pro_num = ?", [proNum], c);
  if (!nums.length) return;
  await exec(
    `INSERT INTO app_line_order (num, pro_num, pos) VALUES ${nums.map(() => "(?,?,?)").join(",")} ON DUPLICATE KEY UPDATE pro_num = VALUES(pro_num), pos = VALUES(pos)`,
    nums.flatMap((n, i) => [n, proNum, i + 1]), c,
  );
}

/** 항목을 한 칸 위(-1)나 아래(1)로. 이미 끝이거나 없는 항목이면 false */
export async function shiftLine(proNum: number, num: number, by: -1 | 1, c: Db): Promise<boolean> {
  const nums = await orderedNums(proNum, c);
  const i = nums.indexOf(num);
  const j = i + by;
  if (i < 0 || j < 0 || j >= nums.length) return false;
  [nums[i], nums[j]] = [nums[j], nums[i]];
  await writeOrder(proNum, nums, c);
  return true;
}

/** 새 항목(made)을 다른 항목(num) 바로 아래에 놓는다 */
export async function placeAfter(proNum: number, num: number, made: number, c: Db) {
  const nums = (await orderedNums(proNum, c)).filter((n) => n !== made);
  const i = nums.indexOf(num);
  nums.splice(i < 0 ? nums.length : i + 1, 0, made);
  await writeOrder(proNum, nums, c);
}
