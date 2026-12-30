/**
 * 모든 화면에 띄우는 안내의 글과 규칙(순수 함수, DB를 쓰지 않는다). 값을 모으는 곳은 lib/siteNotes.ts, 그리는 곳은 components/SiteNotes.tsx.
 *   blocked = 지금 저장할 수 없는 까닭 · trial = 전환 전 「시험 기간」 · notice = 관리팀 공지 · source = 맨 아래 「예전 인트라넷 자료 …까지」
 */
import type { Settings } from "./settingsRules";
import { dumpTimeKst, sourceSilent } from "./syncDump";
import { nowKst, showStamp } from "./dates";

export type SourceNote = { text: string; bad: boolean };
export type SiteNotes = { blocked: string | null; trial: string | null; notice: string | null; source: SourceNote | null };

/**
 * 전환 전 모든 화면 위에 늘 있는 안내(불편-7·48). 어느 글을 보일지는 syncPace 가 정하고, 전환이 끝나면 저절로 사라진다. 남는 것은 cutover.ts CUTOVER_KEEP 과 맞춘다.
 * 전환 때문에 저장이 막힌 동안(예약·진행·멈춤)에는 예전 인트라넷에도 입력하면 안 되므로 TRIAL_STOP 을 보인다
 */
// 「시험 기간」은 띠의 표(SiteNotes)가 말하므로 글에서 되풀이하지 않는다
const trialText = (where: string, what: string) => `${where} 새 인트라넷에만 입력한 ${what} 전환할 때 삭제됩니다(업체의 은행·계좌번호·예금주 제외).`;
export const TRIAL_NOTE = trialText("프로젝트·페이먼트·법인카드·업체·클라이언트는 예전 인트라넷에 입력해 주세요.", "이 자료는");
export const TRIAL_STOP = trialText("전환이 끝날 때까지 예전 인트라넷과 새 인트라넷 모두 입력도 결재도 하지 마세요.", "프로젝트·페이먼트·법인카드·업체·클라이언트는");

/** 관리팀 공지(불편-119). 종료일은 그날까지 보이고, 비워 두면 지울 때까지 보인다 */
export function noticeText(st: Pick<Settings, "notice" | "noticeUntil">, todayIso: string): string | null {
  if (!st.notice || (st.noticeUntil && st.noticeUntil < todayIso)) return null;
  return st.notice;
}

/** 띠의 글이 한 바퀴 도는 시간(초): 거리(px)가 달라도 1초에 60px 로 같게 흐른다. 이보다 빠르면 한글 한 줄을 눈으로 따라 읽기 어렵다 */
export const noteLoopSec = (px: number) => Math.round(px / 60);

/** 가져오기 작업이 이 시간(분) 넘게 예전 인트라넷 자료를 살펴보지 않으면 멈춘 것으로 본다(15분마다 돌므로 세 번 거름) */
export const SYNC_LATE_MIN = 50;

const utcOf = (kst: string) => Date.parse(`${kst.slice(0, 19).replace(" ", "T")}+09:00`);
/** 가져오기 작업이 적은 시각(한국 시간)이 SYNC_LATE_MIN 분보다 오래됐는가. 전환 예약(cutover.cutoverRef)과 자동 실행을 말하는 글(syncPace)이 같은 이 판단을 쓴다. 시각을 읽지 못하면 오래된 것으로 본다 */
export const syncLate = (kst: string, now: Date = new Date()): boolean => !(now.getTime() - utcOf(kst) <= SYNC_LATE_MIN * 60_000);

/** 작업 한 번의 한도(분). deploy/common.sh 의 --task-timeout 과 같다. 전환이 이보다 오래 「진행 중」이면 그 회차는 끊긴 것이다 */
export const SYNC_JOB_MAX_MIN = 60;
/** 켜져 있을 때 다음 회차를 가리키는 말. 도는 시각(deploy/setup-sync.sh)을 화면 글에 적는 곳은 여기뿐이다 */
export const SYNC_NEXT = "다음 자동 가져오기(매시 5·20·35·50분)";

