/**
 * 페이먼트의 업체 번호(app_payment_partner, repo/paymentPartner.ts): 업체명을 바꿔도 예전 이름으로 올린 페이먼트를 그 업체로 읽는다.
 * 만든 자료는 끝에 지운다. DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { dropPayments } from "./dropPayments";
import { exec, one, pool, rows } from "@/lib/db";
import { kstTodayIso } from "@/lib/dates";
import { verOf } from "@/lib/ver";
import { accountEdits } from "@/lib/repo/paymentSigns";
import { accountMismatch, partnersByCompany, savePartnerAccount } from "@/lib/repo/accounts";
import { deletePartner, getPartner, PARTNER_VER, partnerPayCount, partnersInUse, updatePartner } from "@/lib/repo/masters";
import { ALONG_NOTE, companyNowOf, linkPaymentPartners, payPartnerIs, payPartnerLike, savePaymentPartner } from "@/lib/repo/paymentPartner";
import { listPayments, paymentCompanies, paymentCounts } from "@/lib/repo/payments";
import { nameKey, type Member } from "@/lib/roles";
import type { Cond } from "@/lib/sort";

let up = false, pro = 0, seq = 0;
const TAG = `__pp${process.pid}`, OLD = `${process.env.DB_NAME}_pplink`;
const co = (t: string) => `${TAG}${t}${++seq}`;
const acc = (no: string) => ({ bank: "신한은행", account: no, holder: "예금" });
const partner = async (company: string, no = "110-111-111111") => {
  const n = (await exec("INSERT INTO fone_partners (company, account_number) VALUES (?, '')", [company])).insertId;
  await savePartnerAccount(n, acc(no));
  return n;
};
const pay = async (company: string, no = "110-111-111111") =>
  (await exec(
    `INSERT INTO QUOTATION_PAYMENT (pro_num, pay_wirteid, paywrite_name, pay_money, pay_account, remark, com_name, tax, app_date, PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO)
     VALUES (?, 'x', 'x', '100', ?, '시험', ?, '없음', '2026-12-28 09:00:00', 'Y', 'N', 'N', 'N')`, [pro, `신한은행 ${no} 예금`, company])).insertId;
const linkOf = async (n: number) => (await one<{ p: number }>("SELECT partner_num p FROM app_payment_partner WHERE pay_num = ?", [n]))?.p ?? null;
const rename = async (n: number, company: string, no = "110-111-111111") => {
  const p = (await getPartner(n))!;
  return updatePartner(n, verOf(p, PARTNER_VER), { company, contact_name: "", contact_phone: "", contact_hphone: "", account_number: `신한은행 ${no} 예금` }, acc(no));
};
const drop = async (n: number) => deletePartner(n, verOf(await getPartner(n), PARTNER_VER));
const found = async (is: Cond) => (await rows<{ num: number }>(`SELECT A.num FROM QUOTATION_PAYMENT A WHERE A.pro_num = ? AND ${is.sql} ORDER BY A.num`, [pro, ...is.params])).map((r) => r.num);
const differs = async (n: number, company: string) => (await accountMismatch([{ num: n, com_name: company, pay_account: "신한은행 110-111-111111 예금" }])).get(n);
/** 페이먼트 저장이 부르는 것 그대로 */
const saved = (n: number, no = "") => savePaymentPartner(n, async (c) => (await partnersByCompany([c])).get(c) ?? [], (x) => x.acc.account === no, pool());

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  pro = (await exec("INSERT INTO fone_project (project_name, confirm_admin, confirm_ceo) VALUES (?, 'N', 'N')", [TAG])).insertId;
});
afterAll(async () => {
  if (up) {
    await exec(`DROP DATABASE IF EXISTS \`${OLD}\``);
    await dropPayments("pro_num = ?", [pro]);
    await exec("DELETE FROM fone_project WHERE pro_num = ?", [pro]);
    await exec("DELETE L FROM app_audit_log L JOIN fone_partners P ON P.num = L.target_num WHERE L.kind = 'partner' AND LEFT(P.company, ?) = ?", [TAG.length, TAG]);
    await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE LEFT(P.company, ?) = ?", [TAG.length, TAG]);
    await exec("DELETE FROM fone_partners WHERE LEFT(company, ?) = ?", [TAG.length, TAG]);
  }
  await pool().end();
});

