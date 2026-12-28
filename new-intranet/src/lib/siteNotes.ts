import "server-only";
import { cutoverDone, getCutover, getSyncState, savesBlocked, syncFailing, syncHealth } from "./cutover";
import { kstTodayIso } from "./dates";
import { logError } from "./log";
import { getSettings } from "./settings";
import { noticeText, sourceNote, TRIAL_NOTE, type SiteNotes, type SourceNote } from "./siteNotesText";

/** 모두에게 같은 값이라 서버마다 이 시간 동안 한 번만 읽는다(직원마다 1분에 한 번씩 묻는다).
 * 저장 막힘과 전환이 끝났는지는 바로 보여야 해 넣지 않는다: 전환 직후에도 「예전 인트라넷에 입력하세요」가 남아 엉뚱한 곳에 입력하게 했다 */
const KEEP_MS = 30_000;
let kept: { at: number; value: Promise<SourceNote | null> } | null = null;

async function readSource(): Promise<SourceNote | null> {
  const [state, health, cut] = await Promise.all([getSyncState(), syncHealth(), getCutover()]);
  return sourceNote(state, syncFailing(health), new Date(), health.checked?.run_at ?? null, cut);
}
/** 시험이 값을 바꾼 뒤 바로 다시 읽게 */
export const forgetSiteNotes = () => { kept = null; };

/** 모든 화면의 안내. 틀(layout)이 처음 그릴 때와 열어 둔 화면이 다시 묻는 주소(/site-notes)가 같은 이 함수를 쓴다 */
export async function siteNotes(): Promise<SiteNotes> {
  const [blocked, st, old] = await Promise.all([savesBlocked(), getSettings(), oldIntranet()]);
  return { blocked, trial: old.trial, notice: noticeText(st, kstTodayIso()), source: old.source };
}
/** 전환 전에만 보이는 두 안내. 못 읽어도 화면은 열린다(저장은 savesBlocked 가 따로 막는다). 자료 시각만 못 읽었으면 시험 기간 안내는 그대로 보인다 */
async function oldIntranet(): Promise<Pick<SiteNotes, "trial" | "source">> {
  let trial: string | null = null;
  try {
    if (await cutoverDone()) return { trial, source: null };
    trial = TRIAL_NOTE;
    return { trial, source: await keptSource() };
  } catch (e) {
    logError("안내", "예전 인트라넷 자료 상태를 읽지 못함", e);
    return { trial, source: null };
  }
}
function keptSource(): Promise<SourceNote | null> {
  if (!kept || Date.now() - kept.at > KEEP_MS) {
    const value = readSource();
    const mine = { at: Date.now(), value };
    kept = mine;
    // 못 읽은 값을 남겨 두지 않는다
    value.catch(() => { if (kept === mine) kept = null; });
  }
  return kept.value;
}