/** 전환이 지금 어디쯤인가. overrun = 작업 한도를 넘겨 「진행 중」 · lost = 멈췄는데 견줄 기준을 몰라 이어서 할 수 없음(cutover.cutoverBase) */
export type CutPhase = "none" | "requested" | "running" | "overrun" | "broken" | "lost" | "failed" | "done";
/** checkedAt: 버킷을 마지막으로 본 때 · failedAt·failing: 마지막 실패와 그 뒤 성공이 없는지(cutover.syncFailing) · cut: 전환 상태 · baseLost: 멈춘 전환의 기준을 모름 */
export type SyncSeen = {
  checkedAt: string | null | undefined; failedAt?: string | null; failing?: boolean;
  cut?: { status: string; started_at: string | null } | null; baseLost?: boolean;
};
export type SyncPace = {
  phase: CutPhase;
  state: "ok" | "failing" | "running" | "stopped";
  /** 돌지 않는다는 글(그 밖에는 null) · 얼마마다 · 다음 회차를 가리키는 말 */
  stopped: string | null; every: string; next: string;
  /** 설정 화면: 맨 위(무엇을 가져오는지) · 전환 상태 줄 · 실패 뒤에 어떻게 되는지 */
  lead: string; status: string; retry: string;
  /** 모든 화면: 저장 막힘 띠(막지 않으면 null) · 시험 기간 띠(전환이 끝났으면 null) · 맨 아래 한 줄(전환과 자동 실행 때문에 할 말이 없으면 null) */
  blocked: string | null; trial: string | null; foot: SourceNote | null;
};

/** 기준을 모르는 멈춘 전환에서 할 일. 설정 화면과 가져오기 작업의 실패 기록이 함께 쓴다 */
export const BASE_LOST_DO =
  "이어서 할 수 없는 전환입니다. 시스템 담당에게 알려 처음 멈춘 그 전환을 예약하기 바로 앞 시각으로 DB를 되살린 뒤(deploy/restore-db.sh, 시각은 변경 기록의 「전환 예약」에서 봅니다) 새로 예약해 주세요. " +
  "이미 끝난 전환의 도중 시각으로 DB를 되살린 것이면, 끝난 뒤에 입력한 자료가 있으니 그 앞이 아니라 전환이 끝난 뒤 시각으로 다시 되살립니다.";

/**
 * 전환과 자동 실행의 상태를 판단하고 그것을 말하는 글을 모두 정한다(한 곳). 화면은 여기서 준 글만 쓴다. 상태마다의 표는 tests/sync-words.test.ts.
 * 꺼 두었는지는 화면이 직접 볼 수 없어 실제로 돌며 적은 시각으로 가른다.
 *   running = 전환하는 중(다음 회차는 끝날 때까지 건너뛴다) · stopped = SYNC_LATE_MIN 분 넘게 아무 흔적이 없음 · failing = 돌지만 실패하는 중 · ok
 * 버킷을 보기 전에 실패한 회차는 checked_at 을 적지 못하므로 실패 기록도 돈 것으로 친다.
 */
