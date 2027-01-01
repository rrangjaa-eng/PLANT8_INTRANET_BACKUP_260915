/** 전환하면 지워질 입력 받기(lib/wipeExport). DB 시험은 로컬 DB 에 닿지 않으면 건너뛴다 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/afterCutover", async (real) => ({ ...(await real<object>()), liveDb: async () => "__t_wx" }));

import { markDump } from "@/lib/afterCutover";
import * as auditLib from "@/lib/audit";
import { CUTOVER_WIPE } from "@/lib/cutover";
import { exec, pool, rows, snapshot } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { exportBlock, NOT_EXPORTED, wipeExportReply, wipeGroups } from "@/lib/wipeExport";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";

const me = { neo_no: 0, neo_id: "wx_admin", neo_name: "시험관리" } as Member;
const PAY = 992, BASE = "__t_wx_aws", CO = "시험 받기 업체";
const ask = (q = "") => wipeExportReply(new Request(`http://x/${q}`), me);
const CLEAR = [
  ["app_leave_member", "neo_id = 'wx_user'"], ["app_calendar_member", "neo_id = 'wx_user'"], ["app_calendar", "by_id = 'wx_admin'"],
  ["app_reserve_use", "by_id = 'wx_admin'"], ["app_reserve", "by_id = 'wx_admin'"], ["app_reserve_bill", "by_id = 'wx_admin'"],
  ["app_ledger", "pro_num IN (SELECT pro_num FROM fone_project WHERE writeid = 'wx_user')"], ["app_payment_due", `pay_num = ${PAY}`], ["QUOTATION_PAYMENT", `num = ${PAY}`], ["fone_project", "writeid = 'wx_user'"],
  ["fone_member", "neo_id = 'wx_user'"], ["fone_partners", `company LIKE '${likeStart(CO)}'`], ["app_audit_log", "actor_id = 'wx_admin'"],
] as const;
const clear = async () => {
  for (const [t, w] of CLEAR) await exec(`DELETE FROM ${t} WHERE ${w}`);
  await pool().query(`DROP DATABASE IF EXISTS \`${BASE}\``);
};
let up = false;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await clear();
});
afterAll(async () => { if (up) await clear(); });

describe("받을 수 있는 때", () => {
  it("자료를 바꾸기 전(예약·취소·실패 포함)에만 받는다", () => {
    for (const s of [undefined, "requested", "canceled", "failed"] as const) expect(exportBlock(s), String(s)).toBe("");
    for (const s of ["running", "broken", "done"] as const) expect(exportBlock(s), s).not.toBe("");
  });
});

describe("전환하면 지워질 입력 받기", () => {
  it("지우는 표는 모두 담거나, 담지 않는 까닭이 적혀 있다(둘 다는 안 된다)", async (t) => {
    if (!up) return t.skip();
    const held = (await snapshot(wipeGroups)).flatMap((g) => g.tables), wiped = CUTOVER_WIPE.map((w) => w.table);
    expect([...held, ...Object.keys(NOT_EXPORTED)].sort()).toEqual([...new Set(wiped)].sort());
  });

  it("묶음마다 사람이 읽을 이름으로 담고, 받을 때마다 기록한다", async (t) => {
    if (!up) return t.skip();
    await exec("INSERT INTO fone_member (neo_id, neo_name, neo_pass, neo_auth, neo_subteam) VALUES ('wx_user', '이예시', '', 1, '기획1팀')");
    const PRO = (await exec("INSERT INTO fone_project (writeid, project_name, invoice_money, invoice_date, invoice_price) VALUES ('wx_user', '[26991] 시험 받기 행사', '1,000,000', '2026-12-01', 1000000)")).insertId;
    await exec("INSERT INTO app_ledger (pro_num, year, sales, cost, memo, updated_at) VALUES (?, 2026, 1234567, 0, '=확인, 필요', NOW())", [PRO]);
    await exec("INSERT INTO QUOTATION_PAYMENT (num, pro_num, com_name, pay_money) VALUES (?, ?, ?, '330000')", [PAY, PRO, CO]);
    await exec("INSERT INTO app_payment_due (pay_num, due_date, updated_at) VALUES (?, '2027-02-26', NOW())", [PAY]);
    await exec("INSERT INTO app_leave_member (neo_id, hire_date, by_id, by_name, updated_at) VALUES ('wx_user', '2024-03-04', '', '', NOW())");
    const cal = await exec("INSERT INTO app_calendar (kind, title, start_date, end_date, by_id, created_at, updated_at) VALUES ('휴일', '시험 회사 휴일', '2027-05-03', '2027-05-03', 'wx_admin', NOW(), NOW())");
    await exec("INSERT INTO app_calendar_member (cal_id, neo_id) VALUES (?, 'wx_user')", [cal.insertId]);
    const bill = await exec("INSERT INTO app_reserve_bill (client_num, issue_date, total, memo, by_id, created_at, updated_at) VALUES (0, '2026-11-02', 5000000, '', 'wx_admin', NOW(), NOW())");
    const po = await exec("INSERT INTO app_reserve (bill_id, po_no, amount, memo, by_id, created_at, updated_at) VALUES (?, 'WX-PO', 5000000, '', 'wx_admin', NOW(), NOW())", [bill.insertId]);
    await exec("INSERT INTO app_reserve_use (reserve_id, kind, pro_num, amount, state, basis, by_id, created_at, updated_at) VALUES (?, '사용', ?, 700000, '확정', '', 'wx_admin', NOW(), NOW())", [po.insertId, PRO]);

    expect(await (await ask("?check=1")).json()).toMatchObject({ ok: true });
    const logs = () => rows<{ detail: string }>("SELECT detail FROM app_audit_log WHERE actor_id = 'wx_admin' AND action = '열람'");
    expect(await logs()).toHaveLength(0); // 받을 수 있는지만 물은 것은 적지 않는다
    const res = await ask();
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const raw = Buffer.from(await res.arrayBuffer());
    expect([...raw.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // 엑셀이 한글을 바로 읽는다
    const line = (s: string) => raw.toString("utf8").split("\r\n").find((l) => l.includes(s)) ?? "";
    expect(raw.toString("utf8")).toContain(`26991,시험 받기 행사,2026,"1,234,567",0,"'=확인, 필요"`);
    expect(line(CO)).toBe(`${PAY},${CO},"330,000",26991,시험 받기 행사,2027.02.26`);
    expect(line("시험 회사 휴일")).toMatch(/^휴일,시험 회사 휴일,2027\.05\.03,2027\.05\.03,.*이예시/);
    expect(line("2024.03.04")).toMatch(/^이예시.*,입력 전$/);
    // 5,000,000 가운데 700,000 사용 → 잔액 4,300,000. 계산서 합계는 전환 전 화면과 같이 계산서만(1,000,000)
    expect(raw.toString("utf8")).toContain('WX-PO,"5,000,000","700,000","4,300,000"');
    expect(raw.toString("utf8")).toContain('WX-PO,사용,"700,000",확정,26991,시험 받기 행사,"1,000,000"');
    await ask();
    expect(await logs()).toHaveLength(2);
  });

  it("업체 계좌는 예전 인트라넷 자료와 다른 것만, 계좌번호는 글자 그대로. 견줄 자료가 없으면 그렇다고 적는다", async (t) => {
    if (!up) return t.skip();
    const g = async () => (await snapshot(wipeGroups)).find((x) => x.tables.includes("app_partner_account"))!;
    expect(await g()).toMatchObject({ lines: [], note: expect.stringContaining("가져온 적이 없어") });
    const add = async (name: string, acc: string) => (await exec("INSERT INTO fone_partners (company, account_number) VALUES (?, ?)", [name, acc])).insertId;
    await add(`${CO} 같음`, "우리은행 1002-000-000001 김예시");
    const b = await add(`${CO} 고침`, "우리은행 1002-000-000002 김예시");
    await pool().query(`CREATE DATABASE \`${BASE}\` DEFAULT CHARACTER SET utf8mb4`);
    await pool().query(`CREATE TABLE \`${BASE}\`.fone_partners AS SELECT num, company, account_number FROM fone_partners`);
    await markDump(BASE, "sync/20270101-0000.fp.txt");
    await pool().query(`UPDATE \`${BASE}\`.fone_partners SET account_number = '우리은행 1002-000-000009 김예시' WHERE num = ${b}`);
    await add(`${CO} 새로`, "국민은행 012345678901 이예시");
    // 한 줄 글자는 예전과 같지만 은행·번호·예금주를 확인해 저장한 업체: 전환하면 확인이 사라진다
    const ok = await add(`${CO} 확인`, "외환은행 620-1111-2222 박예시");
    await pool().query(`INSERT INTO \`${BASE}\`.fone_partners SELECT num, company, account_number FROM fone_partners WHERE num = ${ok}`);
    expect((await g()).lines.filter((l) => l[0] === `${CO} 확인`)).toEqual([]);
    await exec("INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at) VALUES (?, '외환은행', '620-1111-2222', '박예시', '외환은행 620-1111-2222 박예시', 1, '', NOW())", [ok]);
    const r = await g();
    expect(r.note).toBeUndefined();
    expect(r.lines.filter((l) => l[0].startsWith(CO))).toEqual([
      [`${CO} 고침`, "우리은행", '="1002-000-000002"', "김예시"],
      [`${CO} 새로`, "KB국민은행", '="012345678901"', "이예시"],
      [`${CO} 확인`, "외환은행", '="620-1111-2222"', "박예시"],
    ]);
  });

  it("받은 기록을 남기지 못하면 내주지 않는다", async (t) => {
    if (!up) return t.skip();
    const spy = vi.spyOn(auditLib, "auditView").mockResolvedValue(false);
    const res = await ask();
    spy.mockRestore();
    expect(res.status).toBe(503);
    expect(await res.text()).toContain("받은 기록을 남기지 못해");
  });
});
