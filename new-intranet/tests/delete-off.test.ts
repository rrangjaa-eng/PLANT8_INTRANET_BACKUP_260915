/**
 * 목록이 「삭제」를 미리 끄는 판단(한 번에 세기)이 지울 때의 판단(하나씩 세기)과 같은 답인가.
 * 앞뒤 빈칸·대소문자·악센트 글자·빈 이름, 같은 이름의 다른 등록과 계좌까지 견준다. DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { exec, pool } from "@/lib/db";
import { savePartnerAccount } from "@/lib/repo/accounts";
import { cardUseCount, cardUseCounts, clientProjectCount, clientProjectCounts, deletePartner, partnersInUse, partnerWithAcc, PARTNER_VER } from "@/lib/repo/masters";
import { applySchema } from "@/lib/schema";
import { verOf } from "@/lib/ver";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";

let up = false;
const T = "__do", id = async (sql: string, v: unknown[]) => Number((await exec(sql, v)).insertId);
const clean = async () => {
  for (const [t, c] of [["CARD_USED", "TRIM(card_gbn)"], ["fone_card", "TRIM(card_num)"], ["fone_project", "TRIM(client)"], ["fone_client", "TRIM(partner_id)"], ["QUOTATION_LINE", "TRIM(quo_company)"], ["QUOTATION_PAYMENT", "TRIM(com_name)"]]) await exec(`DELETE FROM ${t} WHERE ${c} LIKE ?`, [likeStart(T)]);
  await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE TRIM(P.company) LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM fone_partners WHERE TRIM(company) LIKE ?", [likeStart(T)]);
};
beforeAll(async () => { up = await dbUp(); if (up) { await applySchema(pool()); await clean(); } });
afterAll(async () => { if (up) await clean(); });

/** 등록한 이름 → 쓰인 곳에 적힌 이름 */
const NAMES: [string, string | null][] = [["__do가", "__do가"], ["__do나", " __do나 "], [" __do다", "__do다"], ["__doCafé", "__docafe"], ["__doABC", "__doabc"], ["__do안쓰임", null]];

it("카드와 클라이언트", async (t) => {
  if (!up) return t.skip();
  const cards: [number, string][] = [], clients: [number, string][] = [];
  for (const [name, used] of NAMES) {
    cards.push([await id("INSERT INTO fone_card (card_num, card_name) VALUES (?, 'x')", [name]), name]);
    clients.push([await id("INSERT INTO fone_client (partner_id, partner_name) VALUES (?, 'x')", [name]), name]);
    if (used === null) continue;
    await exec("INSERT INTO CARD_USED (card_gbn) VALUES (?)", [used]);
    await exec("INSERT INTO fone_project (project_name, client) VALUES ('__do', ?)", [used]);
  }
  const blank = await id("INSERT INTO fone_card (card_num, card_name) VALUES ('', '__do빈')", []);
  const used = [await cardUseCounts(cards.map((c) => c[1])), await clientProjectCounts(clients.map((c) => c[1]))];
  await exec("DELETE FROM fone_card WHERE num = ?", [blank]);
  for (const [n, name] of cards) expect([name, used[0].get(n) ?? 0]).toEqual([name, await cardUseCount(name)]);
  for (const [n, name] of clients) expect([name, used[1].get(n) ?? 0]).toEqual([name, await clientProjectCount(name)]);
  expect(used[0].get(cards[0][0])).toBe(1);
  expect(used[0].has(cards[5][0]) || used[0].has(blank)).toBe(false);
});

it("업체: 끈 것은 지울 수 없고, 켠 것은 지워진다", async (t) => {
  if (!up) return t.skip();
  const add = async (company: string, no = "") => {
    const n = await id("INSERT INTO fone_partners (company, contact_name) VALUES (?, '담당')", [company]);
    if (no) await savePartnerAccount(n, { bank: "신한은행", account: no, holder: "예금" }, pool());
    return n;
  };
  for (const [name, used] of NAMES) {
    await add(name);
    if (used !== null) await exec("INSERT INTO QUOTATION_LINE (quo_company, pro_num) VALUES (?, 0)", [used]);
  }
  await exec("INSERT INTO QUOTATION_PAYMENT (com_name, pro_num) VALUES ('__do결제', 0), ('__do둘', 0), ('__do계좌', 0)");
  const all = [await add("__do결제"), await add("__do둘"), await add("__do둘"), await add("__do계좌", "110-123-456789"), await add("__do계좌")];
  const at = async () => {
    const nums = (await pool().query("SELECT num FROM fone_partners WHERE TRIM(company) LIKE ? ORDER BY num DESC", [likeStart(T)]))[0] as { num: number }[];
    return Promise.all(nums.map(async (r) => (await partnerWithAcc(Number(r.num)))!));
  };
  const off = await partnersInUse(await at());
  expect([off.has(all[0]), off.has(all[1]), off.has(all[2]), off.has(all[3]), off.has(all[4])]).toEqual([true, false, false, true, false]);
  let gone = 0;
  for (const p of await at()) {
    const { acc: _acc, ...row } = p, shut = (await partnersInUse([p])).has(p.num);
    const done = await deletePartner(p.num, verOf(row, PARTNER_VER)).then(() => true, () => false);
    expect([p.company, done]).toEqual([p.company, !shut]);
    if (done) gone++;
  }
  expect(gone).toBeGreaterThanOrEqual(3);
});
