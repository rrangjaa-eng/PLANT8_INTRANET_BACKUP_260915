import { syncDropsFor } from "@/lib/cutover";
import { dropFixes, dropLines, SYNC_DROP_DAYS, type DropRef } from "@/lib/syncDrop";

/**
 * 그 건 화면 위 띠: 예전 인트라넷에서 고친 것을 가져오기가 반영하지 않은 기록(최근 SYNC_DROP_DAYS 일, 결정 2026-12-28 동시-17).
 * refs: 이 화면이 보여 주는 건들. what 은 띠 글에 쓰는 이름(「이 프로젝트」「견적 항목 [호텔 숙박]」), fix 는 이 사람이 지금 그 건을 고치는 방법.
 */
export async function SyncDropNote({ refs }: { refs: DropRef[] }) {
  const drops = await syncDropsFor(refs);
  if (!drops.length) return null;
  const lines = dropLines(drops, refs);
  return (
    <div className="flash carry-note sync-drop" role="note">
      <b>예전 인트라넷에서 수정한 내용이 반영되지 않았습니다 (최근 {SYNC_DROP_DAYS}일)</b>
      <ul>
        {lines.map((l) => <li key={l}>{l}</li>)}
      </ul>
      {dropFixes(drops, refs).map((x) => <small key={x}>{x}</small>)}
    </div>
  );
}
