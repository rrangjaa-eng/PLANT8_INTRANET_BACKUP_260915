import { syncDropsFor } from "@/lib/cutover";
import { dropLine, SYNC_DROP_DAYS } from "@/lib/syncDrop";

/**
 * 그 건 화면 위 띠: 예전 인트라넷에서 고친 것을 가져오기가 반영하지 않은 기록(최근 SYNC_DROP_DAYS 일, 결정 2026-12-28 동시-17).
 * refs: 이 화면이 보여 주는 건들. what 은 띠 글에 쓰는 이름(「이 프로젝트」「견적 항목 [호텔 숙박]」).
 */
export async function SyncDropNote({ refs }: { refs: { tbl: string; pk: string | number; what: string }[] }) {
  const drops = await syncDropsFor(refs);
  if (!drops.length) return null;
  const whatOf = new Map(refs.map((r) => [`${r.tbl}:${r.pk}`, r.what]));
  const lines = [...new Set(drops.map((d) => dropLine(d.run_at, whatOf.get(`${d.tbl}:${d.pk}`) ?? "이 건", d.detail)))];
  return (
    <div className="flash carry-note sync-drop" role="note">
      <b>예전 인트라넷에서 고친 내용이 반영되지 않았습니다 (최근 {SYNC_DROP_DAYS}일)</b>
      <ul>
        {lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
      <small>예전 인트라넷 값이 맞으면 그 자료를 고치는 화면에서 다시 고쳐 저장해 주세요. 직접 고칠 수 없으면 관리팀에 말해 주세요.</small>
    </div>
  );
}