export function syncPace({ checkedAt, failedAt, failing, cut, baseLost }: SyncSeen, now: Date = new Date()): SyncPace {
  const started = cut?.status === "running" ? cut.started_at : null;
  // 한도에 끊긴 회차는 다음 회차가 「멈춤」으로 적는다: 그 한 회차(15분)까지는 진행 중으로 본다
  const running = !!started && now.getTime() - utcOf(started) <= (SYNC_JOB_MAX_MIN + 15) * 60_000;
  const last = [checkedAt, failedAt, started].filter((x): x is string => !!x).sort().pop();
  const off = !running && !(last && !syncLate(last, now));
  const every = off ? "켜져 있으면 15분마다" : "15분마다";
  const next = running ? "전환이 끝난 뒤 첫 자동 가져오기" : off ? "자동 가져오기가 다시 켜진 뒤 첫 회차" : SYNC_NEXT;
  const phase = cut?.status === "running" ? (running ? "running" : "overrun") : cut?.status === "broken" && baseLost ? "lost"
    : cut?.status === "canceled" || !cut ? "none" : (cut.status as CutPhase);
  // 버킷을 본 지 오래면 예약을 받지 않는다(cutover.cutoverRef)
  const redo = !checkedAt || syncLate(checkedAt, now) ? "자동 가져오기가 다시 된 뒤 아래에서 다시 예약하세요" : "아래에서 다시 예약하세요";
  const say = words(phase, { every, next, redo, off, failing: !!failing });
  return {
    phase,
    state: running ? "running" : off ? "stopped" : failing ? "failing" : "ok",
    stopped: off ? `자동 가져오기가 지금 돌지 않습니다(${last ? `마지막으로 돈 때 ${showStamp(last)}` : "아직 한 번도 돌지 않음"}). 일부러 꺼 둔 것이 아니면 시스템 담당에게 문의해 주세요.` : null,
    every,
    next,
    trial: phase === "done" ? null : say.blocked ? TRIAL_STOP : TRIAL_NOTE,
    ...say,
  };
}

type Words = Pick<SyncPace, "lead" | "status" | "retry" | "blocked" | "foot">;
function words(phase: CutPhase, a: { every: string; next: string; redo: string; off: boolean; failing: boolean }): Words {
  const rests = "예전 인트라넷 자료를 가져오는 일은 쉬고 있습니다.";
  const unseen = "그 뒤 예전 인트라넷에 입력한 것은 전환을 끝낼 때까지 표시되지 않습니다.";
  const half = "전환이 중간에 멈춰 자료가 일부만 바뀌었을 수 있어 저장할 수 없습니다.";
  const importing = {
    lead: `${a.every} 예전 인트라넷에서 추가·수정·삭제된 것만 가져옵니다. 새 인트라넷에서 입력한 자료와 cafe24 인트라넷(2025·2026) 자료는 삭제하지 않습니다.`,
    retry: `${a.next} 때 자동으로 다시 시도합니다.`,
    blocked: null,
    foot: a.off || a.failing
      ? { text: `${a.off ? "가져오기가 멈췄습니다." : "가져오기가 실패하고 있습니다."} ${NOT_YET}`, bad: true }
      : null,
  };
  switch (phase) {
    case "none": return { ...importing, status: "취소됨" };
    case "failed": return { ...importing, status: "실패 (아무것도 바뀌지 않음)" };
    case "done": return { ...importing, status: "완료", retry: `${a.next} 때 자동으로 다시 비교합니다.`, foot: null };
    case "requested": return {
      lead: `전환이 예약되어 있어 ${rests}`,
      status: `예약됨 (${a.next} 때 시작. 앞 가져오기가 길어지거나 실패하면 늦어질 수 있음)`,
      retry: `${a.next} 때 예약한 전환을 시작합니다.`,
      blocked: "전환이 예약되어 있어 저장할 수 없습니다. 지금 저장하면 전환 때 사라집니다. 전환이 끝난 뒤 다시 저장해 주세요.",
      foot: { text: "전환이 예약되어 있습니다. 전환이 끝날 때까지 예전 인트라넷에 입력도 결재도 하지 마세요. 자료가 바뀌면 전환하지 못합니다." + (a.off ? " 자동 가져오기가 돌지 않아 전환이 시작되지 않고 있으니 관리팀에 문의해 주세요." : ""), bad: a.off },
    };
    case "running": return {
      lead: `전환하는 중이라 ${rests}`,
      status: "진행 중 (자료를 바꾸는 중이니 입력하지 마세요)",
      retry: "지금은 전환하는 중입니다.",
      blocked: "지금 예전 인트라넷 자료로 바꾸는 전환이 진행 중이라 저장할 수 없습니다. 전환이 끝난 뒤 다시 저장해 주세요.",
      foot: { text: "예전 인트라넷 자료로 바꾸는 전환이 진행 중입니다.", bad: false },
    };
    case "overrun": return {
      lead: `전환이 끊긴 것으로 보여 ${rests}`,
      status: `끊긴 것으로 보임 (시작한 지 ${SYNC_JOB_MAX_MIN + 15}분이 넘음. ${a.next} 때 「멈춤」으로 바뀌면 그때 보이는 안내대로 하세요)`,
      retry: `${a.next} 때 전환이 「멈춤」으로 바뀝니다.`,
      blocked: `${half} 관리팀이 시스템 설정 > 자료 가져오기·전환에서 상태를 확인해야 합니다.`,
      foot: { text: `전환이 멈춰 있어 ${unseen}`, bad: true },
    };
    case "broken": return {
      lead: `전환이 멈춰 있어 ${rests}`,
      status: `멈춤 (자료가 일부만 바뀌었을 수 있어 저장을 막아 둠. ${a.redo})`,
      retry: `전환이 멈춰 있어 가져오기를 다시 하지 않습니다. ${a.redo}.`,
      blocked: `${half} 관리팀이 시스템 설정 > 자료 가져오기·전환에서 다시 예약해 끝내야 합니다.`,
      foot: { text: `전환이 멈춰 있어 ${unseen}`, bad: true },
    };
    case "lost": return {
      lead: `전환이 멈춰 있어 ${rests}`,
      status: "멈춤 (자료가 일부만 바뀌었을 수 있어 저장을 막아 둠. DB를 되살려야 합니다)",
      retry: "전환이 멈춰 있어 가져오기를 다시 하지 않습니다. DB를 되살려야 합니다.",
      blocked: `${half} 이어서 할 수 없어 시스템 담당이 DB를 되살려야 합니다.`,
      foot: { text: `전환이 멈춰 있어 ${unseen}`, bad: true },
    };
  }
}
const NOT_YET = "그 뒤 예전 인트라넷에 입력한 것은 아직 여기에 없으니 다시 입력하지 말고 관리팀에 문의해 주세요.";

