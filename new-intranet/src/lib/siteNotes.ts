import "server-only";
import { cutoverDone, getSyncState, savesBlocked, syncFailing, syncHealth } from "./cutover";
import { kstTodayIso } from "./dates";
import { logError } from "./log";
import { getSettings } from "./settings";
import { noticeText, sourceNote, TRIAL_NOTE, type SiteNotes, type SourceNote } from "./siteNotesText";

/** 모두에게 같은 값이라 서버마다 이 시간 동안 한 번만 읽는다(직원마다 1분에 한 번씩 묻는다). 저장 막힘은 바로 보여야 해 넣지 않는다 */
const KEEP_MS = 30_000;
let kept: { at: number; value: Promise<{ trial: string | null; source: SourceNote | null }> } | null = null;

async function readOld(): Promise<{ trial: string | null; source: SourceNote | null }> {
  if (await cutoverDone()) return { trial: null, source: null };
  const [state, health] = await Promise.all([getSyncState(), syncHealth()]);
  return { trial: TRIAL_NOTE, source: sourceNote(state, syncFailing(health)) };
}
/** 시험이 값을 바꾼 뒤 바로 다시 읽게 */
export const forgetSiteNotes = () => { kept = null; };

/** 모든 화면의 안내. 틀(layout)이 처음 그릴 때와 열어 둔 화면이 다시 묻는 주소(/site-notes)가 같은 이 함수를 쓴다 */
export async function siteNotes(): Promise<SiteNotes> {
  if (!kept || Date.now() - kept.at > KEEP_MS) {
    const value = readOld();
    const mine = { at: Date.now(), value };
    kept = mine;
    // 못 읽은 값을 남겨 두지 않는다
    value.catch(() => { if (kept === mine) kept = null; });
  }
  const [blocked, st, old] = await Promise.all([
    savesBlocked(),
    getSettings(),
    // 안내를 못 읽어도 화면은 열린다. 저장은 savesBlocked 가 따로 막는다
    kept.value.catch((e) => {
      logError("안내", "예전 인트라넷 자료 상태를 읽지 못함", e);
      return { trial: null, source: null };
    }),
  ]);
  return { blocked, trial: old.trial, notice: noticeText(st, kstTodayIso()), source: old.source };
}
