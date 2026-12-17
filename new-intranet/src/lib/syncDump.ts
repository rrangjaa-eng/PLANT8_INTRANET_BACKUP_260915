/**
 * 예전 인트라넷 덤프 이름 다루기 (가져오기 작업 scripts/sync-job.ts 와 화면이 함께 쓴다).
 * 덤프는 예전 서버가 바뀐 것이 있을 때 sync/<UTC 시각>.sql.gz 와 sync/<UTC 시각>.fp.txt(지문)로 올린다.
 * 「덤프」를 가리킬 때는 늘 지문 파일 이름 sync/<시각>.fp.txt 를 쓴다(버킷에서 실제로 어디 있는지와 상관없이).
 */
import { nowKst } from "./dates";

const REF = /^sync\/(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z\.fp\.txt$/;
export const isDumpRef = (ref: string) => REF.test(ref);

/** 덤프를 뜬 때(한국 시간 "2026-12-17 12:42:35"). 이름 꼴이 다르면 null */
export function dumpTimeKst(ref: string | null | undefined): string | null {
  const u = String(ref ?? "").match(REF);
  return u ? nowKst(new Date(Date.UTC(+u[1], +u[2] - 1, +u[3], +u[4], +u[5], +u[6]))) : null;
}
/** 덤프를 뜬 때를 사람이 읽게: "2026.12.17 12:42 (한국 시간)". 꼴이 다르면 이름 그대로 */
export function dumpWhen(ref: string): string {
  const t = dumpTimeKst(ref);
  return t ? `${t.slice(0, 16).replace(/-/g, ".")} (한국 시간)` : ref.replace(/^sync\/|\.fp\.txt$/g, "");
}
