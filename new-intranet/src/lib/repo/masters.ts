import { exec, one, rows } from "../db";

/* ───── 클라이언트 fone_client ───── */
export type Client = { num: number; partner_name: string | null; partner_id: string | null };

export const listClients = (q = "") =>
  rows<Client & { projects: number }>(
    `SELECT c.num, c.partner_name, c.partner_id,
            (SELECT COUNT(*) FROM fone_project p WHERE p.client = c.partner_id) AS projects
     FROM fone_client c WHERE (? = '' OR c.partner_name LIKE ? OR c.partner_id LIKE ?) ORDER BY c.num DESC`,
    [q, `%${q}%`, `%${q}%`],
  );
export const getClient = (num: number) => one<Client>("SELECT * FROM fone_client WHERE num = ?", [num]);
export const searchClients = (q: string) =>
  rows<Client>("SELECT * FROM fone_client WHERE partner_name LIKE ? OR partner_id LIKE ? ORDER BY partner_name LIMIT 20", [
    `%${q}%`,
    `%${q}%`,
  ]);
export const insertClient = (name: string, id: string) =>
  exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [name, id]);
/** 옛 화면처럼 수정 때는 이름을 바꾸지 않고 코드만 바꾼다 */
export const updateClient = (num: number, id: string) => exec("UPDATE fone_client SET partner_id = ? WHERE num = ?", [id, num]);
export const deleteClient = (num: number) => exec("DELETE FROM fone_client WHERE num = ?", [num]);

/* ───── 업체 fone_partners ───── */
export type Partner = {
  num: number;
  company: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_hphone: string | null;
  account_number: string | null;
};
export type PartnerInput = Omit<Partner, "num">;

export const listPartners = (q = "", offset = 0, limit = 30) =>
  rows<Partner>("SELECT * FROM fone_partners WHERE (? = '' OR company LIKE ?) ORDER BY num DESC LIMIT ?, ?", [
    q,
    `%${q}%`,
    offset,
    limit,
  ]);
export const countPartners = async (q = "") =>
  (await one<{ n: number }>("SELECT COUNT(*) n FROM fone_partners WHERE (? = '' OR company LIKE ?)", [q, `%${q}%`]))?.n ?? 0;
export const getPartner = (num: number) => one<Partner>("SELECT * FROM fone_partners WHERE num = ?", [num]);
/** 지급요청서의 예금주·계좌 자동 채움 (옛 get_quotaion_partner: 업체명이 정확히 같은 첫 행) */
export const partnerByCompany = (company: string) =>
  one<Partner>("SELECT * FROM fone_partners WHERE company = ? ORDER BY num ASC LIMIT 1", [company]);
export const searchPartners = (q: string) =>
  rows<Pick<Partner, "num" | "company">>("SELECT num, company FROM fone_partners WHERE company LIKE ? ORDER BY company LIMIT 20", [
    `%${q}%`,
  ]);
export const insertPartner = (v: PartnerInput) =>
  exec(
    "INSERT INTO fone_partners (company, contact_name, contact_phone, contact_hphone, account_number) VALUES (?, ?, ?, ?, ?)",
    [v.company, v.contact_name, v.contact_phone, v.contact_hphone, v.account_number],
  );
export const updatePartner = (num: number, v: PartnerInput) =>
  exec(
    "UPDATE fone_partners SET company = ?, contact_name = ?, contact_phone = ?, contact_hphone = ?, account_number = ? WHERE num = ?",
    [v.company, v.contact_name, v.contact_phone, v.contact_hphone, v.account_number, num],
  );
export const deletePartner = (num: number) => exec("DELETE FROM fone_partners WHERE num = ?", [num]);

/* ───── 법인카드 fone_card ───── */
export type Card = { num: number; card_num: string | null; card_name: string | null };
export const listCards = () => rows<Card>("SELECT * FROM fone_card ORDER BY num ASC");
export const getCard = (num: number) => one<Card>("SELECT * FROM fone_card WHERE num = ?", [num]);
export const insertCard = (name: string, cardNum: string) =>
  exec("INSERT INTO fone_card (card_name, card_num) VALUES (?, ?)", [name, cardNum]);
export const updateCard = (num: number, name: string, cardNum: string) =>
  exec("UPDATE fone_card SET card_name = ?, card_num = ? WHERE num = ?", [name, cardNum, num]);
export const deleteCard = (num: number) => exec("DELETE FROM fone_card WHERE num = ?", [num]);

/* ───── 비용 분류 REPORT_CATEGORY1/2 ───── */
export type Cate1 = { cate_num: number; cate_title: string };
export type Cate2 = { NUM: number; CATE_NUM: string; SUBCATE_TIT: string; SUBCATE_ALIGN: number | null };

/** 대분류 '기타' — 대·소분류 이름을 직접 적는다 */
export const CATE1_ETC = 43;
/** 소분류 '기타' — 소분류 이름을 직접 적는다 */
export const CATE2_ETC = 107;
/** 소분류 미선택 */
export const CATE2_NONE = 1000;

export const listCate1 = () => rows<Cate1>("SELECT cate_num, cate_title FROM REPORT_CATEGORY1 ORDER BY cate_num ASC");
export const listCate2 = () =>
  rows<Cate2>("SELECT NUM, CATE_NUM, SUBCATE_TIT, SUBCATE_ALIGN FROM REPORT_CATEGORY2 ORDER BY CAST(CATE_NUM AS UNSIGNED), NUM");

/** 줄에 복사해 둘 분류 이름 (옛 insert_quotation_line 규칙) */
export async function resolveCategory(cate1: number, cate2: number, cate1Text: string, cate2Text: string) {
  const c1 = await one<{ cate_title: string }>("SELECT cate_title FROM REPORT_CATEGORY1 WHERE cate_num = ?", [cate1]);
  const c2 = await one<{ SUBCATE_TIT: string; SUBCATE_ALIGN: number }>(
    "SELECT SUBCATE_TIT, SUBCATE_ALIGN FROM REPORT_CATEGORY2 WHERE NUM = ?",
    [cate2],
  );
  let cate1_name = c1?.cate_title ?? "";
  let cate2_name = c2?.SUBCATE_TIT ?? "";
  if (cate1 === CATE1_ETC) {
    cate1_name = cate1Text;
    cate2_name = cate2Text;
  }
  if (cate2 === CATE2_ETC || cate2 === 0 || cate2 === CATE2_NONE) {
    cate2_name = cate2Text || cate2_name;
  }
  return { cate1_name, cate2_name, cate1_align: cate1, cate2_align: c2?.SUBCATE_ALIGN ?? null };
}