describe("업체명을 바꾼 뒤", () => {
  it("예전 이름으로 올린 페이먼트도 등록 계좌와 견주고, 새 이름과 예전 이름으로 찾아진다. 적힌 이름은 그대로다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = co("가"), b = co("나"), p = await partner(a), n = await pay(a), other = await pay(co("다"));
    expect(await differs(n, a)).toBeUndefined();
    await rename(p, b);
    expect(await linkOf(n)).toBe(p);
    expect(await differs(n, a)).toBeUndefined();
    expect(await companyNowOf({ num: n, com_name: a })).toBe(b);
    for (const name of [a, b]) expect(await found(payPartnerLike(name))).toEqual([n]);
    expect([await found(payPartnerIs(a)), await found(payPartnerIs(b))]).toEqual([[], [n]]);
    expect(await found(payPartnerIs(TAG))).toEqual([]);
    expect(await found(payPartnerLike(TAG))).toContain(other);
    expect((await one<{ c: string }>("SELECT com_name c FROM QUOTATION_PAYMENT WHERE num = ?", [n]))!.c).toBe(a);
    // 계좌가 정말 다르면 그대로 알린다
    await rename(p, b, "110-999-999999");
    expect(await differs(n, a)).toBe("differs");
  });
  it("목록의 업체명 칸·찾는 말과 업체 등록의 건수가 번호로 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = co("가"), b = co("나"), p = await partner(a), n = await pay(a);
    await rename(p, b);
    const boss = { neo_no: 0, neo_id: "zq", neo_name: "x", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null } as Member;
    const nums = async (f: object) => (await listPayments({ gyear: "all", ...f } as never, boss, 0, 50)).list.map((x) => x.num);
    for (const name of [a, b]) for (const f of [{ partner: name }, { any: name }]) expect(await nums(f)).toEqual([n]);
    expect([await nums({ company: a }), await nums({ company: b })]).toEqual([[], [n]]);
    for (const name of [a, b]) expect(await paymentCompanies(boss, name)).toEqual([name]);
    const count = await paymentCounts([a, b, co("없음")], boss);
    expect([count(a), count(b), count(TAG)]).toEqual([0, 1, 0]);
    // 승인 완료 · 지급예정일 없음
    expect(await nums({ partner: b, confirm: "U" })).toEqual([]);
    await exec("UPDATE QUOTATION_PAYMENT SET REQ_MANAGER = 'Y', REQ_ADMIN = 'Y', REQ_CEO = 'Y' WHERE num = ?", [n]);
    expect(await nums({ partner: b, confirm: "U" })).toEqual([n]);
    await exec("INSERT INTO app_payment_due (pay_num, due_date, updated_by, updated_at) VALUES (?, '2099-01-01', 'x', '2026-12-28 09:00:00')", [n]);
    expect(await nums({ partner: b, confirm: "U" })).toEqual([]);
  });
  it("같은 이름의 다른 등록이 남으면 어느 쪽인지 정할 수 없는 페이먼트는 잇지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = co("가"), p = await partner(a), q = await partner(a, "110-222-222222"), n = await pay(a), m = await pay(a, "110-222-222222");
    await saved(m, "110-222-222222");
    expect([await linkOf(n), await linkOf(m)]).toEqual([null, q]);
    await rename(p, co("나"));
    expect(await linkOf(n)).toBeNull();
  });
  it("예전 이름으로 올린 페이먼트가 있는 업체는 지울 수 없다. 같은 이름의 다른 등록이 있으면 그 등록으로 옮긴다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = co("가"), b = co("나"), p = await partner(a), n = await pay(a);
    await rename(p, b);
    expect(await partnerPayCount(b)).toBe(1);
    const row = async (x: number, name: string, no: string) => ({ num: x, company: name, acc: (await partnersByCompany([name])).get(name)!.find((r) => r.num === x)!.acc ?? acc(no) });
    expect([...(await partnersInUse([await row(p, b, "110-111-111111")]))]).toEqual([p]);
    await expect(drop(p)).rejects.toThrow("페이먼트 1건");
    const q = await partner(b, "110-222-222222");
    await drop(p);
    expect(await linkOf(n)).toBe(q);
  });
});

