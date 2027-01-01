/** 시험이 만든 페이먼트를 딸린 줄(결재한 팀·지급예정일·항목 연결)까지 지운다. 페이먼트만 지우면 딸린 줄이 시험 DB에 쌓였다 */
import { exec } from "@/lib/db";

export async function dropPayments(where: string, params: unknown[]) {
  for (const t of ["app_payment_team", "app_payment_partner", "app_payment_due", "app_payment_line"])
    await exec(`DELETE FROM ${t} WHERE pay_num IN (SELECT num FROM QUOTATION_PAYMENT WHERE ${where})`, params);
  await exec(`DELETE FROM QUOTATION_PAYMENT WHERE ${where}`, params);
}
