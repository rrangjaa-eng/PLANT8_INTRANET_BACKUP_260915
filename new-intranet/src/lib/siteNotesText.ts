/**
 * 모든 화면에 띄우는 안내의 글과 규칙(순수 함수, DB를 쓰지 않는다). 값을 모으는 곳은 lib/siteNotes.ts, 그리는 곳은 components/SiteNotes.tsx.
 *   blocked = 지금 저장할 수 없는 까닭(cutover.savesBlocked) · trial = 전환 전 「시험 기간」 · notice = 관리팀 공지 · source = 맨 아래 「예전 인트라넷 자료 …까지」
 */
import type { Settings } from "./settingsRules";
import { dumpTimeKst, sourceSilent } from "./syncDump";
import { nowKst, showStamp } from "./dates";

export type SourceNote = { text: string; bad: boolean };
export type SiteNotes = { blocked: string | null; trial: string | null; notice: string | null; source: SourceNote | null };

/** 전환 전 모든 화면 위에 늘 있는 안내(불편-7·48). 전환이 끝나면(cutoverDone) 저절로 사라진다. 남는 것은 cutover.ts CUTOVER_KEEP 과 맞춘다 */
export const TRIAL_NOTE =
  "시험 기간입니다. 프로젝트·페이먼트·법인카드·업체·클라이언트는 예전 인트라넷에 입력해 주세요. 새 인트라넷에만 입력한 이 자료는 전환할 때 지워집니다. 업체에 나눠 채운 은행·계좌번호·예금주는 남습니다.";

/** 관리팀 공지(불편-119). 종료일은 그날까지 보이고, 비워 두면 지울 때까지 보인다 */
export function noticeText(st: Pick<Settings, "notice" | "noticeUntil">, todayIso: string): string | null {
  if (!st.notice || (st.noticeUntil && st.noticeUntil < todayIso)) return null;
  return st.notice;
}

/** 가져오기 작업이 이 시간(분) 넘게 예전 인트라넷 자료를 살펴보지 않으면 멈춘 것으로 본다(15분마다 돌므로 세 번 거름) */
export const SYNC_LATE_MIN = 50;

const utcOf = (kst: string) => Date.parse(`${kst.slice(0, 19).replace(" ", "T")}+09:00`);
/** 가져오기 작업이 적은 시각(한국 시간)이 SYNC_LATE_MIN 분보다 오래됐는가. 맨 아래 안내와 전환 예약(cutover.cutoverRef), 자동 실행을 말하는 글(syncPace)이 같은 이 판단을 쓴다. 시각을 읽지 못하면 오래된 것으로 본다 */
export const syncLate = (kst: string, now: Date = new Date()): boolean => !(now.getTime() - utcOf(kst) <= SYNC_LATE_MIN * 60_000);

/** 작업 한 번의 한도(분). deploy/common.sh 의 --task-timeout 과 같다. 전환이 이보다 오래 「진행 중」이면 그 회차는 끊긴 것이다 */
export const SYNC_JOB_MAX_MIN = 60;
/** 켜져 있을 때 다음 회차를 가리키는 말. 도는 시각(deploy/setup-sync.sh)을 화면 글에 적는 곳은 여기뿐이다 */
export const SYNC_NEXT = "다음 자동 가져오기(매시 5·20·35·50분)";

/** checkedAt: 버킷을 마지막으로 본 때 · failedAt·failing: 마지막 실패와 그 뒤 성공이 없는지(cutover.syncFailing) · cut: 전환 상태 */
export type SyncSeen = { checkedAt: string | null | undefined; failedAt?: string | null; failing?: boolean; cut?: { status: string; started_at: string | null } | null };
export type SyncPace = { state: "ok" | "failing" | "running" | "stopped"; stopped: string | null; every: string; next: string };
/**
 * 자동 실행이 도는지의 판단과 그것을 말하는 글(한 곳). 꺼 두었는지는 화면이 직접 볼 수 없어 실제로 돌며 적은 시각으로 가른다.
 *   running = 전환하는 중(다음 회차는 끝날 때까지 건너뛴다) · stopped = SYNC_LATE_MIN 분 넘게 아무 흔적이 없음 · failing = 돌지만 실패하는 중 · ok
 * 버킷을 보기 전에 실패한 회차는 checked_at 을 적지 못하므로 실패 기록도 돈 것으로 친다.
 * stopped: 돌지 않는다는 글(그 밖에는 null) · every: 얼마마다 · next: 다음 회차를 가리키는 말
 */
