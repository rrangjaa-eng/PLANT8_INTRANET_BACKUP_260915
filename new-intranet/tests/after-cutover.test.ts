/**
 * 전환 뒤 한 달.
 *   - 예전 서버 멈춤 경고는 평일(한국 날짜 월~금) 시간만 센다.
 *   - 전환 직후 사진·「전환 뒤 바뀐 것」 견주기·엑셀·대조표. 로컬 MySQL에 시험용 DB를 만들어 돌리고 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { pool } from "@/lib/db";
import { createTableSql } from "@/lib/schema";
import { sourceSilent, weekdayHoursBetween } from "@/lib/syncDump";
import { daysSinceCutover } from "@/lib/cutover";
import { csvCell, cutoverReport, diffCsv, diffSummary, diffTables, HIDDEN, snapshotLegacy, syncDbs, watchDiff } from "@/lib/afterCutover";
import { isAppTable, isLegacyTable, legacyColLabel } from "@/lib/legacyTables";

const kst = (s: string) => new Date(`${s}+09:00`);

describe("예전 서버 멈춤 경고: 평일 하루", () => {
  it("월~금 한국 날짜 시간만 센다", () => {
    // 2026-12-18 금 18:00 → 2026-12-21 월 09:00 : 금 6시간 + 월 9시간
    expect(weekdayHoursBetween(kst("2026-12-18T18:00:00"), kst("2026-12-21T09:00:00"))).toBe(15);
    expect(weekdayHoursBetween(kst("2026-12-19T00:00:00"), kst("2026-12-20T23:59:00"))).toBe(0);
  });
  it("금요일 저녁 마지막 자료는 월요일 저녁까지 경고하지 않고, 평일 24시간을 넘으면 경고한다", () => {
    const ref = "sync/20261218T090000Z.fp.txt"; // 한국 12-18(금) 18:00
    expect(sourceSilent(ref, kst("2026-12-21T17:59:00"))).toBeNull();
    expect(sourceSilent(ref, kst("2026-12-21T18:01:00"))).toMatch(/2026\.12\.18 18:00 .*평일 기준 24시간/);
    expect(sourceSilent(null, kst("2026-12-25T00:00:00"))).toBeNull();
  });
});

describe("전환한 지 며칠", () => {
  it("끝난 전환만 센다", () => {
    expect(daysSinceCutover({ status: "done", finished_at: "2026-12-01 10:00:00" }, kst("2026-12-31T10:00:00"))).toBe(30);
    expect(daysSinceCutover({ status: "done", finished_at: "2026-12-01 10:00:00" }, kst("2026-12-31T09:59:00"))).toBe(29);
    expect(daysSinceCutover({ status: "failed", finished_at: "2026-12-01 10:00:00" })).toBeNull();
  });
});

describe("옛 표 규칙 한 곳", () => {
  it("app_ 표와 옛 로그인 세션은 옛 업무 표가 아니다", () => {
    expect([isLegacyTable("fone_project"), isLegacyTable("app_cutover"), isLegacyTable("APP_x"), isLegacyTable("ci_sessions")]).toEqual([true, false, false, false]);
    expect(isAppTable("App_member_auth")).toBe(true);
  });
});

describe("「전환 뒤 바뀐 것」 엑셀 칸 표기", () => {
  it("음수 금액은 숫자 그대로(작은따옴표 없이), 금액 칸은 쉼표, 날짜는 화면 표기", () => {
    expect(csvCell("QUOTATION_PAYMENT", "pay_money", "-281680")).toBe('"-281,680"');
    expect(csvCell("QUOTATION_LINE", "quo_execute", "-43120")).toBe('"-43,120"');
    expect(csvCell("x", "c", "-5")).toBe("-5");
    expect(csvCell("fone_project", "project_appdate", "2026-07-09 13:05:00")).toBe("2026.07.09 13:05");
  });
  it("앞 0이 있거나 긴 숫자 글자(계좌·전화)는 글자로 남는다", () => {
    expect(csvCell("fone_partners", "account_number", "01012345678")).toBe('="01012345678"');
    expect(csvCell("fone_partners", "account_number", "123456789012")).toBe('="123456789012"');
    expect(csvCell("fone_partners", "account_number", "110-123-456789")).toBe("110-123-456789");
  });
  it("수식처럼 보이는 글자는 여전히 막는다", () => {
    expect(csvCell("x", "c", "=1+1")).toBe("'=1+1");
    expect(csvCell("x", "c", "-a")).toBe("'-a");
    expect(csvCell("x", "c", "@x")).toBe("'@x");
  });
  it("칸 이름은 변경 기록과 같은 한글 이름(없는 칸은 DB 이름)", () => {
    expect([legacyColLabel("QUOTATION_PAYMENT", "pay_money"), legacyColLabel("fone_project", "project_name"), legacyColLabel("zz", "c")]).toEqual(["지급 금액", "행사명", "c"]);
  });
});

const live = "__t_ac_live";
const dbs = syncDbs(live);
let up = false;
const run = (sql: string) => pool().query(sql);
beforeAll(async () => {
  up = await dbUp();
});
afterAll(async () => {
  if (up) for (const d of Object.values(dbs)) await run(`DROP DATABASE IF EXISTS \`${d}\``);
});

async function fresh() {
  for (const d of [live, dbs.stage]) {
    await run(`DROP DATABASE IF EXISTS \`${d}\``);
    await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
    await run(`CREATE TABLE \`${d}\`.fone_project (pro_num INT PRIMARY KEY, project_name VARCHAR(100), project_quotation DECIMAL(10,0), invoice_price INT)`);
    await run(`CREATE TABLE \`${d}\`.QUOTATION_PAYMENT (num INT PRIMARY KEY, pro_num INT, pay_money VARCHAR(45))`);
    await run(`CREATE TABLE \`${d}\`.fone_member (neo_no INT PRIMARY KEY, neo_id VARCHAR(45), neo_pass VARCHAR(45), enter_date DATETIME NULL)`);
    await run(`CREATE TABLE \`${d}\`.ci_sessions (id VARCHAR(40) PRIMARY KEY, data TEXT)`);
    await run(`INSERT INTO \`${d}\`.fone_project VALUES (1,'가 행사',1000,500),(2,'나 행사',2000,0)`);
    await run(`INSERT INTO \`${d}\`.QUOTATION_PAYMENT VALUES (10,1,'1,650,000'),(11,2,'미정')`);
    await run(`INSERT INTO \`${d}\`.fone_member VALUES (1,'kim','oldpass',NULL),(3,'lee','',NULL)`);
  }
  await run(createTableSql("app_cafe24_row", live));
}

describe("전환 직후 사진과 「전환 뒤 바뀐 것」", () => {
  it("사진 뒤 추가·수정·삭제를 기본 키로 찾고, 비밀번호 값은 가리며, 로그인 세션과 새 표는 보지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await fresh();
    expect(await snapshotLegacy(live, dbs.snapshot)).toBe(3);
    await run(`INSERT INTO \`${live}\`.fone_project VALUES (3,'다 행사',3000,0)`);
    await run(`UPDATE \`${live}\`.fone_project SET project_name='가 행사(수정)' WHERE pro_num=1`);
    await run(`UPDATE \`${live}\`.fone_project SET project_name='나 행사' WHERE pro_num=2`); // 같은 값: 바뀐 것 아님
    await run(`DELETE FROM \`${live}\`.QUOTATION_PAYMENT WHERE num=10`);
    await run(`UPDATE \`${live}\`.fone_member SET neo_pass='newpass' WHERE neo_no=1`);
    await run(`INSERT INTO \`${live}\`.ci_sessions VALUES ('s1','x')`);
    // 로그인만 한 직원(마지막 로그인 시각만 바뀜)은 바뀐 것으로 세지 않는다(legacyTables.LOCAL_ONLY_COLS)
    await run(`UPDATE \`${live}\`.fone_member SET enter_date='2026-12-20 09:00:00' WHERE neo_no IN (1,3)`);
    const d = await diffTables(dbs.snapshot, live, null);
    expect(d.map((x) => [x.table, x.added, x.changed, x.deleted])).toEqual([
      ["QUOTATION_PAYMENT", 0, 0, 1],
      ["fone_member", 0, 1, 0],
      ["fone_project", 1, 1, 0],
    ]);
    const p = d.find((x) => x.table === "fone_project")!;
    expect(p.rows.find((r) => r.kind === "수정")).toMatchObject({ key: "1", cols: ["project_name"], before: { project_name: "가 행사" }, after: { project_name: "가 행사(수정)" } });
    const m = d.find((x) => x.table === "fone_member")!.rows[0];
    expect([m.cols, m.before?.neo_pass, m.after?.neo_pass]).toEqual([["neo_pass"], HIDDEN, HIDDEN]);
    expect(diffSummary(d)).toBe("페이먼트 삭제 1, 직원 수정 1, 프로젝트 추가 1·수정 1");
    // 내용 지문: 같은 건을 다른 값으로 또 고치면 건수는 같아도 달라지고, 로그인만 한 것은 달라지지 않는다
    const look = () => watchDiff(dbs.snapshot, live);
    expect(await watchDiff(live, live)).toBeNull();
    const first = (await look())!;
    await run(`UPDATE \`${live}\`.fone_member SET enter_date='2026-12-21 09:00:00' WHERE neo_no IN (1,3)`);
    expect(await look()).toEqual(first);
    await run(`UPDATE \`${live}\`.fone_project SET project_name='가 행사(또 수정)' WHERE pro_num=1`);
    const again = (await look())!;
    expect([again.note === first.note, again.sig === first.sig]).toEqual([true, false]);
    // 가리는 칸(비밀번호)을 또 바꿔도 지문이 달라진다
    await run(`UPDATE \`${live}\`.fone_member SET neo_pass='newpass2' WHERE neo_no=1`);
    expect((await look())!.sig).not.toBe(again.sig);
    await run(`UPDATE \`${live}\`.fone_member SET neo_pass='newpass' WHERE neo_no=1`);
    expect(await look()).toEqual(again);
    await run(`UPDATE \`${live}\`.fone_project SET project_name='가 행사(수정)' WHERE pro_num=1`);
    // 줄 수 0 이면 건수만
    expect((await diffTables(dbs.snapshot, live, 0)).every((x) => x.rows.length === 0)).toBe(true);
    // 엑셀: BOM, 수식처럼 보이는 값 막기, 비밀번호 가림
    const csv = diffCsv(d);
    // 자료마다 한 덩어리, 칸 이름은 한글, 한 건이 한 줄(수정은 전환 직후·지금 두 줄)
    expect(csv.startsWith("\uFEFF페이먼트,삭제 1,\r\n구분,번호,바뀐 칸,번호,프로젝트 번호,지급 금액\r\n삭제,10,,10,1,\"1,650,000\"\r\n")).toBe(true);
    expect(csv).toContain("\r\n수정 (전환 직후),1,행사명,1,가 행사,1,000,500\r\n".replace("1,000", "\"1,000\""));
    expect(csv).toContain("\r\n수정 (지금),1,행사명,1,가 행사(수정),");
    expect(csv).not.toContain("pay_money");
    expect(csv).not.toContain("oldpass");
    expect(csv).not.toContain("newpass");
    const f = diffCsv([{ table: "x", label: "x", added: 1, changed: 0, deleted: 0, note: null, columns: ["c"], rows: [{ kind: "추가", key: "1", cols: [], before: null, after: { c: "=HYPERLINK(1)" } }] }]);
    expect(f).toContain(",'=HYPERLINK(1)\r\n");
  });

});

describe("전환 대조표", () => {
  it("예전 인트라넷 자료와 전환 뒤를 표별 건수·금액(글자 금액 포함)으로, 구버전 자료는 따로 센다", async (ctx) => {
    if (!up) return ctx.skip();
    await fresh();
    await run(`INSERT INTO \`${live}\`.QUOTATION_PAYMENT VALUES (1000001,1,'200,000')`);
    await run(`INSERT INTO \`${live}\`.app_cafe24_row (tbl, k, num) VALUES ('QUOTATION_PAYMENT', 1, 1000001)`);
    const r = await cutoverReport(dbs.stage, live, "sync/20261220T050000Z.fp.txt", "2026-12-20 14:30:00", ["설명"]);
    const pay = r.rows.find((x) => x.table === "QUOTATION_PAYMENT")!;
    expect(pay.before).toEqual({ n: 2, sums: [{ label: "지급 금액", v: 1650000 }] });
    expect(pay.after.n).toBe(3);
    expect(pay.afterOld).toEqual({ n: 2, sums: [{ label: "지급 금액", v: 1650000 }] });
    expect(pay.cafe24).toEqual({ n: 1, sums: [{ label: "지급 금액", v: 200000 }] });
    // 번호 기록이 없는 표(구버전 자료가 없는 것만 추가한 직원 등)는 예전 자료에 같은 기본 키가 있는지로 가른다
    await run(`INSERT INTO \`${live}\`.fone_member VALUES (2,'cafe24','',NULL)`);
    const r2 = await cutoverReport(dbs.stage, live, "sync/20261220T050000Z.fp.txt", "2026-12-20 14:30:00", []);
    expect(r2.rows.find((x) => x.table === "fone_member")).toMatchObject({ label: "직원", before: { n: 2 }, after: { n: 3 }, afterOld: { n: 2 }, cafe24: { n: 1 } });
    // 기본 키가 다르면 가르지 않는다
    await run(`ALTER TABLE \`${live}\`.fone_member DROP PRIMARY KEY, ADD PRIMARY KEY (neo_no, neo_id)`);
    const r3 = await cutoverReport(dbs.stage, live, "sync/20261220T050000Z.fp.txt", "2026-12-20 14:30:00", []);
    expect(r3.rows.find((x) => x.table === "fone_member")).toMatchObject({ afterOld: null, cafe24: null });
    expect(r.rows.some((x) => x.table === "ci_sessions")).toBe(false);
  });
});
