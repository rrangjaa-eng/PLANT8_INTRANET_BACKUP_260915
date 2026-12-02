import { exec, nowKst, one, pool, rows, tx, type Db } from "../db";
import { looseOf, looseSql, orderSql, sqlText, type Sort } from "../sort";

/* ───── 클라이언트 fone_client ───── */
export type Client = { num: number; partner_name: string | null; partner_id: string | null };

export const CLIENT_SORT: Record<string, string> = { name: sqlText("c.partner_name"), code: sqlText("c.partner_id"), projects: "projects" };

export const listClients = (q = "", sort?: Sort) =>
  rows<Client & { projects: number }>(
    `SELECT c.num, c.partner_name, c.partner_id,
            (SELECT COUNT(*) FROM fone_project p WHERE p.client = c.partner_id) AS projects
     FROM fone_client c WHERE (? = '' OR ${looseSql("c.partner_name")} OR ${looseSql("c.partner_id")}) ORDER BY ${orderSql(sort, CLIENT_SORT, "c.num DESC")}`,
    [q, looseOf(q), looseOf(q)],
  );
export const getClient = (num: number) => one<Client>("SELECT * FROM fone_client WHERE num = ?", [num]);
export const insertClient = (name: string, id: string) =>
  exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [name, id]);
/** 빈칸을 뺀 이름이 같은 클라이언트 (같은 이름을 두 번 등록하지 않게, U-07) */
export const clientByName = (name: string) =>
  one<Client>("SELECT * FROM fone_client WHERE REPLACE(partner_name, ' ', '') = ? ORDER BY num ASC LIMIT 1", [name.replace(/\s+/g, "")]);
export const clientByCode = (code: string) => one<Client>("SELECT * FROM fone_client WHERE partner_id = ? ORDER BY num ASC LIMIT 1", [code]);
/** 옛 화면처럼 수정 때는 이름을 바꾸지 않고 코드만 바꾼다. 프로젝트에 적힌 코드도 같이 바꿔 연결이 끊기지 않게 한다. */
export async function updateClient(num: number, id: string): Promise<number> {
  return tx(async (c) => {
    const cur = await one<Client>("SELECT * FROM fone_client WHERE num = ?", [num], c);
    if (!cur) return 0;
    await exec("UPDATE fone_client SET partner_id = ? WHERE num = ?", [id, num], c);
    const old = (cur.partner_id ?? "").trim();
    if (!old || old === id) return 0;
    const others = await one<{ n: number }>("SELECT COUNT(*) n FROM fone_client WHERE partner_id = ? AND num <> ?", [old, num], c);
    if (Number(others?.n ?? 0) > 0) return 0; // 같은 코드를 쓰는 다른 클라이언트가 있으면 프로젝트는 건드리지 않는다
    const r = await exec("UPDATE fone_project SET client = ? WHERE client = ?", [id, old], c);
    return r.affectedRows;
  });
}
export const clientProjectCount = async (code: string) =>
  Number((await one<{ n: number }>("SELECT COUNT(*) n FROM fone_project WHERE client = ?", [code]))?.n ?? 0);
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

/** 은행·예금주는 나눠 둔 표(app_partner_account)의 값으로 정렬한다. 빈 칸은 맨 뒤로 간다. */
export const PARTNER_SORT: Record<string, string> = {
  company: sqlText("P.company"),
  contact: sqlText("P.contact_name"),
  bank: "(SELECT NULLIF(TRIM(X.bank), '') FROM app_partner_account X WHERE X.partner_num = P.num)",
  holder: "(SELECT NULLIF(TRIM(X.holder), '') FROM app_partner_account X WHERE X.partner_num = P.num)",
};

/** 업체 찾기: 업체명·담당자·예금주 일부 (예금주는 나눠 둔 표의 값, 아직 못 나눈 옛 자료는 계좌 한 줄에서 찾는다. 사용자 결정 2026-11-26) */
const PARTNER_FIND = `(? = '' OR ${looseSql("P.company")} OR ${looseSql("P.contact_name")}
  OR EXISTS (SELECT 1 FROM app_partner_account X WHERE X.partner_num = P.num AND ${looseSql("X.holder")})
  OR (NOT EXISTS (SELECT 1 FROM app_partner_account X WHERE X.partner_num = P.num) AND ${looseSql("P.account_number")}))`;