export function syncPace({ checkedAt, failedAt, failing, cut }: SyncSeen, now: Date = new Date()): SyncPace {
  const started = cut?.status === "running" ? cut.started_at : null;
  // 한도에 끊긴 회차는 다음 회차가 「멈춤」으로 적는다: 그 한 회차(15분)까지는 진행 중으로 본다
  if (started && now.getTime() - utcOf(started) <= (SYNC_JOB_MAX_MIN + 15) * 60_000)
    return { state: "running", stopped: null, every: "15분마다", next: "전환이 끝난 뒤 첫 자동 가져오기" };
  const last = [checkedAt, failedAt, started].filter((x): x is string => !!x).sort().pop();
  if (last && !syncLate(last, now)) return { state: failing ? "failing" : "ok", stopped: null, every: "15분마다", next: SYNC_NEXT };
  return {
    state: "stopped",
    stopped: `자동 가져오기가 지금 돌지 않습니다(${last ? `마지막으로 돈 때 ${showStamp(last)}` : "아직 한 번도 돌지 않음"}). 일부러 꺼 둔 것이 아니면 시스템 담당에게 알려 주세요.`,
    every: "켜져 있으면 15분마다",
    next: "자동 가져오기가 다시 켜진 뒤 첫 회차",
  };
}

/**
 * 맨 아래 한 줄(불편-47). 덤프를 뜬 때(반영된 자료)를 보이고, 실패·멈춤이면 글이 바뀐다. 메일은 보내지 않는다.
 * checked_at 은 작업이 버킷을 본 때일 뿐이라 반영을 미룬 회차에도 새로워진다. 그래서 올라온 새 자료(pending_ref)가 기다리는데
 * 마지막으로 마친 때(okAt: 「확인」 기록)가 오래됐으면 「늦어지고 있다」고 따로 알린다. 새 자료가 없으면 오래돼도 정상이다(예전 서버는 바뀔 때만 보낸다).
 * 반영한 자료가 아직 없으면 null(보이지 않음). 전환이 끝난 뒤에는 부르지 않는다.
 */
export function sourceNote(
  s: { imported_ref: string | null; pending_ref: string | null; checked_at: string } | null,
  failing: boolean,
  now: Date = new Date(),
  okAt: string | null = null,
  cut: SyncSeen["cut"] = null,
): SourceNote | null {
  const at = dumpTimeKst(s?.imported_ref);
  if (!s || !at) return null;
  const today = nowKst(now).slice(0, 10);
  const day = at.slice(0, 10) === today ? "" : `${at.slice(0, 10).replace(/-/g, ".")} `;
  const head = `예전 인트라넷 자료 ${day}${at.slice(11, 16)}까지`;
  // 전환하는 동안은 다음 회차가 건너뛰어 checked_at 이 묵는다. 멈춘 것이 아니다
  if (syncPace({ checkedAt: s.checked_at, cut }, now).state === "running") return { text: `${head} · 예전 인트라넷 자료로 바꾸는 전환이 진행 중입니다.`, bad: false };
  // 전환이 멈춘 동안에는 회차가 버킷만 보고 가져오지 않는다: 「15분쯤 뒤에 보입니다」라고 하면 틀린 말이 된다
  if (cut?.status === "broken") return { text: `${head} · 전환이 멈춰 있어 그 뒤 예전 인트라넷에 입력한 것은 전환을 끝낼 때까지 보이지 않습니다.`, bad: true };
  const late = syncLate(s.checked_at, now);
  if (failing || late || sourceSilent(s.pending_ref ?? s.imported_ref, now))
    return { text: `${head} · 가져오기가 멈췄습니다. 그 뒤 예전 인트라넷에 입력한 것은 아직 여기에 없으니 다시 입력하지 말고 관리팀에 알려 주세요.`, bad: true };
  if (s.pending_ref && okAt && syncLate(okAt, now))
    return { text: `${head} · 새로 온 자료를 가져오는 일이 늦어지고 있습니다. 그 뒤 예전 인트라넷에 입력한 것은 아직 여기에 없으니 다시 입력하지 말고 관리팀에 알려 주세요.`, bad: true };
  return { text: `${head} · 예전 인트라넷에 새로 입력한 것은 15분쯤 뒤에 보입니다.`, bad: false };
}
