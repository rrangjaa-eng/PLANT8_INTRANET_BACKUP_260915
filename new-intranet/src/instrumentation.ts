import type { Instrumentation } from "next";

/**
 * 서버가 켜질 때 한 번. 표 만들기·바꾸기는 Node 런타임에서만(src/instrumentation-node.ts).
 * Next가 이 파일을 edge용으로도 묶으므로, DB 모듈은 NEXT_RUNTIME 조건 블록 안에서만 불러야 edge 묶음에서 빠진다.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { applySchemaOnStart } = await import("./instrumentation-node");
    await applySchemaOnStart();
  }
}

/**
 * 화면을 그리다 난 서버 오류를 오류 화면(app/error.tsx·global-error.tsx)에 보이는 오류 번호(digest)와 함께 남긴다.
 * Next 가 스스로 찍는 글은 여러 줄로 흩어지고 심각도가 없어, 번호를 알아도 ERROR 로 거르면 나오지 않는다.
 */
export const onRequestError: Instrumentation.onRequestError = async (e, req, ctx) => {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { logRequestError } = await import("./lib/log");
    logRequestError(e, req.path, ctx.routePath);
  }
};