const partnerFind = (q: string) => [q, looseOf(q), looseOf(q), looseOf(q), looseOf(q)];

export const listPartners = (q = "", offset = 0, limit = 30, sort?: Sort) =>
  rows<Partner>(`SELECT P.* FROM fone_partners P WHERE ${PARTNER_FIND} ORDER BY ${orderSql(sort, PARTNER_SORT, "P.num DESC")} LIMIT ?, ?`, [
    ...partnerFind(q),
    offset,
    limit,
  ]);
export const countPartners = async (q = "") =>
  (await one<{ n: number }>(`SELECT COUNT(*) n FROM fone_partners P WHERE ${PARTNER_FIND}`, partnerFind(q)))?.n ?? 0;
export const getPartner = (num: number) => one<Partner>("SELECT * FROM fone_partners WHERE num = ?", [num]);
/** 지급요청서의 예금주·계좌 자동 채움: 업체명이 정확히 같은 등록 업체 모두 (같은 이름이 여럿이면 화면에서 고르게 한다) */
export const partnersByCompany = (company: string) =>
  rows<Partner>("SELECT * FROM fone_partners WHERE company = ? ORDER BY num ASC", [company]);
export const insertPartner = (v: PartnerInput) =>
  exec(
    "INSERT INTO fone_partners (company, contact_name, contact_phone, contact_hphone, account_number) VALUES (?, ?, ?, ?, ?)",
    [v.company, v.contact_name, v.contact_phone, v.contact_hphone, v.account_number],
  );
/**
 * 업체 수정. 업체명을 바꾸면, 아직 지급요청서를 쓰지 않은('페이먼트등록') 견적 줄의 업체명도 같이 바꿔
 * 자동 채움이 끊기지 않게 한다. (같은 이름의 등록 업체가 또 있으면 줄은 건드리지 않는다)
 * 반환: moved = 함께 바꾼 줄 수, locked = 승인이 끝난 프로젝트라 바꾸지 않고 둔 줄 수
 */
export async function updatePartner(num: number, v: PartnerInput): Promise<{ moved: number; locked: number }> {
  const none = { moved: 0, locked: 0 };
  return tx(async (c) => {
    const cur = await one<Partner>("SELECT * FROM fone_partners WHERE num = ?", [num], c);
    await exec(
      "UPDATE fone_partners SET company = ?, contact_name = ?, contact_phone = ?, contact_hphone = ?, account_number = ? WHERE num = ?",
      [v.company, v.contact_name, v.contact_phone, v.contact_hphone, v.account_number, num],
      c,
    );
    const old = (cur?.company ?? "").trim();
    const neo = (v.company ?? "").trim();
    if (!old || !neo || old === neo) return none;
    const same = await one<{ n: number }>("SELECT COUNT(*) n FROM fone_partners WHERE company = ? AND num <> ?", [old, num], c);
    if (Number(same?.n ?? 0) > 0) return none;
    // 관리팀·대표 승인이 끝난 프로젝트의 줄은 건드리지 않는다 (승인된 내용이 말없이 바뀌지 않게). 그 줄은 경영관리가 페이먼트 화면에서 업체명을 고친다
    const OPEN = "(l.pay_status IS NULL OR l.pay_status IN ('페이먼트등록','페이먼트'))";
    const LOCKED = "EXISTS (SELECT 1 FROM fone_project p WHERE p.pro_num = l.pro_num AND (p.confirm_admin = 'Y' OR p.confirm_ceo = 'Y'))";
    const r = await exec(`UPDATE QUOTATION_LINE l SET l.quo_company = ? WHERE l.quo_company = ? AND ${OPEN} AND NOT ${LOCKED}`, [neo, old], c);
    const left = await one<{ n: number }>(`SELECT COUNT(*) n FROM QUOTATION_LINE l WHERE l.quo_company = ? AND ${OPEN} AND ${LOCKED}`, [old], c);
    return { moved: r.affectedRows, locked: Number(left?.n ?? 0) };
  });
}
export const partnerLineCount = async (company: string) =>
  Number((await one<{ n: number }>("SELECT COUNT(*) n FROM QUOTATION_LINE WHERE quo_company = ?", [company]))?.n ?? 0);
export const deletePartner = (num: number) => exec("DELETE FROM fone_partners WHERE num = ?", [num]);

