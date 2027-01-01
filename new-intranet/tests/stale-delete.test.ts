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
import { checkSeen } from "@/lib/fresh";
import { PAYMENT_TABLES } from "@/lib/paymentTables";
import { STALE_DELETE, verOf } from "@/lib/ver";
import { MEMBER_VER } from "@/lib/repo/members";
import { BILL_VER, RESERVE_VER, USE_VER } from "@/lib/repo/reserve";
import { CAL_VER } from "@/lib/repo/calendar";
import { setCarry, setKept } from "@/lib/repo/carry";
import { CARD_VER, cardDeleteSeen, deleteCardUse, getCardUse } from "@/lib/repo/cards";
import { LINE_DELETE_VER } from "@/lib/repo/lines";
import { CARD_MASTER_VER, CATE1_VER, CATE2_VER, CLIENT_VER, deleteCard, deleteCate1, deleteCate2, getCard, getCate1, getCate2, PARTNER_VER, setCardOff, setCateOff } from "@/lib/repo/masters";
import { deletePayment, getPayment, PAYMENT_DELETE_VER } from "@/lib/repo/payments";
import { CARRY_DELETE_VER, deleteProject, EVENT_DELETE_VER, EXTRA_DELETE_VER, getProject, LEDGER_DELETE_VER, listProjects, PROJECT_DELETE_VER, projectDeleteSeen } from "@/lib/repo/projects";
import type { Member } from "@/lib/roles";

const SRC = path.resolve(__dirname, "../src");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const files = walk(SRC).map((f) => ({ f: path.relative(SRC, f), s: fs.readFileSync(f, "utf8") }));

describe("삭제 단추와 삭제 동작", () => {
  it("삭제 폼은 모두 지문을 보낸다", () => {
    const forms = files.filter((x) => x.f.endsWith(".tsx")).flatMap(({ f, s }) =>
      [...s.matchAll(/<ActionForm\b[^>]*action=\{[^}]*\bremove[A-Z]\w*[^}]*\}[\s\S]*?<\/ActionForm>/g)].map((m) => ({ f, form: m[0] })));
    expect(forms.length).toBeGreaterThanOrEqual(14);
    expect(forms.filter((x) => !/name="was"|\bver=\{/.test(x.form)).map((x) => x.f)).toEqual([]);
  });
  it("삭제 동작은 모두 지문을 견준다", () => {
    const acts = files.filter((x) => /ctions\.ts$/.test(x.f)).flatMap(({ f, s }) =>
      [...s.matchAll(/export async function (remove\w+)[\s\S]*?\n\}\n/g)].map((m) => ({ name: `${f} ${m[1]}`, code: m[0] })));
    expect(acts.length).toBeGreaterThanOrEqual(14);
    expect(acts.filter((x) => !/lockLedger\(|"_ver"/.test(x.code)).map((x) => x.name)).toEqual([]);
  });
  it("지문이 비었거나 다르면 막고, 같으면 지나간다", () => {
    const row = { a: 1 };
    expect(() => checkSeen(verOf(row, ["a"]), row, ["a"], STALE_DELETE)).not.toThrow();
    expect(() => checkSeen(verOf({ a: 2 }, ["a"]), row, ["a"], STALE_DELETE)).toThrow(STALE_DELETE);
    expect(() => checkSeen("", row, ["a"], STALE_DELETE)).toThrow(STALE_DELETE);
  });
});

/**
 * 삭제가 실제로 지우는 표 전부와, 그 내용을 삭제 지문의 어느 칸이 지키나. 글(string)이면 지문에 넣지 않는 까닭이다.
 * 삭제 함수에 DELETE 를 더하면 여기서 걸린다: 지문 칸을 더하거나 까닭을 적는다.
 */
