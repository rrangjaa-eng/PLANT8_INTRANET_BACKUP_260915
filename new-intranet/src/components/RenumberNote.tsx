import Link from "next/link";
import type { Member } from "@/lib/roles";
import { recentRenumbered } from "@/lib/repo/renumber";
import { RENUMBER_DAYS } from "@/lib/renumber";
import { shownName } from "@/lib/projectCode";

/** 이만큼까지는 펴서, 더 많으면 접어서 보인다 (목록이 화면 아래로 밀리지 않게) */
const OPEN_MAX = 5;

/** 프로젝트 목록 위 띠: 전환 때 번호가 바뀐 프로젝트의 예전 번호와 새 번호. 볼 수 있는 프로젝트만, 없으면 아무것도 그리지 않는다 */
export async function RenumberNote({ me }: { me: Member }) {
  const list = await recentRenumbered(me);
  if (!list.length) return null;
  return (
    <details className="flash carry-note renum-note" open={list.length <= OPEN_MAX}>
      <summary><b>전환 때 번호가 바뀐 프로젝트 {list.length}건</b> <span className="muted">(전환 뒤 {RENUMBER_DAYS}일 동안 표시)</span></summary>
      <ul>
        {list.map((r) => (
          <li key={r.pro_num}>{r.oldCode ? `[${r.oldCode}]` : "번호 없음"} → [{r.newCode}] <Link href={`/projects/${r.pro_num}/edit`}>{shownName(r.project_name)}</Link></li>
        ))}
      </ul>
    </details>
  );
}
