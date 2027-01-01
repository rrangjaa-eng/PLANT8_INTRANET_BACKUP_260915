import type { PoolConnection } from "mysql2/promise";
import { exec, rows, tx } from "../db";
import { isFixedCate2 } from "../cateRules";
import { cate2Lock, listCate2, type Cate2 } from "./masters";

/** 한 대분류의 소분류를 선택 목록에 보이는 차례로(고정 분류는 빼고) */
const movable = (list: Cate2[], cate1: number) => list.filter((x) => Number(x.CATE_NUM) === cate1 && !isFixedCate2(x.NUM));

/** 새로 등록하는 소분류의 순서 값: 맨 끝 */
export const lastAlign = async (cate1: number) => movable(await listCate2(), cate1).reduce((m, x) => Math.max(m, Number(x.SUBCATE_ALIGN ?? 0)), 0) + 1;

/** list 에서 num 을 beside 의 바로 위(by -1)나 아래(by 1)로 옮긴 차례. 둘 가운데 하나가 없으면 null */
export function movedBeside(list: number[], num: number, by: number, beside: number): number[] | null {
  if (num === beside || !list.includes(num) || !list.includes(beside)) return null;
  const rest = list.filter((n) => n !== num);
  rest.splice(rest.indexOf(beside) + (by < 0 ? 0 : 1), 0, num);
  return rest;
}

/**
 * 소분류를 이웃(beside)의 바로 위나 아래로 옮기고 그 대분류의 순서 값을 1부터 다시 매긴다(옛 자료는 같은 값이 겹쳐 있어 둘만 맞바꾸면 그대로다).
 * 「한 칸 위」가 아니라 이웃을 받아, 같은 단추가 두 번 와도 한 번만 옮긴다. 소분류 등록·이름 바꾸기와 같은 잠금 안에서 한다.
 * 돌려주는 값: 옮긴 자리(1부터), 이미 그 자리면 false, 둘 가운데 하나가 그사이 삭제됐으면 null
 */
export const moveCate2 = (num: number, cate1: number, by: number, beside: number, alsoDo: (c: PoolConnection, r: { from: number; to: number }) => Promise<unknown>) =>
  tx(async (c) => {
    const all = movable(await rows<Cate2>("SELECT NUM, CATE_NUM, SUBCATE_ALIGN FROM REPORT_CATEGORY2 ORDER BY SUBCATE_ALIGN, NUM FOR UPDATE", [], c), cate1);
    const was = all.map((x) => x.NUM), now = movedBeside(was, num, by, beside);
    if (!now) return null;
    const from = was.indexOf(num) + 1, to = now.indexOf(num) + 1;
    if (from === to) return false;
    const align = new Map(all.map((x) => [x.NUM, x.SUBCATE_ALIGN]));
    for (const [i, n] of now.entries()) if (align.get(n) !== i + 1) await exec("UPDATE REPORT_CATEGORY2 SET SUBCATE_ALIGN = ? WHERE NUM = ?", [i + 1, n], c);
    await alsoDo(c, { from, to });
    return to;
  }, cate2Lock(cate1), { readCommitted: true });
