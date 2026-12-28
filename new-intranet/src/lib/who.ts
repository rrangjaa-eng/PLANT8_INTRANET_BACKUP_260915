/**
 * 지금 로그인한 직원 번호. (app)/layout 의 맨 바깥 칸(.shell)이 data-who 로 적어 둔다. 로그인·오류 화면처럼 모르는 화면에서는 "".
 * 비밀이 아니다(자기 번호): 브라우저에 적어 둔 입력이 같은 사람 것인지 가리는 데만 쓴다(lib/rowKeep.ts·components/FormKeeper.tsx).
 */
export const whoNow = (): string => (typeof document === "undefined" ? "" : document.querySelector<HTMLElement>("[data-who]")?.dataset.who ?? "");
