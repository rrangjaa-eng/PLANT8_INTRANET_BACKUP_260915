/**
 * 이 서버가 표 맞추기(sql/)를 끝냈는지 묻는 주소. DB 되살리기(deploy/restore-db.sh)가 저장 막기를 풀기 전에 묻는다.
 * 끝났으면 200 과 이 서버를 켤 때 받은 표시(SCHEMA_REFRESHED_AT), 아니면 503. 답한 서버가 방금 켠 것인지는 부른 쪽이 표시로 가린다.
 * 로그인 없이 부른다(스크립트는 계정이 없다). 그래서 까닭·파일 이름은 답에 싣지 않는다.
 */
import { pool } from "@/lib/db";
import { logError } from "@/lib/log";
import { pendingSchema } from "@/lib/schema";

export const dynamic = "force-dynamic";

const answer = (status: number, body: string) =>
  new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

export async function GET() {
  if (!globalThis.__plant8SchemaReady) return answer(503, "not ready");
  try {
    // 켠 뒤에 DB 가 옛 자료로 바뀌었을 수도 있어 지금 DB 의 기록으로 한 번 더 본다
    if ((await pendingSchema(pool())).length) return answer(503, "not ready");
  } catch (e) {
    logError("ready", "표 맞추기가 끝났는지 확인하지 못함", e);
    return answer(503, "not ready");
  }
  return answer(200, process.env.SCHEMA_REFRESHED_AT ?? "");
}
