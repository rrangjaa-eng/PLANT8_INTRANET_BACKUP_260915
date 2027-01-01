import { rows } from "@/lib/db";
import { saveReopensCard } from "@/lib/canDo";
import type { Member } from "@/lib/roles";
import type { ProjectFlags } from "@/lib/rules";

/** 고를 수 있는 프로젝트 가운데, 이 사람이 법인카드 사용을 저장하면 팀장 승인이 풀리는 것(저장 단추의 이름) */
export async function reopening(me: Member, pros: number[]): Promise<number[]> {
  if (!pros.length) return [];
  const list = await rows<ProjectFlags & { pro_num: number }>(
    `SELECT pro_num, confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo FROM fone_project WHERE pro_num IN (${pros.map(() => "?").join(", ")})`, pros);
  return list.filter((p) => saveReopensCard(me, p)).map((p) => p.pro_num);
}
