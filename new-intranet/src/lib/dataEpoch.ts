/**
 * 자료 판: 운영 자료가 통째로 바뀐 때마다 달라지는 글자. 전환(예전 인트라넷 자료로 통째 바꾸기)과 DB 되살리기 두 가지다.
 * 그 뒤에는 새 자료가 전에 쓰던 번호를 다시 받는다. 바뀌기 전에 열어 둔 화면의 승인·날짜 저장·삭제는 번호만 보내므로, 그대로 받으면 번호가 같은 다른 자료에 들어간다.
 *   - 화면은 문서를 연 때의 판을 서버로 보내는 요청마다 붙인다(components/DataEpoch).
 *   - 저장은 저장 관문을 지난 뒤 지금 판과 견준다(action.enter). 관문을 지난 저장이 끝나기 전에는 전환이 시작되지 못하므로(saveGate) 견준 뒤 쓰는 사이에 판이 바뀌지 않는다.
 */
import "server-only";
import { headers } from "next/headers";
import { one, type Db, pool } from "./db";
import { EPOCH_HEADER } from "./dataEpochHeader";
import { everyoneCut } from "./repo/members";

/** 전환이 끝난 때와 되살리며 모두의 로그인을 끊은 때. 예약 취소·실패는 자료를 바꾸지 않으므로 세지 않는다(멈춤이면 저장이 따로 막힌다) */
export async function dataEpoch(db: Db = pool()): Promise<string> {
  const [cut, restored] = await Promise.all([
    one<{ at: string | null }>("SELECT finished_at at FROM app_cutover WHERE id = 1 AND status = 'done'", [], db),
    everyoneCut(db),
  ]);
  return `${(cut?.at ?? "").replace(/\D/g, "")}.${restored}`;
}
/** 한 번도 바뀐 적이 없는 판. 판을 보내지 않는 화면(이 기능이 생기기 전 버전에서 연 것)은 이것으로 본다 */
const FIRST = ".0";

export const OLD_DATA =
  "이 화면을 연 뒤 자료가 통째로 바뀌었습니다(전환 또는 자료 되살리기). 같은 번호가 다른 자료일 수 있어 이 화면에서는 저장할 수 없습니다. 화면을 새로고침한 뒤 목록에서 다시 찾아 저장해 주세요.";

/** 지금 온 요청이 자료가 바뀌기 전에 연 화면에서 왔나 */
export async function fromOldData(): Promise<boolean> {
  const h = await headers();
  const sent = h.get(EPOCH_HEADER);
  // 화면이 다 켜지기 전에 브라우저가 스스로 보낸 폼에는 머리글을 붙일 수 없다. 막 연 화면이므로 받는다
  if (sent === null && !h.get("next-action")) return false;
  return (sent ?? FIRST) !== (await dataEpoch());
}
