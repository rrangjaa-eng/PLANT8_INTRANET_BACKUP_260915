/**
 * 옛 화면에서 누른 삭제가 다른 직원이 방금 고친 내용을 지우지 않는다.
 *  - 코드 검사: 삭제 단추(action={remove…})는 모두 지문을 보내고, 삭제 동작은 모두 지문을 견준다. 새 삭제 단추를 더해도 여기서 걸린다.
 *  - DB 시험: 목록이 보낸 지문과 잠근 행의 지문이 같은 모양인가(같으면 지워지고, 고쳐졌으면 남는가).
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, tx } from "@/lib/db";
import { checkDelete } from "@/lib/fresh";
import { PAYMENT_TABLES } from "@/lib/paymentTables";
import { STALE_DELETE, verOf } from "@/lib/ver";
import { setCarry, setKept } from "@/lib/repo/carry";
import { CARD_VER, cardVersForProject, deleteCardUse, getCardUse } from "@/lib/repo/cards";
import { LINE_VER } from "@/lib/repo/lines";
import { CARD_MASTER_VER, CATE1_VER, CATE2_VER, CLIENT_VER, deleteCard, deleteCate1, deleteCate2, getCard, getCate1, getCate2, PARTNER_VER, setCardOff, setCateOff } from "@/lib/repo/masters";
import { deletePayment, getPayment, PAYMENT_DELETE_VER } from "@/lib/repo/payments";
import { deleteProject, getProject, listProjects, PROJECT_DELETE_VER } from "@/lib/repo/projects";
import type { Member } from "@/lib/roles";

const SRC = path.resolve(__dirname, "../src");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(SRC).map((f) => ({ f: path.relative(SRC, f), s: fs.readFileSync(f, "utf8") }));

/** 직원·리저브 삭제의 지문은 같은 날 고친 PR 91 에 있다(두 벌로 만들지 않는다). 그 PR 과 합쳐지면 이 목록을 비운다 */
const IN_PR91 = /members\/|reserve\//;

describe("삭제 단추와 삭제 동작", () => {
  it("삭제 폼은 모두 지문을 보낸다", () => {
    const forms = files.filter((x) => x.f.endsWith(".tsx")).flatMap(({ f, s }) =>
      [...s.matchAll(/<ActionForm\b[^>]*action=\{[^}]*\bremove[A-Z]\w*[^}]*\}[\s\S]*?<\/ActionForm>/g)].map((m) => ({ f, form: m[0] })));
    expect(forms.length).toBeGreaterThanOrEqual(14);
    expect(forms.filter((x) => !/name="_ver"|name="was"|\bver=\{/.test(x.form) && !IN_PR91.test(x.f)).map((x) => x.f)).toEqual([]);
  });
  it("삭제 동작은 모두 지문을 견준다", () => {
    const acts = files.filter((x) => /ctions\.ts$/.test(x.f)).flatMap(({ f, s }) =>
      [...s.matchAll(/export async function (remove\w+)[\s\S]*?\n\}\n/g)].map((m) => ({ name: `${f} ${m[1]}`, code: m[0] })));
    expect(acts.length).toBeGreaterThanOrEqual(14);
    expect(acts.filter((x) => !/checkDelete\(|lockLedger\(|_ver/.test(x.code) && !IN_PR91.test(x.name)).map((x) => x.name)).toEqual([]);
  });
  it("지문이 비었거나 다르면 막고, 같으면 지나간다", () => {
    const row = { a: 1 };
    expect(() => checkDelete(verOf(row, ["a"]), row, ["a"])).not.toThrow();
    expect(() => checkDelete(verOf({ a: 2 }, ["a"]), row, ["a"])).toThrow(STALE_DELETE);
    expect(() => checkDelete("", row, ["a"])).toThrow(STALE_DELETE);
  });
});

/**
 * 삭제가 실제로 지우는 표 전부와, 그 내용을 삭제 지문의 어느 칸이 지키나. 글(string)이면 지문에 넣지 않는 까닭이다.
 * 삭제 함수에 DELETE 를 더하면 여기서 걸린다: 지문 칸을 더하거나 까닭을 적는다.
 */