/* ───── 법인카드 fone_card ───── */
/** stopped: 사용 중지한 카드면 1 (app_card_off 에 줄이 있다). 중지한 카드는 사용 등록 화면의 카드 선택에서 빠지고, 사용 내역은 그대로 남는다. */
export type Card = { num: number; card_num: string | null; card_name: string | null; stopped: number };
export const CARD_MASTER_SORT: Record<string, string> = { name: sqlText("K.card_name"), num: sqlText("K.card_num"), stopped: "stopped" };
const CARD_SELECT = "SELECT K.num, K.card_num, K.card_name, (O.card_id IS NOT NULL) AS stopped FROM fone_card K LEFT JOIN app_card_off O ON O.card_id = K.num";
export const listCards = (sort?: Sort) => rows<Card>(`${CARD_SELECT} ORDER BY ${orderSql(sort, CARD_MASTER_SORT, "K.num ASC")}`);
export const getCard = (num: number) => one<Card>(`${CARD_SELECT} WHERE K.num = ?`, [num]);
/** 사용 중지(on=true)·다시 사용(on=false). 이미 그 상태면 false. */
export async function setCardOff(num: number, on: boolean, by: string): Promise<boolean> {
  const r = on
    ? await exec("INSERT IGNORE INTO app_card_off (card_id, off_at, off_by) VALUES (?, ?, ?)", [num, nowKst(), by])
    : await exec("DELETE FROM app_card_off WHERE card_id = ?", [num]);
  return r.affectedRows > 0;
}
export const insertCard = (name: string, cardNum: string) =>
  exec("INSERT INTO fone_card (card_name, card_num) VALUES (?, ?)", [name, cardNum]);
/** 카드 수정. 카드번호를 바꾸면 사용 내역·견적 줄에 적힌 카드번호도 같이 바꾼다 (목록에서 카드 이름이 사라지지 않게). */
export async function updateCard(num: number, name: string, cardNum: string): Promise<number> {
  return tx(async (c) => {
    const cur = await one<Pick<Card, "card_num">>("SELECT card_num FROM fone_card WHERE num = ?", [num], c);
    await exec("UPDATE fone_card SET card_name = ?, card_num = ? WHERE num = ?", [name, cardNum, num], c);
    const old = (cur?.card_num ?? "").trim();
    if (!old || old === cardNum) return 0;
    const r = await exec("UPDATE CARD_USED SET card_gbn = ? WHERE card_gbn = ?", [cardNum, old], c);
    await exec("UPDATE QUOTATION_LINE SET quo_company = ? WHERE quo_company = ? AND card_num IS NOT NULL", [cardNum, old], c);
    return r.affectedRows;
  });
}
export const cardUseCount = async (cardNum: string) =>
  Number((await one<{ n: number }>("SELECT COUNT(*) n FROM CARD_USED WHERE card_gbn = ?", [cardNum]))?.n ?? 0);
export const cardByNumber = (cardNum: string) => one<Card>(`${CARD_SELECT} WHERE K.card_num = ? ORDER BY K.num ASC LIMIT 1`, [cardNum]);
export const deleteCard = (num: number) =>
  tx(async (c) => {
    await exec("DELETE FROM app_card_off WHERE card_id = ?", [num], c);
    return exec("DELETE FROM fone_card WHERE num = ?", [num], c);
  });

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
  // 옛 화면처럼 소분류는 순서 값(SUBCATE_ALIGN) 차례로 보인다
  rows<Cate2>("SELECT NUM, CATE_NUM, SUBCATE_TIT, SUBCATE_ALIGN FROM REPORT_CATEGORY2 ORDER BY CAST(CATE_NUM AS UNSIGNED), SUBCATE_ALIGN, NUM");

/* ───── 비용 분류 관리 (시스템 설정 → 비용 분류) ─────
 * 옛 인트라넷에는 관리 화면이 없어 DB에 직접 넣었다. 견적 줄·법인카드 내역에는 분류 이름이 복사되어 있어
 * 이름을 바꿔도 지난 자료는 그대로다. 쓰인 분류는 지우지 못하게 한다(검색·집계가 번호로 묶인다). */

