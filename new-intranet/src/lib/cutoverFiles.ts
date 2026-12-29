/**
 * 전환 때 시험 기간의 증빙을 뗀다. 시험 페이먼트·견적 항목의 번호에 붙은 것이라, 남기면 그 번호를 새로 받은 다른 페이먼트에 남의 증빙이 보인다.
 * 전환(scripts/sync-job.ts)이 부르고, 배포할 때마다 한 번 더 본다(scripts/migrate.ts): 증빙 첨부를 모르는 이전 버전으로 되돌린 채 전환하면
 * 그 버전은 이 표를 비울 줄 모르기 때문이다. 전환이 끝났으면 전환을 시작하기 전에 올린 파일은 어디에도 붙어 있을 수 없다는 규칙 하나로 가른다.
 * 파일은 다른 떨어진 파일과 같이 며칠 뒤 지워진다(paymentFiles.pruneFiles).
 */
import { audit, FILE_SWEEP_ACTION, SYSTEM_ACTOR } from "./audit";
import { getCutover } from "./cutover";
import { exec, nowKst, rows, tx } from "./db";
import { FILE_NAMES, fileSay } from "./fileLog";

/** before: 그 전에 올린 것만(없으면 모두). 돌려주는 값 = 뗀 파일 수 */
export const dropCutoverFiles = (before?: string): Promise<number> =>
  tx(async (c) => {
    const when = before ? "F.uploaded_at < ?" : "1", args = before ? [before] : [];
    const list = await rows<{ pay_num: number | null; kind: string; name: string }>(
      `SELECT L.pay_num, F.kind, F.name FROM app_file F LEFT JOIN app_payment_file L ON L.file_id = F.id
       WHERE ${when} AND (L.file_id IS NOT NULL OR F.draft_key IS NOT NULL) ORDER BY L.pay_num, F.id FOR UPDATE`, args, c);
    const byPay = new Map<number, string[]>();
    for (const f of list) byPay.set(f.pay_num ?? 0, [...(byPay.get(f.pay_num ?? 0) ?? []), fileSay(f)]);
    await exec(`DELETE L FROM app_payment_file L JOIN app_file F ON F.id = L.file_id WHERE ${when}`, args, c);
    // 떨어진 파일이 들고 있던 옛 번호도 비운다. 남기면 며칠 뒤 지웠다는 기록이 같은 번호를 새로 받은 페이먼트에 붙는다
    await exec(`UPDATE app_file F SET F.draft_key = NULL, F.last_pay = NULL, F.unlinked_at = COALESCE(F.unlinked_at, ?), F.pro_num = IF(F.pro_num IS NULL, NULL, 0)
      WHERE ${when} AND (F.draft_key IS NOT NULL OR F.last_pay IS NOT NULL OR F.pro_num <> 0)`, [nowKst(), ...args], c);
    // 페이먼트 번호는 글로만 적는다: 번호 칸에 적으면 그 번호를 새로 받은 페이먼트의 변경 기록에 보인다
    for (const [num, names] of byPay)
      await audit({ neo_id: SYSTEM_ACTOR, neo_name: "자동 정리" }, {
        kind: "payment", action: FILE_SWEEP_ACTION, title: "전환 전 시험 자료", before: { [FILE_NAMES]: names.join(", ") },
        note: `전환으로 ${num ? `시험 기간의 P.NO ${num}에 첨부한` : "저장하지 않은 페이먼트의"} 증빙 ${names.length}개가 떨어짐`,
      }, c);
    return list.length;
  }, undefined, { readCommitted: true });

/** 전환이 끝난 DB에 시험 기간의 증빙이 남아 있으면 뗀다(배포할 때마다) */
export async function dropLeftFiles(): Promise<number> {
  const cut = await getCutover();
  return cut?.status === "done" && cut.started_at ? dropCutoverFiles(cut.started_at) : 0;
}
