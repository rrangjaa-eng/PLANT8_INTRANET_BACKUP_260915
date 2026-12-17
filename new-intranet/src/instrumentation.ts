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
