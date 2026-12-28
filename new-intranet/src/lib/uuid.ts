/** 브라우저가 만드는 무작위 번호(UUID 꼴). crypto.randomUUID 는 오래된 휴대폰(iOS 15.3 이하)과 http 주소로 연 시험 화면에 없어, 그때는 같은 꼴을 직접 만든다 */
export function uuid(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join("-");
}
