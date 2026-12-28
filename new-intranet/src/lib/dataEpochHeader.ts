/** 화면이 연 때의 자료 판을 실어 보내는 머리글 이름(lib/dataEpoch.ts). 브라우저 쪽에서도 읽으므로 따로 둔다 */
export const EPOCH_HEADER = "x-p8-epoch";

/** 이 사이트로 보내는 요청마다 연 때의 자료 판을 붙이는 fetch. 저장 함수(서버 액션)도 줄마다 저장도 모두 fetch 를 지난다 */
export function withEpoch(send: typeof fetch, epoch: string, origin: string): typeof fetch {
  return (input, init) => {
    const req = typeof Request !== "undefined" && input instanceof Request ? input : null;
    if (new URL(req ? req.url : String(input), origin).origin !== origin) return send(input, init);
    const h = new Headers(init?.headers ?? req?.headers);
    h.set(EPOCH_HEADER, epoch);
    return send(input, { ...init, headers: h });
  };
}
