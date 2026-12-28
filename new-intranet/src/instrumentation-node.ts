/**
 * 서버가 켜질 때 한 번(Node 런타임만, src/instrumentation.ts가 부름): 아직 실행하지 않은 표 만들기·바꾸기(sql/)를 실행한다(src/lib/schema.ts).
 * 실패하면 서버를 멈춘다. 그러면 새 버전이 뜨지 않아 배포가 멈추고 운영은 기존 버전 그대로다
 * (화면 요청을 처리하다가 표가 덜 만들어진 채 다른 오류로 보이는 일이 없게).
 * 자료를 통째로 바꾸는 중(DB 되살리기, 전환)에는 표를 건드리지 않는다: 직원이 접속해 서버가 새로 켜져도 비었거나 반쯤 들어온 DB 에 표를 만들지 않게.
 * 표 맞추기는 되살리기가 끝날 때 스크립트가(deploy/restore-db.sh migrate_db), 전환은 가져오기 작업이 한다.
 */
import { pool } from "./lib/db";
import { applySchema } from "./lib/schema";
import { restoreHeldNoDb } from "./lib/restoreHold";
import { logError } from "./lib/log";
import { SECRETS_OK, lockedOutSecrets, sealStoredSecrets } from "./lib/settings";

export async function applySchemaOnStart() {
  try {
    // 되살리는 동안에는 운영 DB 가 잠깐 없어 잠금·상태를 물을 수 없다. 전환 중인지는 applySchema 가 잠금을 쥔 뒤에 본다
    if (await restoreHeldNoDb()) return console.log("[schema] DB 되살리는 중이라 표 맞추기를 건너뜁니다");
    await applySchema(pool(), (m) => console.log(`[schema] ${m}`));
  } catch (e) {
    logError("schema", "표 만들기·바꾸기에 실패해 서버를 멈춥니다", e);
    process.exit(1);
  }
  // 평문으로 남은 메일 비밀번호를 암호로. 실패해도 서버는 켠다(그동안 평문 그대로 읽힌다)
  try {
    const n = await sealStoredSecrets();
    if (n) console.log(`[settings] 비밀 칸 ${n}개를 암호로 바꿈`);
    // 열쇠를 바꾸는 중이면 이 확인 글이 있어야 예전 열쇠를 뺀다(deploy/rotate-secret.sh)
    const locked = await lockedOutSecrets();
    if (locked.length) logError("settings", `비밀 칸이 지금 열쇠로 풀리지 않음: ${locked.join(", ")} (설정 화면에서 다시 입력)`);
    else console.log(SECRETS_OK);
  } catch (e) {
    logError("settings", "비밀 칸을 암호로 바꾸지 못함", e);
  }
}
