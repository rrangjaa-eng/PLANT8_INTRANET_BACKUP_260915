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
/** 가져오기 작업이 적은 시각(한국 시간)이 SYNC_LATE_MIN 분보다 오래됐는가. 맨 아래 안내와 전환 예약(cutover.cutoverRef), 자료 가져오기 화면(syncPace)이 같은 이 판단을 쓴다. 시각을 읽지 못하면 오래된 것으로 본다 */
export const syncLate = (kst: string, now: Date = new Date()): boolean => !(now.getTime() - utcOf(kst) <= SYNC_LATE_MIN * 60_000);

/**
 * 「자료 가져오기·전환」 화면이 자동 실행을 말하는 글. 자동 실행을 꺼 두었는지는 화면이 직접 볼 수 없어, 실제로 돌며 적은 시각(checked_at)으로 가른다.
 * runs: 어떻게 도는지(뒤에 할 일을 이어 적는다) · next: 다음 회차를 가리키는 말
 */
export function syncPace(checkedAt: string | null | undefined, now: Date = new Date()): { stopped: string | null; next: string } {
  if (checkedAt && !syncLate(checkedAt, now)) return { stopped: null, next: "다음 자동 가져오기(매시 5·20·35·50분)" };
  return {
    stopped: `자동 가져오기가 지금 돌지 않습니다(${checkedAt ? `마지막으로 돈 때 ${showStamp(checkedAt)}` : "아직 한 번도 돌지 않음"}). 일부러 꺼 둔 것이 아니면 시스템 담당에게 알려 주세요.`,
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
): SourceNote | null {
  const at = dumpTimeKst(s?.imported_ref);
  if (!s || !at) return null;
  const today = nowKst(now).slice(0, 10);
  const day = at.slice(0, 10) === today ? "" : `${at.slice(0, 10).replace(/-/g, ".")} `;
  const head = `예전 인트라넷 자료 ${day}${at.slice(11, 16)}까지`;
  const late = syncLate(s.checked_at, now);
  if (failing || late || sourceSilent(s.pending_ref ?? s.imported_ref, now))
    return { text: `${head} · 가져오기가 멈췄습니다. 그 뒤 예전 인트라넷에 입력한 것은 아직 여기에 없으니 다시 입력하지 말고 관리팀에 알려 주세요.`, bad: true };
  if (s.pending_ref && okAt && syncLate(okAt, now))
    return { text: `${head} · 새로 온 자료를 가져오는 일이 늦어지고 있습니다. 그 뒤 예전 인트라넷에 입력한 것은 아직 여기에 없으니 다시 입력하지 말고 관리팀에 알려 주세요.`, bad: true };
  return { text: `${head} · 예전 인트라넷에 새로 입력한 것은 15분쯤 뒤에 보입니다.`, bad: false };
}
