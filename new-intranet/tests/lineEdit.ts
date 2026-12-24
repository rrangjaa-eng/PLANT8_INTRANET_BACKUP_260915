/** 시험용: 앱과 같은 길(lineLock.lockLineForEdit 로 잠근 뒤 lines.updateLineCells)로 견적 줄 칸을 고친다 */
import { tx } from "@/lib/db";
import { getLine, updateLineCells } from "@/lib/repo/lines";
import { lockLineForEdit } from "@/lib/repo/lineLock";

export async function editLineCells(num: number, v: Parameters<typeof updateLineCells>[1], writer: string) {
  const line = await getLine(num);
  if (!line) throw new Error(`${num}번 줄이 없다`);
  await tx(async (c) => updateLineCells(await lockLineForEdit(line, c), v, writer, c));
}
