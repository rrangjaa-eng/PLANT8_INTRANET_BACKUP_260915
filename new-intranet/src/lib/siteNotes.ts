import "server-only";
import { type Cutover, getCutover, getSyncState, syncHealth, type SyncHealth, syncPaceOf, type SyncState } from "./cutover";
import { kstTodayIso } from "./dates";
import { logError } from "./log";
import { RESTORE_HOLD_MSG, restoreHeld } from "./restoreHold";
import { getSettings } from "./settings";
import { noticeText, sourceNote, type SiteNotes } from "./siteNotesText";

/** 가져오기 기록은 모두에게 같은 값이라 서버마다 이 시간 동안 한 번만 읽는다(직원마다 1분에 한 번씩 묻는다).
 * 글이 아니라 읽은 값만 두고, 전환 상태가 달라지면 버린다: 예약한 직후에도 앞 글이 남아 엉뚱한 곳에 입력하게 했다 */
const KEEP_MS = 30_000;
type Seen = { state: SyncState | null; health: SyncHealth };
let kept: { at: number; cut: string; value: Promise<Seen> } | null = null;

/** 시험이 값을 바꾼 뒤 바로 다시 읽게 */
export const forgetSiteNotes = () => { kept = null; };

/**
 * 모든 화면의 안내. 틀(layout)이 처음 그릴 때와 열어 둔 화면이 다시 묻는 주소(/site-notes)가 같은 이 함수를 쓴다.
 * 막힘·시험 기간·맨 아래 줄은 한 번 읽은 전환 상태(cut)로 함께 정한다: 따로 읽으면 서로 반대되는 말이 한 화면에 나온다
 */
export async function siteNotes(): Promise<SiteNotes> {
  const [held, cut, st] = await Promise.all([restoreHeld(), getCutover(), getSettings()]);
  // 전환이 끝났으면 자료 시각을 보이지 않는다. 가져오기 기록만 못 읽었으면 자료 시각만 빼고 전환 상태로 아는 것은 그대로 보인다
  const seen = cut?.status === "done" ? null : await keptSeen(cut).catch((e) => {
    logError("안내", "예전 인트라넷 자료 상태를 읽지 못함", e);
    return null;
  });
  const pace = syncPaceOf(cut, seen?.state ?? null, seen?.health ?? { checked: null, failed: null });
  return {
    blocked: held ? RESTORE_HOLD_MSG : pace.blocked,
    trial: pace.trial,
    notice: noticeText(st, kstTodayIso()),
    source: seen && sourceNote(seen.state, pace, seen.health.checked?.run_at ?? null),
  };
}
function keptSeen(now: Cutover | null): Promise<Seen> {
  const cut = JSON.stringify(now);
  if (!kept || kept.cut !== cut || Date.now() - kept.at > KEEP_MS) {
    const value = Promise.all([getSyncState(), syncHealth()]).then(([state, health]) => ({ state, health }));
    const mine = { at: Date.now(), cut, value };
    kept = mine;
    // 못 읽은 값을 남겨 두지 않는다
    value.catch(() => { if (kept === mine) kept = null; });
  }
  return kept.value;
}