/** 분류 번호별 쓰인 횟수 (견적 줄 + 법인카드 내역) */
export async function categoryUsage(): Promise<{ c1: Map<number, number>; c2: Map<number, number> }> {
  const c1 = new Map<number, number>();
  const c2 = new Map<number, number>();
  for (const t of ["QUOTATION_LINE", "CARD_USED"]) {
    for (const r of await rows<{ k: number | null; n: number }>(`SELECT cate1_num k, COUNT(*) n FROM ${t} GROUP BY cate1_num`))
      if (r.k != null) c1.set(Number(r.k), (c1.get(Number(r.k)) ?? 0) + Number(r.n));
    for (const r of await rows<{ k: number | null; n: number }>(`SELECT cate2_num k, COUNT(*) n FROM ${t} GROUP BY cate2_num`))
      if (r.k != null) c2.set(Number(r.k), (c2.get(Number(r.k)) ?? 0) + Number(r.n));
  }
  return { c1, c2 };
}
export const getCate1 = (num: number) => one<Cate1>("SELECT cate_num, cate_title FROM REPORT_CATEGORY1 WHERE cate_num = ?", [num]);
export const getCate2 = (num: number) => one<Cate2>("SELECT NUM, CATE_NUM, SUBCATE_TIT, SUBCATE_ALIGN FROM REPORT_CATEGORY2 WHERE NUM = ?", [num]);
export const cate1ByTitle = (title: string) => one<Cate1>("SELECT cate_num, cate_title FROM REPORT_CATEGORY1 WHERE cate_title = ? LIMIT 1", [title]);
export const insertCate1 = (title: string) => exec("INSERT INTO REPORT_CATEGORY1 (cate_title) VALUES (?)", [title]);
/** 대분류 이름을 바꾸면 소분류 표에 복사돼 있는 대분류 이름도 같이 바꾼다 */
export const renameCate1 = (num: number, title: string) =>
  tx(async (c) => {
    await exec("UPDATE REPORT_CATEGORY1 SET cate_title = ? WHERE cate_num = ?", [title, num], c);
    await exec("UPDATE REPORT_CATEGORY2 SET CATE_TIT = ? WHERE CATE_NUM = ?", [title, String(num)], c);
  });
export const cate2CountOf = async (cate1: number) =>
  Number((await one<{ n: number }>("SELECT COUNT(*) n FROM REPORT_CATEGORY2 WHERE CATE_NUM = ?", [String(cate1)]))?.n ?? 0);
export const deleteCate1 = (num: number) => exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_num = ?", [num]);
export const insertCate2 = (c1: Cate1, title: string, align: number) =>
  exec("INSERT INTO REPORT_CATEGORY2 (CATE_TIT, CATE_NUM, SUBCATE_TIT, SUBCATE_ALIGN, CATE_DIVISION) VALUES (?, ?, ?, ?, 'other')", [
    c1.cate_title, String(c1.cate_num), title, align,
  ]);
export const updateCate2 = (num: number, title: string, align: number) =>
  exec("UPDATE REPORT_CATEGORY2 SET SUBCATE_TIT = ?, SUBCATE_ALIGN = ? WHERE NUM = ?", [title, align, num]);
export const deleteCate2 = (num: number) => exec("DELETE FROM REPORT_CATEGORY2 WHERE NUM = ?", [num]);
export async function usageOfCate(level: 1 | 2, num: number): Promise<number> {
  const col = level === 1 ? "cate1_num" : "cate2_num";
  let n = 0;
  for (const t of ["QUOTATION_LINE", "CARD_USED"]) n += Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${t} WHERE ${col} = ?`, [num]))?.n ?? 0);
  return n;
}

/** 줄에 복사해 둘 분류 이름 (옛 insert_quotation_line 규칙) */
/** db: 트랜잭션 안에서 부를 때는 그 연결을 넘긴다 (연결을 하나 더 잡지 않게) */
export async function resolveCategory(cate1: number, cate2: number, cate1Text: string, cate2Text: string, db: Db = pool()) {
  const c1 = await one<{ cate_title: string }>("SELECT cate_title FROM REPORT_CATEGORY1 WHERE cate_num = ?", [cate1], db);
  const c2 = await one<{ SUBCATE_TIT: string; SUBCATE_ALIGN: number }>(
    "SELECT SUBCATE_TIT, SUBCATE_ALIGN FROM REPORT_CATEGORY2 WHERE NUM = ?",
    [cate2],
    db,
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
