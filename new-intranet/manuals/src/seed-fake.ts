/**
 * 사용설명서 그림용 가짜 자료. 업무 표를 모두 비우고 다시 채우므로 로컬 시험 DB 에서만 돈다(시험과 같은 막기 tests/guard).
 */
import { pool } from "../../src/lib/db";
import { noteSyncState } from "../../src/lib/cutover";
import { insertMember } from "../../src/lib/repo/members";
import guard from "../../tests/guard";
async function main() {
  const release = await guard({ provide: () => {} });
  if (!release) throw new Error("시험 DB에 닿지 않습니다");
  const db = pool();
  const [t]: any = await db.query("SELECT table_name t FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name LIKE 'app\\_%' AND table_name <> 'app_migration'");
  const wipe: string[] = ["fone_project","QUOTATION_LINE","QUOTATION_PAYMENT","CARD_USED","fone_partners","fone_client","fone_member","fone_card","ci_sessions","tb_admin_member", ...t.map((x: any) => x.t)];
  // 표끼리 가리키는 것(리저브 장부)이 있어, 지우는 연결에서만 그 검사를 끈다
  const c = await db.getConnection();
  await c.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of wipe) await c.query(`DELETE FROM \`${t}\``);
  await c.query("SET FOREIGN_KEY_CHECKS = 1");
  c.release();
  for (const t of ["fone_project","QUOTATION_LINE","QUOTATION_PAYMENT","CARD_USED","fone_partners","fone_client","fone_member","fone_card"]) await db.query(`ALTER TABLE \`${t}\` AUTO_INCREMENT = 1`);
  const P = "plant8test";
  const mem = [
    ["김대표","ceo","경영관리","대표","ceo"],
    ["박관리","manage","경영관리","관리팀","admin"],
    ["이팀장","lead1","기획실","기획1팀","기획1팀"],
    ["최기획","staff1","기획실","기획1팀",""],
    ["정사원","staff2","기획실","기획1팀",""],
    ["한팀장","lead2","기획실","기획2팀","기획2팀"],
    ["오사원","staff3","기획실","기획2팀",""],
  ];
  for (const [n,id,t,s,m] of mem) await insertMember({ neo_name:n, neo_id:id, neo_team:t, neo_subteam:s, neo_manager:m, neo_auth:1, neo_mail:`${id}@example.com` }, P);
  for (const [n,i] of [["예시전자","EXE"],["샘플제약","SMP"],["가나다모터스","GND"],["샘플금융","SPF"]]) await db.query("INSERT INTO fone_client (partner_name, partner_id) VALUES (?,?)",[n,i]);
  const parts = [
    ["예시무대","홍길동","02-000-0001","010-0000-0001","예시은행","110-000-000001","예시무대"],
    ["샘플영상","김영상","02-000-0002","010-0000-0002","샘플은행","220-000-000002","샘플영상"],
    ["가나다인쇄","이인쇄","02-000-0003","010-0000-0003","예시은행","110-000-000003","가나다인쇄"],
    ["예시케이터링","박요리","02-000-0004","010-0000-0004","샘플은행","220-000-000004","예시케이터링"],
    ["예시호텔","최호텔","02-000-0005","010-0000-0005","예시은행","110-000-000005","예시호텔"],
    ["홍사회(MC)","홍사회","","010-0000-0006","샘플은행","220-000-000006","홍사회"],
  ];
  for (const [c,n,p,h,b,a,ho] of parts) {
    const [r]: any = await db.query("INSERT INTO fone_partners (company, contact_name, contact_phone, contact_hphone, account_number) VALUES (?,?,?,?,?)",[c,n,p,h,`${b} ${a} ${ho}`]);
    await db.query("INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at) VALUES (?,?,?,?,?,1,'',NOW())",[r.insertId,b,a,ho,`${b} ${a} ${ho}`]);
  }
  for (const [n,c] of [["3333","법인카드 1 (대표)"],["4444","법인카드 2 (기획1팀)"],["5555","법인카드 3 (기획2팀)"]]) await db.query("INSERT INTO fone_card (card_num, card_name) VALUES (?,?)",[n,c]);
  const tax = [
    { id:"none", name:"계산서", mode:"none", formula:"" },
    { id:"vat", name:"세금계산서, 현금영수증", mode:"add", formula:"반올림(공급가 * 10%)" },
    { id:"withhold", name:"사업소득", mode:"pay", formula:"절사10(공급가 * 0.978)" },
    { id:"card", name:"개인카드정산", mode:"none", formula:"" },
  ];
  await db.query("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('taxRules', ?, NOW(), 'manage')",[JSON.stringify(tax)]);
  await noteSyncState(null, null); // 자동 가져오기가 방금 돈 것으로: 없으면 화면이 「돌지 않음」으로 찍힌다
  await db.end();
  await release(); // 이름 잠금 연결이 열려 있으면 끝나지 않는다
  console.log("seeded");
}
main().catch((e)=>{console.error(e);process.exit(1);});
