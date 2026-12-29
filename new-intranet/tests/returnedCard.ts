import { exec } from "@/lib/db";

/** 없앤 「내 행사 아님」 단추(2026-12-29 사용자 결정)로 그 전에 반환된 법인카드 사용의 모습을 자료에 만든다. 이런 내역은 프로젝트를 다시 고를 때까지 안내에 보인다 */
export async function markReturned(num: number, pro: number, by: string) {
  await exec("DELETE FROM QUOTATION_LINE WHERE card_num = ? AND pro_num = ?", [num, pro]);
  await exec("UPDATE CARD_USED SET event_num = NULL WHERE num = ?", [num]);
  await exec("INSERT INTO app_card_return (card_use_num, pro_num, returned_at, returned_by) VALUES (?, ?, NOW(), ?)", [num, pro, by]);
}
