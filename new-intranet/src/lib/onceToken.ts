/**
 * 두 번 눌림 방지 표(한 번용 표)의 모양 한 곳. 브라우저와 서버가 함께 쓴다.
 * 예전엔 화면 부품 세 곳이 옛 브라우저용 대체값(시각-난수)을 저마다 만들었는데 서버가 아는 모양이 아니어서,
 * 서버는 표가 없는 것으로 보고 두 번 저장을 막지 않았다.
 */
const SHAPE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isOnceToken = (t: string) => SHAPE.test(t);

/** 새 표. randomUUID 가 없는 브라우저(옛 판, https 가 아닌 주소)에서도 같은 모양으로 만든다 */
export function newOnceToken(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
}
