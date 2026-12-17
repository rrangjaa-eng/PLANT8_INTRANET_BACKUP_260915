/**
 * 시험용 클라이언트. 프로젝트 저장은 등록된 클라이언트만 받는다(저장 트랜잭션 안에서 masters.holdClient 로 잡음, 다른 분야 I-05).
 * 시험 파일마다 다른 코드를 써서, 함께 돌 때 서로의 정리가 겹치지 않게 한다.
 */
import { exec } from "@/lib/db";

export async function makeClient(code: string, name: string) {
  await dropClient(code);
  await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [name, code]);
}
export const dropClient = (code: string) => exec("DELETE FROM fone_client WHERE partner_id = ?", [code]);