type Kept = { ver: readonly string[]; cols: string[] };
const kept = (ver: readonly string[], ...cols: string[]): Kept => ({ ver, cols });
const fn = (name: string) => new RegExp(`export async function ${name}\\b[\\s\\S]*?\\n\\}\\n`);
const arrow = (name: string) => new RegExp(`export const ${name} = [\\s\\S]*?;\\n(?=\\n|\\/\\*\\*|export )`);
const GUARDED: { file: string; at: RegExp; tables: Record<string, Kept | string>; /** 지문을 견주는 곳이 삭제 함수 밖이면 그 까닭 */ outside?: string }[] = [
  { file: "projects", at: /export const deleteProject = [\s\S]*?\n\};\n/, tables: {
    fone_project: kept(PROJECT_DELETE_VER, "project_name", "confirm_manager"), QUOTATION_LINE: kept(LINE_DELETE_VER, "quo_execute", "quo_expect", "card_num"),
    app_line_order: "지문이 항목을 보이던 차례대로 담는다(projectDeleteSeen)", app_line_auto: "항목에 붙은 표시라 항목의 지문이 지킨다", app_project_carry: kept(CARRY_DELETE_VER, "to_year", "kept_year"), app_ledger: kept(LEDGER_DELETE_VER, "sales", "cost", "memo"), app_invoice_extra: kept(EXTRA_DELETE_VER, "items"),
    app_project_time: kept(EVENT_DELETE_VER, "start_time", "end_time"), app_project_member: kept(EVENT_DELETE_VER, "members") } },
  { file: "cards", at: fn("deleteCardUse"), tables: { CARD_USED: kept(CARD_VER, "used_money", "event_num"), app_card_return: "돌려보내면 내역의 프로젝트(event_num)가 바뀌어 사용 내역의 지문이 지킨다" } },
  { file: "cards", at: /async function dropLines[\s\S]*?\n\}\n/, outside: "deleteCardUse 가 부르기 전에 딸린 항목까지 견준다(cardDeleteSeen)", tables: { QUOTATION_LINE: kept(LINE_DELETE_VER, "quo_execute", "card_num") } },
  { file: "masters", at: arrow("deleteCard"), tables: { fone_card: kept(CARD_MASTER_VER, "card_name", "card_num"), app_card_off: kept(CARD_MASTER_VER, "stopped") } },
  { file: "masters", at: arrow("deleteCate1"), tables: { REPORT_CATEGORY1: kept(CATE1_VER, "cate_title"), app_cate_off: kept(CATE1_VER, "stopped") } },
  { file: "masters", at: arrow("deleteCate2"), tables: { REPORT_CATEGORY2: kept(CATE2_VER, "SUBCATE_TIT", "SUBCATE_ALIGN"), app_cate_off: kept(CATE2_VER, "stopped") } },
  { file: "masters", at: arrow("deleteClient"), tables: { fone_client: kept(CLIENT_VER, "partner_id", "partner_name") } },
  { file: "masters", at: fn("deletePartner"), tables: { fone_partners: kept(PARTNER_VER, "company", "account_number"), app_partner_account: kept(PARTNER_VER, "bank", "account_no", "holder"), app_partner_info: kept(PARTNER_VER, "biz_no", "no_biz", "stopped") } },
  { file: "lines", at: fn("deleteLine"), outside: "부르는 removeLine 이 잠근 뒤 견준다", tables: { QUOTATION_LINE: kept(LINE_DELETE_VER, "quo_execute", "quo_expect", "card_num"), app_line_auto: "항목에 붙은 표시라 항목의 지문이 지킨다" } },
  { file: "payments", at: fn("deletePayment"), tables: { QUOTATION_PAYMENT: kept(PAYMENT_DELETE_VER, "pay_money", "PAY_STATUS"), PAYMENT_TABLES: "아래 시험이 표마다 본다" } },
  { file: "members", at: fn("deleteMember"), tables: { fone_member: kept(MEMBER_VER, "neo_name", "neo_subteam", "neo_auth"), app_member_auth: kept(MEMBER_VER, "pass_ver"), app_session_cut: "한 번도 쓰지 않은 아이디의 로그인 끊은 표시: 화면에 적는 값이 아니다" } },
  { file: "ledger", at: fn("deleteLedger"), outside: "부르는 removeLedger 가 lockLedger 로 잠그고 견준다", tables: { app_ledger: "적은 값 전부를 ledgerSig 로 견준다" } },
  { file: "paymentNotes", at: /export (?:async function|const) deleteDateReason[\s\S]*?\n(?:\}\n|\n)/, outside: "삭제 단추가 아니라 페이먼트 저장(savePayment)의 한 부분이라 그 지문이 지킨다", tables: { app_payment_note: kept(PAYMENT_DELETE_VER, "body_reason") } },
  { file: "calendar", at: fn("deleteEvent"), tables: { app_calendar: kept(CAL_VER, "kind", "title", "start_date", "end_date", "start_time", "end_time", "pro_num", "memo"), app_calendar_member: kept(CAL_VER, "members") } },
  { file: "reserve", at: fn("deleteBill"), tables: { app_reserve_bill: kept(BILL_VER, "client_num", "issue_date", "total", "memo", "moved_from"), app_reserve: kept(RESERVE_VER, "po_no", "amount") } },
  { file: "reserve", at: fn("deleteReserve"), tables: { app_reserve: kept(RESERVE_VER, "po_no", "amount", "from_pro_num", "memo") } },
  { file: "reserve", at: fn("deleteUse"), tables: { app_reserve_use: kept(USE_VER, "kind", "amount", "pro_num", "state", "basis") } },
];
/** 페이먼트에 붙는 표 가운데 결재 내용(body)이 아닌 것 */
const PAY_SIDE: Record<string, string[] | string> = {
  app_payment_due: ["due_seen"],
  app_payment_file: "증빙은 저장 단추와 따로 저장되어 삭제 지문과 따로 견준다(deletePayment 의 files, tests/payment-files.test.ts)",
  app_payment_line: ["line_nums", "body_lines"],
  app_payment_calc: "세금 식을 바꾸기 전 금액: 계산에만 쓰고 화면에서 고치지 않는다",
  app_payment_team: "팀장 결재를 한 팀: 결재할 때만 적히고 그때 결재 상태(REQ_MANAGER)가 함께 바뀌어 지문이 달라진다",
  app_payment_partner: "업체 번호: 적힌 업체명을 어느 등록으로 읽을지만 정한다. 업체명·입금 계좌는 따로 지문에 있다",
  app_payment_reject: "반려할 때 내용의 사본: 반려할 때만 적히고 그때 결재 상태가 함께 바뀌어 지문이 달라진다",
};
const repo = (f: string) => files.find((x) => x.f === path.join("lib", "repo", `${f}.ts`))!.s;

