/**
 * 두 번 등록 막기 표의 모양. 만드는 곳(화면·서버)과 받는 곳(action)이 이 파일 하나를 본다.
 * 예전엔 화면이 대신 만드는 표의 모양이 받는 쪽과 달라, 서버가 모르는 모양을 「처음 온 것」으로 받아 두 번 등록을 막지 못했다(3차 검토 9).
 */
const SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isToken = (t: string) => SHAPE.test(t);

/** 새 표. crypto.randomUUID 는 https 가 아닌 주소나 옛 브라우저에 없으므로 어디에나 있는 getRandomValues 로 만든다 */
export function newToken(): string {
  const h = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
