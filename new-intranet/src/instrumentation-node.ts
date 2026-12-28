/**
 * 서버가 켜질 때 한 번(Node 런타임만, src/instrumentation.ts가 부름): 아직 실행하지 않은 표 만들기·바꾸기(sql/)를 실행한다(src/lib/schema.ts).
 * 실패하면 서버를 멈춘다. 그러면 새 버전이 뜨지 않아 배포가 멈추고 운영은 기존 버전 그대로다
 * (화면 요청을 처리하다가 표가 덜 만들어진 채 다른 오류로 보이는 일이 없게).
 */
import { pool } from "./lib/db";
import { applySchema } from "./lib/schema";
import { logError } from "./lib/log";
import { sealStoredSecrets } from "./lib/settings";

declare global {
  // eslint-disable-next-line no-var
  var __plant8SchemaReady: boolean | undefined;
}

export async function applySchemaOnStart() {
  try {
    await applySchema(pool(), (m) => console.log(`[schema] ${m}`));
  } catch (e) {
    logError("schema", "표 만들기·바꾸기에 실패해 서버를 멈춥니다", e);
    process.exit(1);
  }
  // 평문으로 남은 메일 비밀번호를 암호로. 실패해도 서버는 켠다(그동안 평문 그대로 읽힌다)
  try {
    const n = await sealStoredSecrets();
    if (n) console.log(`[settings] 비밀 칸 ${n}개를 암호로 바꿈`);
  } catch (e) {
    logError("settings", "비밀 칸을 암호로 바꾸지 못함", e);
  }
  // 여기까지 와야 준비된 서버다. /api/ready 가 이 표시를 본다(묶음이 나뉘어도 같은 값을 보게 globalThis 에 둔다)
  globalThis.__plant8SchemaReady = true;
}
