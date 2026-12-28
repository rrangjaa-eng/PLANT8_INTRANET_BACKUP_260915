/**
 * 새 항목마다 하나씩 가진 한 번용 표. 항목 하나의 「등록」(action.holdOnce)과 「일괄 저장」(claimItem)이 같은 표를 보내므로,
 * 어느 단추로 몇 번을 보내든 그 항목은 한 번만 등록된다. (폼 전체의 표 _once 는 「그 전송」만 알아본다.)
 * 만드는 저장과 같은 트랜잭션에서, 다른 잠금(프로젝트·견적 줄)보다 먼저 부른다. 같은 표를 적는 중인 저장이 있으면 그 저장이 끝날 때까지 기다렸다가 답한다.
 */
import { exec, nowKst, one, type Db } from "../db";
import { FormError } from "../form";
import { BAD_ONCE, isOnce, VOIDED } from "../once";

/** 처음 온 표면 true(적어 둔다), 이미 등록에 쓰인 표면 false. 표 모양이 아니거나 취소된 표면 저장하지 않는다 */
export async function claimItem(token: string, db: Db): Promise<boolean> {
  if (!isOnce(token)) throw new FormError(BAD_ONCE);
  if ((await exec("INSERT IGNORE INTO app_submit_token (token, created_at) VALUES (?, ?)", [token, nowKst()], db)).affectedRows > 0) return true;
  // FOR SHARE: 이 트랜잭션이 먼저 읽은 사진이 아니라 방금 끝난 저장이 적은 것을 본다
  if ((await one<{ voided: number }>("SELECT voided FROM app_submit_token WHERE token = ? FOR SHARE", [token], db))?.voided) throw new FormError(VOIDED);
  return false;
}