describe("업체명을 바꾼 뒤 예전 이름을 다시 쓸 때", () => {
  it("예전 이름으로 새 업체를 등록해도 페이먼트는 한 업체의 것이고, 페이먼트가 없는 새 업체는 지울 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = co("가"), b = co("나"), p = await partner(a);
    await pay(a);
    await rename(p, b);
    const q = await partner(a);
    expect([await partnerPayCount(a), await partnerPayCount(b)]).toEqual([0, 1]);
    const row = async (x: number, name: string) => ({ num: x, company: name, acc: (await partnersByCompany([name])).get(name)!.find((r) => r.num === x)!.acc });
    expect([...(await partnersInUse([await row(p, b), await row(q, a)]))]).toEqual([p]);
    await drop(q);
    expect(await getPartner(q)).toBeFalsy();
  });
  it("「계좌 바뀜」: 이름만 바꾼 업체에는 없고, 이미 페이먼트가 있는 이름으로 다른 업체가 바뀌거나 페이먼트 뒤에 등록된 업체에는 이름을 바꿔도 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const log = (n: number, action: string, company: [string, string]) => exec(
      "INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, target_num, title, detail) VALUES (?, 'x', 'x', 'partner', ?, ?, '', ?)", [`${kstTodayIso()} 09:00:00`, action, n, JSON.stringify({ changes: { company } })]);
    const sign = async (c: string) => (await accountEdits([c])).get(nameKey(c))?.kind;
    const a = co("가"), b = co("나"), p = await partner(a);
    await pay(a);
    await rename(p, b);
    await log(p, "수정", [a, b]);
    expect(await sign(b)).toBeUndefined();
    const c = co("다"), d = co("라"), q = await partner(d);
    await pay(c);
    await rename(q, c);
    await log(q, "수정", [d, c]);
    expect(await sign(c)).toBe("renamed");
    const e = co("마"), f = co("바");
    await pay(e);
    const r = await partner(e);
    await log(r, "추가", ["", e]);
    await rename(r, f);
    expect(await sign(f)).toBe("added");
  });
  it("「계좌 바뀜」: 쓰던 업체명을 비켜 놓고 그 이름에 다른 계좌를 넣으면 있고(새로 등록·다른 업체의 이름을 바꿈), 한 저장에서 함께 바뀐 다른 계좌 등록에는 없다", async (ctx) => {
    if (!up) return ctx.skip();
    const log = (n: number, action: string, company: [string, string], note?: string) => exec(
      "INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, target_num, title, detail) VALUES (?, 'x', 'x', 'partner', ?, ?, '', ?)", [`${kstTodayIso()} 09:00:00`, action, n, JSON.stringify({ changes: { company }, note })]);
    const sign = async (c: string) => (await accountEdits([c])).get(nameKey(c))?.kind;
    for (const how of ["added", "renamed"] as const) {
      const a = co(`비${how}`), b = co(`켜${how}`), p = await partner(a);
      await pay(a);
      await rename(p, b);
      await log(p, "수정", [a, b]);
      if (how === "added") await log(await partner(a), "추가", ["", a]);
      else {
        const c = co("딴"), q = await partner(c);
        await rename(q, a);
        await log(q, "수정", [c, a]);
      }
      expect([await sign(a), await sign(b)], how).toEqual([how, undefined]);
    }
    // 같은 사업자등록번호로 계좌 둘. 페이먼트는 어느 쪽에 이어져 있어도 같다
    for (const at of [0, 1]) {
      const a = co(`묶${at}`), b = co(`음${at}`), two = [await partner(a), await partner(a, "110-222-222222")];
      const n = await pay(a);
      await exec("DELETE FROM app_payment_partner WHERE pay_num = ?", [n]);
      await exec("INSERT INTO app_payment_partner (pay_num, partner_num, com_name, updated_at) VALUES (?, ?, ?, NOW())", [n, two[at], a]);
      for (const p of two) await rename(p, b);
      await log(two[1], "수정", [a, b], ALONG_NOTE);
      await log(two[0], "수정", [a, b]);
      expect(await sign(b), String(at)).toBeUndefined();
      // 따로 저장해 같은 이름이 된 등록은 함께 바뀐 것이 아니다
      const z = await partner(a, "110-333-333333");
      await rename(z, b);
      await log(z, "수정", [a, b]);
      expect(await sign(b), String(at)).toBe("renamed");
    }
  });
});

