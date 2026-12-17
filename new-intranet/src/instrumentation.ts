/**
 * 서버가 켜질 때 한 번: 아직 실행하지 않은 표 만들기·바꾸기(sql/)를 실행한다(src/lib/schema.ts).
 * 실패하면 서버를 멈춘다. 그러면 새 버전이 뜨지 않아 배포가 멈추고 운영은 기존 버전 그대로다
 * (화면 요청을 처리하다가 표가 덜 만들어진 채 다른 오류로 보이는 일이 없게).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { pool } = await import("./lib/db");
  const { applySchema } = await import("./lib/schema");
  try {
    await applySchema(pool(), (m) => console.log(`[schema] ${m}`));
  } catch (e) {
    console.error("[schema] 표 만들기·바꾸기에 실패해 서버를 멈춥니다", e);
    process.exit(1);
  }
}
