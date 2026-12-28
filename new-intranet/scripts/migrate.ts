/**
 * DB 준비: 새 표를 만들고(옛 표는 그대로), 옛 평문 비밀번호를 해시로 옮긴다.
 *   npm run db:migrate                       새 표 + 해시가 없는 직원만 해시 생성
 *   npm run db:migrate -- --rehash-all       옛 DB를 다시 가져온 뒤: 평문이 남은 모든 직원의 해시를 새로 만든다
 *   npm run db:migrate -- --after-import     덤프를 통째로 올린 뒤(deploy/setup-gcp.sh): 빈 날짜(0000-00-00)를 NULL로, 예전 인트라넷이 바꿔 적은 기호(&gt; 등)를 원래 글자로 (scripts/syncMerge.ts zeroDatesToNull·decodeOldEntities)
 *   npm run db:migrate -- --after-restore    운영 DB 를 되살린 뒤(deploy/restore-db.sh): 로그인 모두 끊기, 돌아온 전환 예약 취소, 가져오기 기준 비우기 (scripts/afterRestore.ts)
 * 평문 비밀번호 칸은 전환(scripts/sync-job.ts cutoverBody)이 한 번 비운다. 병행 기간에 손으로 비우면 15분 가져오기가 다시 채우고,
 * 전환이 「예전 인트라넷에서 바꾼 비밀번호」를 알아보는 지문도 어긋나 여기서는 비우지 않는다.
 * 비밀번호 값 자체는 바뀌지 않는다(같은 비밀번호로 로그인).
 */
import { pool } from "../src/lib/db";
import { applyAppTables, rehash } from "./dbSetup";
import { syncPartnerAccounts } from "../src/lib/repo/accounts";
import { afterRestore } from "./afterRestore";
import { decodeOldEntities, zeroDatesToNull } from "./syncMerge";

async function main() {
  await applyAppTables();
  if (process.argv.includes("--after-import")) {
    const c = await pool().getConnection();
    try {
      const [[{ d }]] = (await c.query("SELECT DATABASE() d")) as unknown as [{ d: string }[]];
      console.log(`빈 날짜(0000-00-00)를 NULL로 바꿈: ${await zeroDatesToNull(c, d)}칸`);
      console.log(`예전 인트라넷이 바꿔 적은 기호(&gt; 등)를 되돌림: ${await decodeOldEntities(c, d)}칸`);
    } finally {
      c.release();
    }
  }
  // 옛 DB를 새로 가져오면 그사이 바뀐 비밀번호가 평문 칸에 들어오므로 --rehash-all로 다시 만든다
  const r = await rehash(process.argv.includes("--rehash-all") ? "all" : "missing");
  console.log(`비밀번호 해시 생성: ${r.made}명 (대상 ${r.total}명 중)`);
  // 옛 업체 계좌 칸을 은행·계좌번호·예금주로 나눠 둔다(그 뒤로는 자동 가져오기 회차 끝에서 바뀐 것만)
  console.log(`업체 계좌 나눔: ${await syncPartnerAccounts()}곳`);
  if (process.argv.includes("--after-restore")) await afterRestore();
  await pool().end();
}

main().catch(async (e) => {
  console.error(e);
  await pool().end();
  process.exit(1);
});