/**
 * 맨 아래 한 줄(불편-47). 덤프를 뜬 때(반영된 자료)를 보이고, 전환·자동 실행에 할 말이 있으면 syncPace 의 글을 붙인다. 메일은 보내지 않는다.
 * checked_at 은 작업이 버킷을 본 때일 뿐이라 반영을 미룬 회차에도 새로워진다. 그래서 올라온 새 자료(pending_ref)가 기다리는데
 * 마지막으로 마친 때(okAt: 「확인」 기록)가 오래됐으면 「늦어지고 있다」고 따로 알린다. 새 자료가 없으면 오래돼도 정상이다(예전 서버는 바뀔 때만 보낸다).
 * 반영한 자료가 아직 없으면 null(보이지 않음). 전환이 끝난 뒤에는 부르지 않는다.
 */
export function sourceNote(s: { imported_ref: string | null; pending_ref: string | null } | null, pace: Pick<SyncPace, "foot">, okAt: string | null, now: Date = new Date()): SourceNote | null {
  const at = dumpTimeKst(s?.imported_ref);
  if (!s || !at) return null;
  const today = nowKst(now).slice(0, 10);
  const day = at.slice(0, 10) === today ? "" : `${at.slice(0, 10).replace(/-/g, ".")} `;
  const tail: SourceNote = pace.foot
    ?? (sourceSilent(s.pending_ref ?? s.imported_ref, now) ? { text: `예전 인트라넷에서 새 자료가 오지 않고 있습니다. ${NOT_YET}`, bad: true }
      : s.pending_ref && okAt && syncLate(okAt, now) ? { text: `새로 온 자료를 가져오는 일이 늦어지고 있습니다. ${NOT_YET}`, bad: true }
        : { text: "예전 인트라넷에 새로 입력한 것은 15분쯤 뒤에 표시됩니다.", bad: false });
  return { ...tail, text: `예전 인트라넷 자료 ${day}${at.slice(11, 16)}까지 · ${tail.text}` };
}
