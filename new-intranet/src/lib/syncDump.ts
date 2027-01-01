/**
 * 예전 인트라넷 덤프 이름 다루기 (가져오기 작업 scripts/sync-job.ts 와 화면이 함께 쓴다).
 * 덤프는 예전 서버가 바뀐 것이 있을 때 sync/<UTC 시각>.sql.gz 와 sync/<UTC 시각>.fp.txt(지문)로 올린다.
 * 「덤프」를 가리킬 때는 늘 지문 파일 이름 sync/<시각>.fp.txt 를 쓴다(버킷에서 실제로 어디 있는지와 상관없이).
 */
import { nowKst, yearOfDate } from "./dates";
import { holidaysOf } from "./holidays";

const REF = /^sync\/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.fp\.txt$/;
export const isDumpRef = (ref: string) => REF.test(ref);

/** 덤프를 뜬 때(한국 시간 "2026-12-17 12:42:35"). 이름 꼴이 다르면 null */
export function dumpTimeKst(ref: string | null | undefined): string | null {
  const d = dumpDate(ref);
  return d ? nowKst(d) : null;
}
/** 덤프를 뜬 때를 사람이 읽게: "2026.12.17 12:42 (한국 시간)". 꼴이 다르면 이름 그대로 */
export function dumpWhen(ref: string): string {
  const t = dumpTimeKst(ref);
  return t ? `${t.slice(0, 16).replace(/-/g, ".")} (한국 시간)` : ref.replace(/^sync\/|\.fp\.txt$/g, "");
}

/** 덤프를 뜬 때(UTC 시각). 이름 꼴이 다르면 null */
export function dumpDate(ref: string | null | undefined): Date | null {
  const u = String(ref ?? "").match(REF);
  return u ? new Date(Date.UTC(+u[1], +u[2] - 1, +u[3], +u[4], +u[5], +u[6])) : null;
}

/** 그 시각에 뜬 덤프라면 가졌을 이름(dumpDate 의 거꾸로) */
export const dumpRefAt = (at: Date): string => `sync/${at.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z.fp.txt`;

const KST_MS = 9 * 3600_000;
const DAY_MS = 24 * 3600_000;
/** from 부터 to 까지 가운데 한국 날짜로 월~금에 든 시간(시간 단위). 토·일과 공휴일(holidays.ts)은 세지 않는다. 그때그때 정하는 임시공휴일·선거일은 계산할 수 없어 평일로 센다 */
export function weekdayHoursBetween(from: Date, to: Date): number {
  let a = from.getTime() + KST_MS; // 한국 시각을 UTC 칸에 옮겨 요일·자정을 UTC 함수로 센다
  const b = to.getTime() + KST_MS;
  let ms = 0;
  while (a < b) {
    const dayEnd = (Math.floor(a / DAY_MS) + 1) * DAY_MS;
    const end = Math.min(dayEnd, b);
    const day = new Date(a).toISOString().slice(0, 10), wd = new Date(a).getUTCDay();
    if (wd >= 1 && wd <= 5 && !holidaysOf(yearOfDate(day) ?? 0).has(day)) ms += end - a;
    a = end;
  }
  return ms / 3600_000;
}

/** 평일 하루(24시간) 넘게 예전 인트라넷 자료가 오지 않으면 「멈춘 것 같음」 */
export const SOURCE_SILENT_HOURS = 24;
/**
 * 예전 서버가 멈춘 것 같은가. newestRef = 버킷에 올라온 가장 새 덤프(반영 전 것 포함).
 * 예전 서버는 자료가 바뀌었을 때만 보내지만(로그인만 해도 바뀐다) 업무일에 하루 내내 아무도 쓰지 않는 일은 드물어,
 * 평일 하루를 넘으면 예전 서버의 보내기(cron)·받는 곳·토큰 가운데 하나가 멈춘 것으로 본다. 멈추지 않았으면 null.
 * 전환이 끝난 뒤에는 부르지 않는다(그때는 오지 않는 것이 정상이다).
 */
export function sourceSilent(newestRef: string | null | undefined, now: Date = new Date()): string | null {
  const at = dumpDate(newestRef);
  if (!at) return null; // 아직 한 번도 오지 않은 때는 화면이 「아직 없음」으로 보인다
  const h = weekdayHoursBetween(at, now);
  if (h < SOURCE_SILENT_HOURS) return null;
  return `예전 인트라넷 서버의 자료가 ${dumpWhen(newestRef!)} 뒤로 오지 않고 있습니다(평일 기준 ${Math.floor(h)}시간). ` +
    "예전 인트라넷의 자동 보내기가 멈췄을 수 있습니다. 그동안 예전 인트라넷에 입력한 것은 새 인트라넷에 들어오지 않습니다.";
}
