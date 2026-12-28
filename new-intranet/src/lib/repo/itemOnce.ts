/**
 * 새 항목마다 하나씩 가진 한 번용 표. 항목 하나의 「등록」과 「일괄 저장」이 같은 표를 보내므로, 어느 단추로 몇 번을 보내든 그 항목은 한 번만 등록된다.
 * (폼 전체의 표 _once 는 「그 전송」만 알아본다: 「등록」의 답이 끊긴 뒤 「일괄 저장」을 누르면 다른 전송이라 같은 항목이 또 들어갔다.)
 * 만드는 저장과 같은 트랜잭션에서, 다른 잠금(프로젝트·견적 줄)보다 먼저 부른다. 같은 표를 적는 중인 저장이 있으면 그 저장이 끝날 때까지 기다렸다가 답한다.
 */
import { exec, nowKst, type Db } from "../db";

const TOKEN = /^[0-9a-f-]{36}$/;
/** 처음 온 표면 true(적어 둔다), 이미 등록에 쓰인 표면 false. 표 모양이 아니면(표가 없던 옛 화면) 가를 수 없어 true */
export async function claimItem(token: string, db: Db): Promise<boolean> {
  if (!TOKEN.test(token)) return true;
  return (await exec("INSERT IGNORE INTO app_submit_token (token, created_at) VALUES (?, ?)", [token, nowKst()], db)).affectedRows > 0;
}
