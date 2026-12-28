/**
 * 서버가 켜질 때 한 번(Node 런타임만, src/instrumentation.ts가 부름): 아직 실행하지 않은 표 만들기·바꾸기(sql/)를 실행한다(src/lib/schema.ts).
 * 실패하면 서버를 멈춘다. 그러면 새 버전이 뜨지 않아 배포가 멈추고 운영은 기존 버전 그대로다
 * (화면 요청을 처리하다가 표가 덜 만들어진 채 다른 오류로 보이는 일이 없게).
 * 자료를 통째로 바꾸는 중(DB 되살리기, 전환)에는 표를 건드리지 않는다: 직원이 접속해 서버가 새로 켜져도 비었거나 반쯤 들어온 DB 에 표를 만들지 않게.
 * 표 맞추기는 되살리기가 끝날 때 스크립트가(deploy/restore-db.sh migrate_db), 전환은 가져오기 작업이 한다.
 */
import { pool } from "./lib/db";
import { applySchema, pendingSchema } from "./lib/schema";
import { restoreHeldNoDb } from "./lib/restoreHold";
import { getCutover } from "./lib/cutover";
import { logError } from "./lib/log";
import { SECRETS_OK, lockedOutSecrets, sealStoredSecrets } from "./lib/settings";

/** 자료를 통째로 바꾸는 중이면 그 까닭. 전환 중인데 이 버전이 더할 표가 있으면(새 배포) 오류: 표 없이 새 버전이 뜨지 않게 멈춘다 */
async function replacing(): Promise<string | null> {
  if (await restoreHeldNoDb()) return "DB 되살리는 중";
  // 처음 켜는 DB 에는 전환 표가 아직 없다
  const st = await getCutover().then((c) => c?.status, (e) => {
    if ((e as { errno?: number }).errno === 1146) return undefined;
    throw e;
  });
  if (st !== "running") return null;
  if ((await pendingSchema(pool())).length) throw new Error("전환이 진행 중이라 표를 바꿀 수 없습니다. 전환이 끝난 뒤 다시 배포하세요");
  return "전환 중";
}

export async function applySchemaOnStart() {
  try {
    const why = await replacing();
    if (why) return console.log(`[schema] ${why}이라 표 맞추기를 건너뜁니다`);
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
