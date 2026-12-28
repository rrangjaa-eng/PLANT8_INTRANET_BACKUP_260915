/**
 * 시험용: 예약 화면이 보여 준 자료(app_sync_state.imported_ref)를 정해 두고 예약한다.
 * 예약은 화면에 보인 자료와 지금 반영된 자료가 같을 때만 받는다(src/lib/cutover.ts requestCutover).
 */
// 불러올 때 DB 설정(.env.local)을 읽은 뒤에 연결하도록 함수 안에서 불러온다

export const TEST_REF = "sync/20261216T034500Z.fp.txt";
export async function reqCut(by: { neo_id: string; neo_name?: string | null }) {
  const { cutoverSeen, getCutover, noteSyncState, requestCutover } = await import("@/lib/cutover");
  await noteSyncState(TEST_REF, null);
  return requestCutover(by, TEST_REF, cutoverSeen(await getCutover()));
}