describe("저장할 때와 예전 자료", () => {
  it("저장: 업체명이 그대로면 이은 번호를 지키고, 업체명을 바꾸면 새 업체에 잇는다. 모르는 업체면 푼다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = co("가"), c = co("다"), p = await partner(a), q = await partner(c), n = await pay(a);
    await saved(n);
    await rename(p, co("나"));
    await saved(n);
    expect(await linkOf(n)).toBe(p);
    await exec("UPDATE QUOTATION_PAYMENT SET com_name = ? WHERE num = ?", [c, n]);
    await saved(n);
    expect(await linkOf(n)).toBe(q);
    await exec("UPDATE QUOTATION_PAYMENT SET com_name = ? WHERE num = ?", [co("라"), n]);
    await saved(n);
    expect(await linkOf(n)).toBeNull();
  });
  it("가져오기 회차 끝: 정확히 한 업체와 맞는 것만 잇고, 업체명이 바뀌어 들어온 것은 풀고 다시 잇는다. 예전 인트라넷 쪽 이름으로도 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    const a = co("가"), t = co("둘"), c = co("다"), old = co("옛"), p = await partner(a), r = await partner(c), s = await partner(co("새"));
    await partner(t); await partner(t, "110-222-222222");
    const one1 = await pay(` ${a} `), two = await pay(t), none = await pay(co("없음")), late = await pay(old);
    await exec(`DROP DATABASE IF EXISTS \`${OLD}\``);
    await exec(`CREATE DATABASE \`${OLD}\` DEFAULT CHARACTER SET utf8mb4`);
    await exec(`CREATE TABLE \`${OLD}\`.fone_partners (num INT PRIMARY KEY, company VARCHAR(100))`);
    await exec(`INSERT INTO \`${OLD}\`.fone_partners VALUES (?,?),(2000000000,?)`, [s, old, `${old}없는업체`]);
    await linkPaymentPartners();
    expect([await linkOf(one1), await linkOf(two), await linkOf(none), await linkOf(late)]).toEqual([p, null, null, null]);
    expect(await linkPaymentPartners(OLD)).toBe(1); // 새 인트라넷에서만 업체명을 바꾼 것
    expect(await linkOf(late)).toBe(s);
    expect(await linkPaymentPartners(OLD)).toBe(0);
    await exec("UPDATE QUOTATION_PAYMENT SET com_name = ? WHERE num = ?", [c, one1]); // 예전 인트라넷에서 업체를 바꿔 들어옴
    expect(await companyNowOf({ num: one1, com_name: c })).toBe(c); // 다시 잇기 전에도 옛 번호를 쓰지 않는다
    expect(await linkPaymentPartners(OLD)).toBe(1);
    expect(await linkOf(one1)).toBe(r);
  });
});
