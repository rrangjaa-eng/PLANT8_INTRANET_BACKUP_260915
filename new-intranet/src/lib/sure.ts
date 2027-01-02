import type { ReactNode } from "react";

/** 확인 창에 보일 것. text: 줄바꿈으로 나눈 글. body: 글 대신 그릴 것(승인 창의 행사·금액·문제) */
export type SureAsk = { title: string; text?: string; body?: ReactNode; /** 주 단추의 이름. 비우면 title */ yes?: string; /** 지우거나 되돌릴 수 없는 일: 주 단추를 붉게 */ danger?: boolean };
type Host = (ask: SureAsk, done: (ok: boolean) => void) => void;
let host: Host | null = null;
/** 창을 그리는 곳(components/Sure.SureHost)이 화면이 켜질 때 스스로 알린다 */
export const setSureHost = (h: Host | null) => { host = h; };

/**
 * 「하시겠습니까?」를 묻는 한 곳. 인트라넷 창으로 묻고, 답을 기다린다(119번: 브라우저 기본 창과 두 벌이던 것을 하나로).
 * 화면이 덜 켜져 창을 그릴 곳이 아직 없으면 브라우저 창으로 묻는다: 묻지 않고 지나가는 일이 없게.
 * 떠날까요(dirtyForms.leaveOk)만 브라우저 창 그대로다: 뒤로 가기는 답을 기다려 주지 않고, 탭을 닫을 때의 창은 브라우저만 그릴 수 있어 떠날 때 묻는 모양이 셋으로 갈린다.
 */
export const sure = (ask: SureAsk): Promise<boolean> =>
  host ? new Promise((done) => host!(ask, done)) : Promise.resolve(window.confirm(ask.text || ask.title));

/** 창이 떠 있는 동안 폼이 바뀌었는지 견줄 지문: 창을 띄운 뒤에는 뒤 화면이 새로 그려질 수 있다(다른 직원이 고친 금액). 파일 칸은 이름만 */
export const formMark = (f: HTMLFormElement): string => JSON.stringify([...new FormData(f)].map(([k, v]) => [k, typeof v === "string" ? v : v.name]));
export const CHANGED_BEHIND = "확인하는 사이 내용이 바뀌었습니다. 바뀐 내용을 보고 다시 눌러 주세요.";