const GUARDED: { file: string; at: RegExp; ver: string[]; tables: Record<string, string[] | string> }[] = [
  { file: "projects", at: /export const deleteProject = [\s\S]*?\n\};\n/, ver: PROJECT_DELETE_VER, tables: { fone_project: ["project_name", "confirm_manager"], QUOTATION_LINE: ["delete_sig"], app_project_carry: ["delete_sig"], app_ledger: ["delete_sig"] } },
  { file: "cards", at: /export async function deleteCardUse[\s\S]*?\n\}\n/, ver: CARD_VER, tables: { CARD_USED: ["used_money"], QUOTATION_LINE: "카드 사용을 옮겨 적은 항목이라 사용 내역의 지문이 지킨다" } },
  { file: "masters", at: /export const deleteCard = [\s\S]*?\n {2}\}\);\n/, ver: CARD_MASTER_VER, tables: { fone_card: ["card_name", "card_num"], app_card_off: ["stopped"] } },
  { file: "masters", at: /const deleteCate = [\s\S]*?\n\};\n/, ver: CATE1_VER, tables: { REPORT_CATEGORY1: ["cate_title"], app_cate_off: ["stopped"] } },
  { file: "masters", at: /const deleteCate = [\s\S]*?\n\};\n/, ver: CATE2_VER, tables: { REPORT_CATEGORY1: ["SUBCATE_TIT"], app_cate_off: ["stopped"] } },
  { file: "masters", at: /export const deleteClient = [\s\S]*?;\n/, ver: CLIENT_VER, tables: { fone_client: ["partner_id"] } },
  { file: "masters", at: /export async function deletePartner[\s\S]*?\n\}\n/, ver: PARTNER_VER, tables: { fone_partners: ["account_number"], app_partner_account: ["account_number"] } },
  { file: "lines", at: /export const deleteLine = .*\n/, ver: LINE_VER, tables: { QUOTATION_LINE: ["quo_execute"] } },
  { file: "payments", at: /export async function deletePayment[\s\S]*?\n\}\n/, ver: PAYMENT_DELETE_VER, tables: { QUOTATION_PAYMENT: ["pay_money", "PAY_STATUS"], PAYMENT_TABLES: "아래 시험이 표마다 본다" } },
];
/** 페이먼트에 붙는 표 가운데 결재 내용(body)이 아닌 것 */
const PAY_SIDE: Record<string, string[] | string> = {
  app_payment_due: ["due_seen"],
  app_payment_line: ["line_nums", "body_lines"],
  app_payment_calc: "세금 식을 바꾸기 전 금액: 계산에만 쓰고 화면에서 고치지 않는다",
};
const repo = (f: string) => files.find((x) => x.f === path.join("lib", "repo", `${f}.ts`))!.s;