describe("삭제 지문에는 함께 사라지는 것이 모두 든다", () => {
  it("삭제 함수가 지우는 표마다 지문 칸이나 까닭이 있다", () => {
    for (const g of GUARDED) {
      const code = g.at.exec(repo(g.file))?.[0] ?? "";
      const cut = [...code.matchAll(/DELETE FROM (\$\{[\w.]+\}|\w+)/g)].map((m) => (m[1] === "${table}" ? "PAYMENT_TABLES" : m[1]));
      expect([...new Set(cut)].sort(), `${g.file} ${g.at}`).toEqual(Object.keys(g.tables).sort());
      if (!g.outside) expect(code, `${g.file} ${g.at}`).toMatch(/checkSeen\(|sameVer\(|seen !== \w+DeleteVer\(|deleteUnused</);
      for (const [t, k] of Object.entries(g.tables)) if (typeof k !== "string") for (const c of k.cols) expect(k.ver, `${g.file} ${t}`).toContain(c);
    }
  });
  it("삭제 함수(delete…)는 빠짐없이 위 표에 있다", () => {
    const names = files.filter((x) => x.f.startsWith(path.join("lib", "repo"))).flatMap(({ f, s }) =>
      [...s.matchAll(/export (?:async function|const) (delete[A-Z]\w*)/g)].map((m) => `${path.basename(f, ".ts")} ${m[1]}`));
    const known = (n: string) => GUARDED.some((g) => g.file === n.split(" ")[0] && new RegExp(`\\b${n.split(" ")[1]}\\b`).test(g.at.exec(repo(g.file))?.[0].split("\n")[0] ?? ""));
    expect(names.length).toBeGreaterThanOrEqual(13);
    expect(names.filter((n) => !known(n))).toEqual([]);
  });
  it("페이먼트에 붙는 표도 모두 그렇다", () => {
    for (const { table, body } of PAYMENT_TABLES) {
      const cols = body && !body.savedApart ? [body.as] : PAY_SIDE[table];
      expect(cols, table).toBeTruthy();
      if (typeof cols !== "string") for (const c of cols) expect(PAYMENT_DELETE_VER, table).toContain(c);
    }
  });
  it("프로젝트와 함께 지워지는 이월·원장은 적은 값의 칸이 모두 든다", () => {
    const sql = fs.readdirSync(path.resolve(__dirname, "../sql")).map((f) => fs.readFileSync(path.resolve(__dirname, "../sql", f), "utf8")).join("\n");
    for (const [table, sig] of [["app_project_carry", CARRY_DELETE_VER], ["app_ledger", LEDGER_DELETE_VER]] as const) {
      const made = new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)\\n\\)`).exec(sql)![1];
      const cols = [...made.matchAll(/^ {2}([a-z_]+)\s/gm), ...sql.matchAll(new RegExp(`ALTER TABLE ${table}\\s+ADD COLUMN (\\w+)`, "g"))].map((m) => m[1]).filter((c) => !["pro_num", "by_id", "by_name", "updated_at"].includes(c));
      expect(cols.length, table).toBeGreaterThanOrEqual(2);
      for (const c of cols) expect(sig, table).toContain(c);
    }
  });
  it("견적 표의 법인카드 삭제 지문은 표에 보인 항목과 견준 것이다(그사이 바뀐 항목이면 빈 지문)", () => {
    const s = files.find((x) => x.f.endsWith(path.join("[id]", "lines", "page.tsx")))!.s;
    expect(s).toMatch(/cardDeleteSeen\(\[\.\.\.cardUses\.values\(\)\], undefined, all\.filter\(/);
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
    for (const t of ["QUOTATION_LINE", "app_ledger", "app_project_carry", "app_invoice_extra", "app_project_time", "app_project_member"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [pro]);
    await exec("DELETE FROM app_project_gone WHERE pro_num = ?", [pro]);
    await exec("DELETE FROM fone_project WHERE project_name = ?", [NAME]);
  });
  it("법인카드 사용: 화면을 연 뒤 금액이 바뀌면 남고, 다시 연 화면에서는 지워진다", async (ctx) => {
    if (!up) return ctx.skip();
    const ver = async () => (await cardDeleteSeen([(await getCardUse(use))!])).get(use)!;
    const old = await ver();
    expect(old).not.toBe("");
    await exec("UPDATE CARD_USED SET used_money = 2000 WHERE num = ?", [use]);
    await expect(deleteCardUse(use, old)).rejects.toThrow(STALE_DELETE);
    expect(await getCardUse(use)).toBeTruthy();
    expect(await deleteCardUse(use, await ver())).toBe(true);
  });
  const boss = { neo_id: "zq", neo_name: "시험", neo_auth: 1, neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_no: 0, neo_mail: null } as Member;
  const seen = async () => {
    const r = (await listProjects({ search: NAME } as never, boss, 0, 50) as unknown as { list: Parameters<typeof projectDeleteSeen>[0] }).list.find((x) => x.pro_num === pro)!;
    return (await projectDeleteSeen([r])).get(pro)!.ver;
  };
  const guard = (seen: string) => ({ guard: () => null, seen });
  it("프로젝트: 화면을 연 뒤 함께 지워질 것(항목 추가·금액, 이월, 원장 추가·금액)이 바뀔 때마다 지우지 않고, 다시 연 화면에서는 지워진다", async (ctx) => {
    if (!up) return ctx.skip();
    const steps: Record<string, () => Promise<unknown>> = {
      "항목 추가": () => exec("INSERT INTO QUOTATION_LINE (pro_num, quo_company, quo_execute) VALUES (?, '시험', '1000')", [pro]),
      "항목 금액": () => exec("UPDATE QUOTATION_LINE SET quo_execute = '2000' WHERE pro_num = ?", [pro]),
      "이월 확정": () => setCarry(pro, 2027, boss),
      "올해에 둠": () => setKept(pro, 2026, boss),
      "원장 추가": () => exec("INSERT INTO app_ledger (pro_num, year, sales, cost, memo, updated_at) VALUES (?, 2026, 100, 50, '', NOW())", [pro]),
      "원장 금액": () => exec("UPDATE app_ledger SET sales = 200 WHERE pro_num = ?", [pro]),
      "계산서 메모 추가": () => exec("INSERT INTO app_invoice_extra (pro_num, items, updated_at) VALUES (?, '[]', NOW())", [pro]),
      "계산서 메모 변경": () => exec(`UPDATE app_invoice_extra SET items = '[{"money":"1","memo":"가"}]' WHERE pro_num = ?`, [pro]),
      "행사 시간": () => exec("INSERT INTO app_project_time (pro_num, start_time, updated_at) VALUES (?, '09:00', NOW())", [pro]),
      "참여 직원": () => exec("INSERT INTO app_project_member (pro_num, neo_id) VALUES (?, 'zq')", [pro]),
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
    expect(await one("SELECT 1 x FROM app_invoice_extra WHERE pro_num = ?", [pro])).toBeUndefined();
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
        { get: () => getCard(card), ver: CARD_MASTER_VER, off: (on: boolean) => setCardOff(card, on, "zq"), del: (seen: string) => deleteCard(card, seen, async () => "") },
        { get: () => getCate1(c1), ver: CATE1_VER, off: (on: boolean) => setCateOff(1, c1, on, "zq"), del: (seen: string) => deleteCate1(c1, seen, async () => "") },
        { get: () => getCate2(c2), ver: CATE2_VER, off: (on: boolean) => setCateOff(2, c2, on, "zq"), del: (seen: string) => deleteCate2(c2, seen, async () => "") },
      ];
      for (const x of all) {
        for (const on of [true, false]) {
          const old = verOf(await x.get(), x.ver);
          expect(await x.off(on)).toBe(true);
          await expect(x.del(old)).rejects.toThrow(STALE_DELETE);
          expect(await x.get()).toBeTruthy();
        }
        await x.off(true);
        await x.del(verOf(await x.get(), x.ver));
        expect(await x.get()).toBeUndefined();
        await expect(x.off(true)).rejects.toThrow("그사이 삭제된");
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
      let off: Promise<string> | undefined, ended = false;
      await tx(async (c) => {
        await one("SELECT num FROM fone_card WHERE num = ? FOR UPDATE", [card], c);
        off = setCardOff(card, true, "zq").then(String, (e: Error) => e.message).finally(() => (ended = true));
        await new Promise((go) => setTimeout(go, 200));
        expect(ended).toBe(false);
        await exec("DELETE FROM fone_card WHERE num = ?", [card], c);
      });
      expect(await off).toMatch(/그사이 삭제된 카드/);
      expect(await one("SELECT 1 x FROM app_card_off WHERE card_id = ?", [card])).toBeUndefined();
    } finally {
      await exec("DELETE FROM fone_card WHERE num = ?", [card]);
      await exec("DELETE FROM app_card_off WHERE card_id = ?", [card]);
    }
  });
  it("페이먼트: 화면을 연 뒤 지급예정일을 적거나 바꾸면 지우지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    // 앞 시험이 프로젝트를 지웠고, 지우는 사람은 직원 표의 지금 역할로 다시 본다(audit.holdActor)
    const pro = (await exec("INSERT INTO fone_project (project_name, writeid, project_edate) VALUES (?, 'zq', '2026-12-28')", [NAME])).insertId;
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, ?, ?, ?, ?)", [boss.neo_id, boss.neo_name, boss.neo_team, boss.neo_subteam, boss.neo_manager, boss.neo_auth]);
    const pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, com_name, pay_money, pay_wirteid) VALUES (?, '', ?, '1000', 'zq')", [pro, NAME])).insertId;
    try {
      const ver = async () => verOf(await getPayment(pay), PAYMENT_DELETE_VER);
      const del = (sent: string) => deletePayment(pay, boss, sent, "0:0");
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
      await exec("DELETE FROM app_audit_log WHERE kind = 'payment' AND target_num = ?", [pay]);
      await exec("DELETE FROM app_approval_log WHERE pro_num = ?", [pro]);
      await exec("DELETE FROM fone_member WHERE neo_id = ?", [boss.neo_id]);
      await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [pay]);
    }
  });
});
