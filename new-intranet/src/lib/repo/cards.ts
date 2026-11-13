import { exec, nowKst, one, rows, tx } from "../db";
import { LINE_STATUS } from "../rules";
import { resolveCategory } from "./masters";

export type CardUse = {
  num: number;
  cate1_num: number | null;
  cate1_name: string | null;
  cate2_num: number | null;
  cate2_name: string | null;
  neo_team: string | null;
  neo_subteam: string | null;
  card_gbn: string | null;
  gubun: string | null;
  writer: string | null;
  writeID: string | null;
  event_num: number | null;
  event_tit: string | null;
  event_date: string | null;
  used_name: string | null;
  used_date: string | null;
  used_reason: string | null;
  used_remark: string | null;
  used_money: number | null;
  app_date: string | null;
};

export type CardFilter = {
  event_num?: string;
  team?: string;
  date_type?: string; // used_date | app_date
  start_date?: string;
  end_date?: string;
  search?: string;
  card?: string;
};

export type CardRow = CardUse & {
  confirm_manager: string | null;
  confirm_kuckjang: string | null;
  confirm_admin: string | null;
  confirm_ceo: string | null;
};

function where(f: CardFilter) {
  if (f.event_num && /^\d+$/.test(f.event_num)) return { sql: "A.event_num = ?", params: [Number(f.event_num)] as unknown[] };
  const w = ["1=1"];
  const p: unknown[] = [];
  const col = f.date_type === "app_date" ? "A.app_date" : "A.used_date";
  if (f.start_date) (w.push(`${col} >= ?`), p.push(f.start_date));
  if (f.start_date && f.end_date) (w.push(`${col} <= ?`), p.push(f.date_type === "app_date" ? `${f.end_date} 23:59:59` : f.end_date));
  if (f.team) (w.push("A.neo_subteam = ?"), p.push(f.team));
  if (f.search) (w.push("A.event_tit LIKE ?"), p.push(`%${f.search}%`));
  if (f.card) (w.push("A.card_gbn = ?"), p.push(f.card));
  return { sql: w.join(" AND "), params: p };
}

export async function listCardUses(f: CardFilter, offset: number, limit: number) {
  const w = where(f);
  const list = await rows<CardRow>(
    `SELECT A.*, B.confirm_manager, B.confirm_kuckjang, B.confirm_admin, B.confirm_ceo
     FROM CARD_USED A LEFT JOIN fone_project B ON A.event_num = B.pro_num
     WHERE ${w.sql} ORDER BY A.num DESC LIMIT ?, ?`,
    [...w.params, offset, limit],
  );
  const agg = await one<{ n: number; total: number }>(
    `SELECT COUNT(*) n, COALESCE(SUM(A.used_money),0) total FROM CARD_USED A WHERE ${w.sql}`,
    w.params,
  );
  return { list, total: Number(agg?.n ?? 0), money: Number(agg?.total ?? 0) };
}

export const getCardUse = (num: number) => one<CardUse>("SELECT * FROM CARD_USED WHERE num = ?", [num]);

export type CardUseInput = {
  cate1: number;
  cate2: number;
  cate1_text: string;
  cate2_text: string;
  neo_team: string;
  neo_subteam: string;
  card_gbn: string;
  event_num: number;
  event_tit: string;
  event_date: string;
  used_date: string;
  writer: string; // 등록자 이름
  used_name: string; // 사용자
};

export type CardItem = { reason: string; money: number; remark: string };

/**
 * 법인카드 사용 등록 (옛 cardused_insert): CARD_USED 한 행 + 같은 프로젝트의 견적 줄 한 행
 * (견적가 0, 실행가 = 사용 금액, 상태 '법카사용', card_num 으로 연결).
 */
export async function insertCardUses(v: CardUseInput, items: CardItem[], writerId: string) {
  const c = await resolveCategory(v.cate1, v.cate2, v.cate1_text, v.cate2_text);
  const now = nowKst();
  return tx(async (conn) => {
    const ids: number[] = [];
    for (const it of items) {
      const r = await exec(
        `INSERT INTO CARD_USED (cate1_num, cate1_name, cate1_align, cate2_num, cate2_name, cate2_align, neo_team, neo_subteam,
           card_gbn, gubun, writer, writeID, event_num, event_tit, event_date, used_name, used_date, used_reason, used_remark,
           used_money, app_date)
         VALUES (?,?,?,?,?,?,?,?,?, '', ?,?,?,?,?,?,?,?,?,?,?)`,
        [
          v.cate1, c.cate1_name, c.cate1_align, v.cate2, c.cate2_name, c.cate2_align, v.neo_team, v.neo_subteam, v.card_gbn,
          v.writer, writerId, v.event_num, v.event_tit, v.event_date, v.used_name, v.used_date, it.reason, it.remark, it.money, now,
        ],
        conn,
      );
      ids.push(r.insertId);
      await exec(
        `INSERT INTO QUOTATION_LINE (writeID, pro_num, cate1_num, cate2_num, cate1_name, cate2_name, quo_price, quo_soo, quo_day,
           quo_expect, quo_execute, quo_benefit, card_num, quo_company, quo_remark, pay_status, app_date)
         VALUES (?,?,?,?,?,?, 0,0,0,0, ?, ?, ?, ?, '카드사용', ?, ?)`,
        [writerId, v.event_num, v.cate1, v.cate2, c.cate1_name, c.cate2_name, it.money, -it.money, r.insertId, v.card_gbn, LINE_STATUS.card, now],
        conn,
      );
    }
    return ids;
  });
}

export async function updateCardUse(num: number, v: CardUseInput, it: CardItem) {
  const c = await resolveCategory(v.cate1, v.cate2, v.cate1_text, v.cate2_text);
  await tx(async (conn) => {
    await exec(
      `UPDATE CARD_USED SET cate1_num=?, cate1_name=?, cate1_align=?, cate2_num=?, cate2_name=?, cate2_align=?, neo_team=?, neo_subteam=?,
         card_gbn=?, writer=?, event_num=?, event_tit=?, event_date=?, used_name=?, used_date=?, used_reason=?, used_remark=?,
         used_money=? WHERE num = ?`,
      [
        v.cate1, c.cate1_name, c.cate1_align, v.cate2, c.cate2_name, c.cate2_align, v.neo_team, v.neo_subteam, v.card_gbn, v.writer,
        v.event_num, v.event_tit, v.event_date, v.used_name, v.used_date, it.reason, it.remark, it.money, num,
      ],
      conn,
    );
    await exec(
      `UPDATE QUOTATION_LINE SET pro_num=?, cate1_num=?, cate2_num=?, cate1_name=?, cate2_name=?, quo_price=0, quo_soo=0, quo_day=0,
         quo_expect=0, quo_execute=?, quo_benefit=?, quo_company=?, quo_remark='카드사용', pay_status=? WHERE card_num = ?`,
      [v.event_num, v.cate1, v.cate2, c.cate1_name, c.cate2_name, it.money, -it.money, v.card_gbn, LINE_STATUS.card, num],
      conn,
    );
  });
}

export async function deleteCardUse(num: number) {
  await tx(async (conn) => {
    await exec("DELETE FROM QUOTATION_LINE WHERE card_num = ?", [num], conn);
    await exec("DELETE FROM CARD_USED WHERE num = ?", [num], conn);
  });
}