describe("삭제 지문에는 함께 사라지는 것이 모두 든다", () => {
  it("삭제 함수가 지우는 표마다 지문 칸이나 까닭이 있다", () => {
    for (const g of GUARDED) {
      const code = g.at.exec(repo(g.file))?.[0] ?? "";
      const cut = [...code.matchAll(/DELETE FROM (\$\{[\w.]+\}|\w+)/g)].map((m) => ({ "${t.table}": "REPORT_CATEGORY1", "${table}": "PAYMENT_TABLES" })[m[1]] ?? m[1]);
      expect([...new Set(cut)].sort(), `${g.file} ${g.at}`).toEqual(Object.keys(g.tables).sort());
      for (const [t, cols] of Object.entries(g.tables)) if (typeof cols !== "string") for (const c of cols) expect(g.ver, t).toContain(c);
    }
  });
  it("페이먼트에 붙는 표도 모두 그렇다", () => {
    for (const { table, body } of PAYMENT_TABLES) {
      const cols = body ? [body.as] : PAY_SIDE[table];
      expect(cols, table).toBeTruthy();
      if (typeof cols !== "string") for (const c of cols) expect(PAYMENT_DELETE_VER, table).toContain(c);
    }
  });
  it("프로젝트와 함께 지워지는 이월·원장은 적은 값의 칸이 모두 든다", () => {
    const sql = fs.readdirSync(path.resolve(__dirname, "../sql")).map((f) => fs.readFileSync(path.resolve(__dirname, "../sql", f), "utf8")).join("\n");
    const sig = /const DELETE_SIG = [\s\S]*?AS delete_sig/.exec(repo("projects"))![0];
    for (const [table, as] of [["app_project_carry", "dc"], ["app_ledger", "dg"]]) {
      const made = new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)\\n\\)`).exec(sql)![1];
      const cols = [...made.matchAll(/^ {2}([a-z_]+)\s/gm), ...sql.matchAll(new RegExp(`ALTER TABLE ${table}\\s+ADD COLUMN (\\w+)`, "g"))].map((m) => m[1]).filter((c) => !["pro_num", "by_id", "by_name", "updated_at"].includes(c));
      expect(cols.length, table).toBeGreaterThanOrEqual(2);
      for (const c of cols) expect(sig, table).toContain(`"${as}.${c}"`);
    }
  });
  it("견적 표는 법인카드 지문을 표에 보일 항목보다 먼저 읽는다", () => {
    const s = files.find((x) => x.f.endsWith(path.join("[id]", "lines", "page.tsx")))!.s;
    expect(s.indexOf("await cardVersForProject(")).toBeGreaterThan(0);
    expect(s.indexOf("await cardVersForProject(")).toBeLessThan(s.indexOf("listLines(p.pro_num"));
  });
});

describe("DB", () => {
  let up = false, pro = 0, use = 0;
  const NAME = "__t_stale_delete";
  beforeAll(async () => {
    if (!(up = await dbUp())) return;
    pro = (await exec("INSERT INTO fone_project (project_name, writeid, project_edate) VALUES (?, 'zq', '2026-12-28')", [NAME])).insertId;
    use = (await exec("INSERT INTO CARD_USED (event_num, writeID, used_name, used_money, used_reason, gubun) VALUES (?, 'zq', '시험', 1000, '식비', '')", [pro])).insertId;
  });
  afterAll(async () => {
    if (!up) return;
    await exec("DELETE FROM CARD_USED WHERE num = ?", [use]);
    for (const t of ["QUOTATION_LINE", "app_ledger", "app_project_carry"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [pro]);
    await exec("DELETE FROM app_project_gone WHERE pro_num = ?", [pro]);
    await exec("DELETE FROM fone_project WHERE project_name = ?", [NAME]);
  });
  it("법인카드 사용: 화면을 연 뒤 금액이 바뀌면 남고, 다시 연 화면에서는 지워진다", async (ctx) => {
    if (!up) return ctx.skip();
    const old = (await cardVersForProject(pro)).get(use)!;
    expect(old).toBe(verOf(await getCardUse(use), CARD_VER));
    await exec("UPDATE CARD_USED SET used_money = 2000 WHERE num = ?", [use]);
    await expect(deleteCardUse(use, undefined, (now) => checkDelete(old, now, CARD_VER))).rejects.toThrow(STALE_DELETE);
    expect(await getCardUse(use)).toBeTruthy();
    const now = (await cardVersForProject(pro)).get(use)!;
    expect(await deleteCardUse(use, undefined, (r) => checkDelete(now, r, CARD_VER))).toBe(true);
  });
  const boss = { neo_id: "zq", neo_name: "시험", neo_auth: 9, neo_team: "경영관리", neo_subteam: "경영관리" } as unknown as Member;
  const seen = async () => {
    const r = (await listProjects({ search: NAME } as never, boss, 0, 50) as unknown as { list: { pro_num: number }[] }).list.find((x) => x.pro_num === pro);
    return verOf(r, PROJECT_DELETE_VER);
  };
  const guard = (sent: string) => (now: object) => (checkDelete(sent, now, PROJECT_DELETE_VER), null);
  it("프로젝트: 화면을 연 뒤 함께 지워질 것(항목 추가·금액, 이월, 원장 추가·금액)이 바뀔 때마다 지우지 않고, 다시 연 화면에서는 지워진다", async (ctx) => {
    if (!up) return ctx.skip();
    const steps: Record<string, () => Promise<unknown>> = {
      "항목 추가": () => exec("INSERT INTO QUOTATION_LINE (pro_num, quo_company, quo_execute) VALUES (?, '시험', '1000')", [pro]),
      "항목 금액": () => exec("UPDATE QUOTATION_LINE SET quo_execute = '2000' WHERE pro_num = ?", [pro]),
      "이월 확정": () => setCarry(pro, 2027, boss),
      "올해에 둠": () => setKept(pro, 2026, boss),
      "원장 추가": () => exec("INSERT INTO app_ledger (pro_num, year, sales, cost, memo, updated_at) VALUES (?, 2026, 100, 50, '', NOW())", [pro]),
      "원장 금액": () => exec("UPDATE app_ledger SET sales = 200 WHERE pro_num = ?", [pro]),
      "원장 메모": () => exec("UPDATE app_ledger SET memo = '확인함' WHERE pro_num = ?", [pro]),
    };
    for (const [what, change] of Object.entries(steps)) {
      const old = await seen();
      expect(old, what).not.toBe("");
      await change();
      await expect(deleteProject(pro, guard(old)), what).rejects.toThrow(STALE_DELETE);
      expect(await getProject(pro), what).toBeTruthy();
    }
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM QUOTATION_LINE WHERE pro_num = ?", [pro]))?.n).toBe(1);
    await deleteProject(pro, guard(await seen()));
    expect(await getProject(pro)).toBeUndefined();
    // 지운 뒤 늦게 온 이월 저장은 막는다: 지워진 프로젝트에 이월만 남지 않게
    await expect(setCarry(pro, 2027, boss)).rejects.toThrow("삭제된 프로젝트");
    expect(await one("SELECT 1 x FROM app_project_carry WHERE pro_num = ?", [pro])).toBeUndefined();
  });
  it("보유 카드·대분류·소분류: 화면을 연 뒤 사용 중지·다시 사용이 바뀌면 지우지 않고, 지운 뒤에는 중지 표시가 남지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const card = (await exec("INSERT INTO fone_card (card_name, card_num) VALUES (?, '0000-zq')", [NAME])).insertId;
    const c1 = (await exec("INSERT INTO REPORT_CATEGORY1 (cate_title) VALUES (?)", [NAME])).insertId;
    const c2 = (await exec("INSERT INTO REPORT_CATEGORY2 (CATE_NUM, CATE_TIT, SUBCATE_TIT, SUBCATE_ALIGN) VALUES ('0', '', ?, 1)", [NAME])).insertId;
    try {
      const all = [
        { get: (db?: never) => getCard(card, db), ver: CARD_MASTER_VER, off: (on: boolean) => setCardOff(card, on, "zq"), del: (g: never) => deleteCard(card, g) },
        { get: (db?: never) => getCate1(c1, db), ver: CATE1_VER, off: (on: boolean) => setCateOff(1, c1, on, "zq"), del: (g: never) => deleteCate1(c1, g) },
        { get: (db?: never) => getCate2(c2, db), ver: CATE2_VER, off: (on: boolean) => setCateOff(2, c2, on, "zq"), del: (g: never) => deleteCate2(c2, g) },
      ];
      for (const x of all) {
        const del = (sent: string) => x.del((async (db: never) => (checkDelete(sent, await x.get(db), x.ver), "")) as never);
        for (const on of [true, false]) {
          const old = verOf(await x.get(), x.ver);
          expect(await x.off(on)).toBe(true);
          await expect(del(old)).rejects.toThrow(STALE_DELETE);
          expect(await x.get()).toBeTruthy();
        }
        await x.off(true);
        await del(verOf(await x.get(), x.ver));
        expect(await x.get()).toBeUndefined();
        expect(await x.off(true)).toBe(false);
      }
      expect(await one("SELECT 1 x FROM app_card_off WHERE card_id = ?", [card])).toBeUndefined();
      expect(await one("SELECT 1 x FROM app_cate_off WHERE (level = 1 AND cate_id = ?) OR (level = 2 AND cate_id = ?)", [c1, c2])).toBeUndefined();
    } finally {
      await exec("DELETE FROM app_card_off WHERE card_id = ?", [card]);
      await exec("DELETE FROM app_cate_off WHERE (level = 1 AND cate_id = ?) OR (level = 2 AND cate_id = ?)", [c1, c2]);
      await exec("DELETE FROM fone_card WHERE num = ?", [card]);
      await exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_num = ?", [c1]);
      await exec("DELETE FROM REPORT_CATEGORY2 WHERE NUM = ?", [c2]);
    }
  });
  it("사용 중지와 삭제는 같은 카드 행을 잠가 차례로 돈다", async (ctx) => {
    if (!up) return ctx.skip();
    const card = (await exec("INSERT INTO fone_card (card_name, card_num) VALUES (?, '0001-zq')", [NAME])).insertId;
    try {
      let off: Promise<boolean> | undefined, ended = false;
      await tx(async (c) => {
        await one("SELECT num FROM fone_card WHERE num = ? FOR UPDATE", [card], c);
        off = setCardOff(card, true, "zq").finally(() => (ended = true));
        await new Promise((go) => setTimeout(go, 200));
        expect(ended).toBe(false);
        await exec("DELETE FROM fone_card WHERE num = ?", [card], c);
      });
      expect(await off).toBe(false);
      expect(await one("SELECT 1 x FROM app_card_off WHERE card_id = ?", [card])).toBeUndefined();
    } finally {
      await exec("DELETE FROM fone_card WHERE num = ?", [card]);
      await exec("DELETE FROM app_card_off WHERE card_id = ?", [card]);
    }
  });
  it("페이먼트: 화면을 연 뒤 지급예정일을 적거나 바꾸면 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, pay_wirteid) VALUES (?, '', ?, '1000', 'zq')", [pro, NAME])).insertId;
    try {
      const ver = async () => verOf(await getPayment(pay), PAYMENT_DELETE_VER);
      const del = (sent: string) => deletePayment(pay, boss, (now) => checkDelete(sent, now, PAYMENT_DELETE_VER));
      for (const day of ["2026-12-30", "2026-12-31"]) {
        const old = await ver();
        await exec("REPLACE INTO app_payment_due (pay_num, due_date, updated_at) VALUES (?, ?, NOW())", [pay, day]);
        await expect(del(old)).rejects.toThrow(STALE_DELETE);
        expect(await getPayment(pay)).toBeTruthy();
      }
      expect(await del(await ver())).toBeTruthy();
      expect(await one("SELECT 1 x FROM app_payment_due WHERE pay_num = ?", [pay])).toBeUndefined();
    } finally {
      await exec("DELETE FROM app_payment_due WHERE pay_num = ?", [pay]);
      await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [pay]);
    }
  });
});
