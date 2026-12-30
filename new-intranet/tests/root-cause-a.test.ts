/**
 * 12-17 증상만 덮은 코드 전수조사 A 갈래(가져오기·전환·배포) 근원 수정 시험 (로컬 DB). 만든 자료는 끝에 지운다. DB에 닿지 않으면 건너뛴다.
 *  - sql 파일은 한 번씩만 실행되고 기록된다
 *  - 전환 「멈춤」은 from_broken 칸으로만 판단한다(메시지 글자와 무관)
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { reqCut } from "./cutover-req";
import fs from "node:fs";

import { connectionOptions, exec, one, pool, rows, STRICT_SQL_MODE } from "@/lib/db";
import { applySchema, BEFORE_FILE, pendingSchema, schemaFiles, WIDENED, widenOldColumns } from "@/lib/schema";

let up = false;
let savedCut: Record<string, unknown> | undefined;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  if (up) savedCut = await one<Record<string, unknown>>("SELECT * FROM app_cutover WHERE id = 1");
});
afterAll(async () => {
  if (!up) return;
  await exec("DELETE FROM app_cutover WHERE id = 1");
  if (savedCut) {
    const keys = Object.keys(savedCut);
    await exec(`INSERT INTO app_cutover (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`, keys.map((k) => savedCut![k] as never));
  }
});

describe("표 만들기(마이그레이션)", () => {
  it("모든 sql 파일이 기록돼 있고, 다시 돌려도 아무 파일도 실행하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await applySchema(pool())).toEqual([]);
    expect(await pendingSchema(pool())).toEqual([]);
    const done = (await rows<{ file: string }>("SELECT file FROM app_migration")).map((r) => r.file);
    for (const f of schemaFiles()) if (f.file !== "000_app_migration.sql") expect(done).toContain(f.file);
  });

  it("옛 표를 다시 들여 넓힌 칸이 원래 폭으로 돌아와도(기록은 남음) 다시 돌리면 넓힌다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const { table, col, len } of WIDENED) {
      const width = async () =>
        Number((await rows<{ n: number }>("SELECT CHARACTER_MAXIMUM_LENGTH n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?", [table, col]))[0]?.n);
      if (!(await width())) return ctx.skip();
      // 빈 날짜가 남은 표도 좁힐 수 있게 이 접속만 검사를 끈다
      const c = await pool().getConnection();
      try {
        await c.query("SET SESSION sql_mode = ''");
        await c.query(`ALTER TABLE ${table} MODIFY ${col} VARCHAR(45) DEFAULT NULL`);
      } finally {
        await c.query("SET SESSION sql_mode = ?", [STRICT_SQL_MODE]);
        c.release();
      }
      expect(await applySchema(pool())).toEqual([]);
      expect(await width()).toBe(len);
    }
  });

  it("빈 날짜(0000-00-00)가 든 옛 표도 넓힌다. 빈 날짜는 그대로 두고 접속의 엄격 검사도 되돌린다", async (ctx) => {
    if (!up) return ctx.skip();
    const c = await pool().getConnection();
    const get = async (sql: string) => ((await c.query(sql)) as unknown as [Record<string, unknown>[]])[0][0];
    // 전환·첫 설치 때처럼 넓히기가 빈 날짜 비우기보다 먼저 돈다. 진짜 표 대신 같은 이름의 임시 DB 에서 본다
    const { db } = (await get("SELECT DATABASE() db")) as { db: string }, { mode } = (await get("SELECT @@SESSION.sql_mode mode")) as { mode: string }, t = `${db}_widen`;
    try {
      await c.query(`DROP DATABASE IF EXISTS \`${t}\``);
      await c.query(`CREATE DATABASE \`${t}\``);
      await c.query(`USE \`${t}\``);
      await c.query("SET SESSION sql_mode = ''");
      for (const { table, col } of WIDENED) {
        await c.query(`CREATE TABLE ${table} (num INT PRIMARY KEY, ${col} VARCHAR(45) DEFAULT NULL, d DATETIME NULL) DEFAULT CHARSET utf8`);
        await c.query(`INSERT INTO ${table} VALUES (1, 'A', '0000-00-00 00:00:00')`);
      }
      await c.query("SET SESSION sql_mode = ?", [STRICT_SQL_MODE]);
      await widenOldColumns(c);
      expect(String((await get("SELECT @@SESSION.sql_mode mode")).mode).split(",").sort()).toEqual(STRICT_SQL_MODE.split(",").sort());
      for (const { table, col, len } of WIDENED) {
        expect(await get(`SELECT CHARACTER_MAXIMUM_LENGTH n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '${table}' AND COLUMN_NAME = '${col}'`)).toEqual({ n: len });
        expect(await get(`SELECT ${col} v, CAST(d AS CHAR) d FROM ${table}`)).toEqual({ v: "A", d: "0000-00-00 00:00:00" });
      }
    } finally {
      await c.query("SET SESSION sql_mode = ?", [mode]);
      await c.query(`DROP DATABASE IF EXISTS \`${t}\``);
      await c.query(`USE \`${db}\``);
      c.release();
    }
  });
  it("칸을 넓히는 sql 파일은 돌기 전에 같은 방법으로 먼저 넓힌다(빈 날짜가 남은 첫 설치)", () => {
    for (const w of WIDENED) expect(Object.keys(BEFORE_FILE)).toContain(w.file);
  });

  it("화면 요청 길(db.ts)에는 표를 만드는 코드가 없다", () => {
    const db = fs.readFileSync("src/lib/db.ts", "utf8");
    expect(db).not.toMatch(/applySchema|CREATE TABLE|ALTER TABLE/);
  });
});

describe("전환 상태", () => {
  const setCut = (status: string, message: string | null, fromBroken = 0) =>
    exec(
      "INSERT INTO app_cutover (id, status, message, from_broken, base_ref) VALUES (1, ?, ?, ?, '') AS n ON DUPLICATE KEY UPDATE base_ref = n.base_ref, status = n.status, message = n.message, from_broken = n.from_broken",
      [status, message, fromBroken],
    );

  it("멈춘 전환을 다시 예약한 뒤 메시지 글자가 바뀌어도 취소하면 멈춤으로 돌아간다", async (ctx) => {
    if (!up) return ctx.skip();
    const { cancelCutover, cutoverSeen, getCutover } = await import("@/lib/cutover");
    await setCut("broken", "시험 멈춤");
    expect(await reqCut({ neo_id: "__t", neo_name: "시험" })).toBeNull();
    const req = await getCutover();
    expect(req?.status).toBe("requested");
    expect(req?.from_broken).toBe(1);
    expect(req?.message).toBe("시험 멈춤"); // 왜 멈췄는지는 그대로 보인다
    await exec("UPDATE app_cutover SET message = '아무 글자' WHERE id = 1");
    expect(await cancelCutover(cutoverSeen(await getCutover()))).toBeNull();
    expect((await getCutover())?.status).toBe("broken");
  });

  it("멈춘 적 없는 예약은 메시지가 옛 머리말로 시작해도 취소하면 「취소」", async (ctx) => {
    if (!up) return ctx.skip();
    const { cancelCutover, cutoverSeen, getCutover } = await import("@/lib/cutover");
    await setCut("failed", null);
    expect(await reqCut({ neo_id: "__t", neo_name: "시험" })).toBeNull();
    await exec("UPDATE app_cutover SET message = '[멈춘 전환을 다시 예약함] 글자만' WHERE id = 1");
    expect(await cancelCutover(cutoverSeen(await getCutover()))).toBeNull();
    expect((await getCutover())?.status).toBe("canceled");
  });

  it("명령줄 실행: 멈춘 뒤 다시 예약한 상태에서 시작해 실패하면 멈춤, 처음부터 정상이던 것은 실패", async (ctx) => {
    if (!up) return ctx.skip();
    const { markCutoverRunning, finishCutover, getCutover, takeCutover } = await import("@/lib/cutover");
    await setCut("broken", "시험 멈춤");
    expect(await reqCut({ neo_id: "__t", neo_name: "시험" })).toBeNull();
    await takeCutover();
    expect((await getCutover())?.from_broken).toBe(1);
    await finishCutover(false, "백업 실패");
    expect((await getCutover())?.status).toBe("broken");
    await setCut("canceled", null, 1); // 칸에 1이 남아 있어도 지금 상태가 멈춤이 아니면 새로 정한다
    await markCutoverRunning();
    await finishCutover(false, "백업 실패");
    expect((await getCutover())?.status).toBe("failed");
  });

  it("명령줄 실행은 끝난 앞 예약의 시각을 물려받지 않고, 기다리는 예약을 지나쳐 시작하지 않는다(육-03, 칠-02)", async (ctx) => {
    if (!up) return ctx.skip();
    const { markCutoverRunning, getCutover } = await import("@/lib/cutover");
    for (const status of ["failed", "canceled", "broken"]) {
      await setCut(status, null);
      await exec("UPDATE app_cutover SET requested_at = '2026-01-01 10:00:00', requested_by = '__t', requested_name = '시험' WHERE id = 1");
      const c = await markCutoverRunning();
      expect([status, c.requested_at! > "2026-01-01 10:00:00", c.requested_at! <= c.started_at!, c.requested_by, c.requested_name]).toEqual([status, true, true, null, null]);
    }
    await setCut("canceled", null);
    expect(await reqCut({ neo_id: "__t", neo_name: "시험" })).toBeNull();
    const booked = await getCutover();
    await expect(markCutoverRunning()).rejects.toThrow("예약");
    expect(await getCutover()).toEqual(booked);
  });

  it("옛 머리말 글자는 018 이 칸으로 옮기고 지운다", async (ctx) => {
    if (!up) return ctx.skip();
    const { getCutover } = await import("@/lib/cutover");
    const move = schemaFiles().find((f) => f.file === "018_cutover_from_broken.sql")!.statements.find((s) => s.includes("UPDATE app_cutover"))!;
    await setCut("requested", "[멈춘 전환을 다시 예약함] 앞서 멈춤");
    await exec(move);
    const c = await getCutover();
    expect(c?.from_broken).toBe(1);
    expect(c?.message).toBe("앞서 멈춤");
  });
});

describe("구버전 자료 출처 기록 (따로 만든 시험 DB)", () => {
  const T = "plant8_t_c24";
  let c: import("mysql2/promise").Connection | undefined;
  beforeAll(async () => {
    if (!up) return;
    const mysql = (await import("mysql2/promise")).default;
    await exec(`DROP DATABASE IF EXISTS ${T}`);
    await exec(`CREATE DATABASE ${T} DEFAULT CHARACTER SET utf8mb4`);
    c = await mysql.createConnection(connectionOptions({ database: T, multipleStatements: true }));
    const { createTableSql } = await import("@/lib/schema");
    for (const t of ["app_cafe24_row", "app_cafe24_check", "app_payment_calc"]) await c.query(createTableSql(t, T));
    await c.query(`
      CREATE TABLE fone_project (pro_num INT PRIMARY KEY, project_name VARCHAR(50));
      CREATE TABLE QUOTATION_PAYMENT (num INT PRIMARY KEY, pro_num INT, app_date DATETIME);
      CREATE TABLE QUOTATION_LINE (num INT PRIMARY KEY, pro_num INT, app_date DATETIME);
      CREATE TABLE CARD_USED (num INT PRIMARY KEY, app_date DATETIME, used_date CHAR(10));
      CREATE TEMPORARY TABLE c24_project (pro_num INT PRIMARY KEY);
      CREATE TEMPORARY TABLE c24_payment (k INT PRIMARY KEY, pro_num INT, app_date DATETIME);
      CREATE TEMPORARY TABLE c24_line (k INT PRIMARY KEY, pro_num INT, app_date DATETIME);
      CREATE TEMPORARY TABLE c24_card (k INT PRIMARY KEY, app_date DATETIME, used_date CHAR(10));
      INSERT INTO c24_project VALUES (5);
      INSERT INTO c24_payment VALUES (1, 5, '2025-01-01 10:00:00'), (2, 5, '2025-01-02 10:00:00'), (3, 5, '2025-01-03 10:00:00');
      INSERT INTO fone_project VALUES (5, '구버전'), (220, '예전');
    `);
  });
  afterAll(async () => {
    if (!up) return;
    await c?.end().catch(() => {});
    await exec(`DROP DATABASE IF EXISTS ${T}`);
  });
  const nums = async (sql: string) => ((await c!.query(sql))[0] as { n: number }[]).map((r) => Number(r.n));
  /** 자료 파일이 넣는 것처럼: 구버전 페이먼트를 base + k 에 넣는다 */
  const insertAt = async (base: number) => {
    await c!.query(`DELETE FROM QUOTATION_PAYMENT WHERE pro_num = 5; SET @base_pay = ${base}, @base_line = 0, @base_card = 0;
      INSERT INTO QUOTATION_PAYMENT SELECT @base_pay + k, pro_num, app_date FROM c24_payment`);
  };

  it("넣을 때 파일이 쓴 번호를 그대로 적고, 새 인트라넷 자료와 가른다", async (ctx) => {
    if (!up) return ctx.skip();
    const { recordCafe24 } = await import("../scripts/cafe24");
    const { nativeSql, cafe24Sql } = await import("@/lib/origin");
    await insertAt(1_000_010);
    await c!.query("INSERT INTO QUOTATION_PAYMENT VALUES (1000020, 220, NOW()), (300, 220, NOW())"); // 새 인트라넷·예전 인트라넷 것
    await recordCafe24(c!, true);
    expect(await nums("SELECT num n FROM app_cafe24_row WHERE tbl = 'QUOTATION_PAYMENT' ORDER BY num")).toEqual([1000011, 1000012, 1000013]);
    expect(await nums("SELECT num n FROM app_cafe24_row WHERE tbl = 'fone_project'")).toEqual([5]);
    expect(await nums(`SELECT num n FROM QUOTATION_PAYMENT WHERE ${nativeSql("QUOTATION_PAYMENT", "num")}`)).toEqual([1000020]);
    expect(await nums(`SELECT num n FROM QUOTATION_PAYMENT WHERE ${cafe24Sql("QUOTATION_PAYMENT", "num")} ORDER BY num`)).toEqual([1000011, 1000012, 1000013]);
  });

  it("옛 표를 바꿔 구버전 자료가 다른 번호로 다시 들어와도, 구버전 페이먼트에 붙은 기록은 새 번호로 옮겨진다", async (ctx) => {
    if (!up) return ctx.skip();
    const { recordCafe24, parkCafe24Keep, restoreCafe24Keep } = await import("../scripts/cafe24");
    await c!.query("INSERT INTO app_payment_calc VALUES (1000012, 1, 2, NOW()), (1000020, 3, 4, NOW()), (300, 5, 6, NOW())");
    await parkCafe24Keep(c!);
    expect(await nums("SELECT COUNT(*) n FROM app_cafe24_row")).toEqual([0]);
    expect(await nums("SELECT pay_num n FROM app_payment_calc ORDER BY pay_num")).toEqual([-2, 300, 1000020]);
    await insertAt(1_000_100); // 그사이 번호가 밀림
    await recordCafe24(c!, true);
    await restoreCafe24Keep(c!);
    expect(await nums("SELECT pay_num n FROM app_payment_calc ORDER BY pay_num")).toEqual([300, 1000020, 1000102]);
  });

  it("기록 없이 이미 들어 있으면 자료와 견주어 번호를 찾고, 그 자리에 다른 자료가 있으면 기록하지 않고 멈춘다", async (ctx) => {
    if (!up) return ctx.skip();
    const { recordCafe24 } = await import("../scripts/cafe24");
    await c!.query("DELETE FROM app_cafe24_row");
    await recordCafe24(c!, false);
    expect(await nums("SELECT num n FROM app_cafe24_row WHERE tbl = 'QUOTATION_PAYMENT' ORDER BY num")).toEqual([1000101, 1000102, 1000103]);
    await c!.query("DELETE FROM app_cafe24_row; UPDATE QUOTATION_PAYMENT SET app_date = '2026-05-05' WHERE num = 1000102");
    await expect(recordCafe24(c!, false)).rejects.toThrow(/다른 자료/);
    expect(await nums("SELECT COUNT(*) n FROM app_cafe24_row WHERE tbl = 'QUOTATION_PAYMENT'")).toEqual([0]);
  });

  it("넣을 때 확인표가 어긋나면 적어 두고, 다시 넣기(전환) 전까지 회차마다 같은 경고를 돌려준다", async (ctx) => {
    if (!up) return ctx.skip();
    const { saveCafe24Check, cafe24Mismatch, parkCafe24Keep } = await import("../scripts/cafe24");
    expect(await cafe24Mismatch(c!)).toBeNull();
    await saveCafe24Check(c!, [{ 항목: "페이먼트 건수", 기대: 3, 실제: 2, 판정: "다름" }]);
    const first = await cafe24Mismatch(c!);
    expect(first).toBe("cafe24 인트라넷 자료 확인 불일치: 페이먼트 건수 기대 3 실제 2");
    // 다음 회차(기록이 있어 파일을 열지 않음)도 같은 경고
    expect(await cafe24Mismatch(c!)).toBe(first);
    // 다시 넣을 때(전환) 비우고 그때 확인표로 다시 적는다
    await parkCafe24Keep(c!);
    expect(await cafe24Mismatch(c!)).toBeNull();
  });
});

describe("가져온 뒤 정리는 화면과 같은 규칙 함수", () => {
  it("결재 진행·결재 차례·지급예정일 규칙: JS 판과 SQL 판이 같은 답 (승인 칸 네 개 모든 조합)", async (ctx) => {
    if (!up) return ctx.skip();
    const { paymentRequested, paymentRequestedSql, paymentDueKept, paymentDueKeptSql, paymentWaits, paymentWaitsSql } = await import("@/lib/rules");
    const vals = [null, "", " ", "N", "Y", " Y ", "y", "R"];
    const combos: (string | null)[][] = [];
    for (const a of vals) for (const b of vals) for (const c of vals) for (const d of vals) combos.push([a, b, c, d]);
    const w = paymentWaitsSql("x.");
    const src = combos.map(() => "SELECT ? i, ? PAY_STATUS, ? REQ_MANAGER, ? REQ_ADMIN, ? REQ_CEO").join(" UNION ALL ");
    const got = await rows<{ i: number; r: number; k: number; o: number; l: number; ad: number; ce: number }>(
      `SELECT i, ${paymentRequestedSql("x.")} r, ${paymentDueKeptSql("x.")} k, ${w.open} o, ${w.leader} l, ${w.admin} ad, ${w.ceo} ce FROM (${src}) x ORDER BY i`,
      combos.flatMap((r, i) => [i, ...r]),
    );
    expect(got.length).toBe(combos.length);
    for (const g of got) {
      const [PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO] = combos[g.i];
      const p = { PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO };
      const js = paymentWaits(p);
      expect([!!Number(g.r), !!Number(g.k), !!Number(g.o), !!Number(g.l), !!Number(g.ad), !!Number(g.ce)], JSON.stringify(p)).toEqual([
        paymentRequested(p), paymentDueKept(p), js.open, js.leader, js.admin, js.ceo,
      ]);
    }
  });
  it("페이먼트 진행 상태 칸 읽기: payStatusKind 와 SQL 판이 같은 답, 빈 값·N·공백은 모두 '아직 안 올림'", async (ctx) => {
    if (!up) return ctx.skip();
    const { payStatusKind, payStatusKindSql } = await import("@/lib/rules");
    const vals = [null, "", " ", "N", "n", "Y", " Y ", "y", "R", " r ", "X"];
    const got = await rows<{ i: number; k: string }>(
      `SELECT i, ${payStatusKindSql("x.v")} k FROM (${vals.map(() => "SELECT ? i, ? v").join(" UNION ALL ")}) x ORDER BY i`,
      vals.flatMap((v, i) => [i, v]),
    );
    expect(got.map((g) => g.k)).toEqual(vals.map(payStatusKind));
    expect(vals.map(payStatusKind)).toEqual(["", "", "", "", "", "Y", "Y", "Y", "R", "R", ""]);
  });
  it("프로젝트 승인 차례·승인요청 규칙: JS 판과 SQL 판이 같은 답 (승인 칸 네 개 모든 조합, 07)", async (ctx) => {
    if (!up) return ctx.skip();
    const { projectWaits, projectWaitsSql, projectNotYetSql, projectRequested, projectRequestedSql } = await import("@/lib/rules");
    const vals = [null, "", " ", "N", "Y", " Y ", "y"];
    const combos: (string | null)[][] = [];
    for (const a of vals) for (const b of vals) for (const c of vals) for (const d of vals) combos.push([a, b, c, d]);
    const w = projectWaitsSql("x.");
    const src = combos.map(() => "SELECT ? i, ? confirm_manager, ? confirm_kuckjang, ? confirm_admin, ? confirm_ceo").join(" UNION ALL ");
    const got = await rows<{ i: number; r: number; l: number; ad: number; ce: number; nk: number; na: number; ny: number }>(
      `SELECT i, ${projectRequestedSql("x.")} r, ${w.leader} l, ${w.admin} ad, ${w.ceo} ce,
              ${projectNotYetSql("K", "x.")} nk, ${projectNotYetSql("A", "x.")} na, ${projectNotYetSql("Y", "x.")} ny FROM (${src}) x ORDER BY i`,
      combos.flatMap((r, i) => [i, ...r]),
    );
    expect(got.length).toBe(combos.length);
    for (const g of got) {
      const [confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo] = combos[g.i];
      const p = { confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo };
      const js = projectWaits(p);
      expect([!!Number(g.r), !!Number(g.l), !!Number(g.ad), !!Number(g.ce), !!Number(g.nk), !!Number(g.na), !!Number(g.ny)], JSON.stringify(p)).toEqual([
        projectRequested(p), js.leader, js.admin, js.ceo, js.leader, js.leader || js.admin, js.ceo,
      ]);
    }
  });
  it("견적 줄 번호 목록(quo_num) 읽기: parseQuoNums 와 SQL 판(quoNumHasSql·firstQuoNumSql)이 같은 답", async (ctx) => {
    if (!up) return ctx.skip();
    const { parseQuoNums, quoNumHasSql, firstQuoNumSql } = await import("@/lib/rules");
    const lists = [null, "", "12", "12,13", "12, 13", " 12 ,13 ", "012,13", ",12", "12,,13", "12,\t13", "0,12", "x,12", "12abc,13", "-3,4", "+5,6",
      "1 2,3", "12.5,7", "13,12,13", "\u00a012,14", "007", "99999999999,1"];
    const nums = [1, 3, 4, 5, 6, 7, 12, 13, 14];
    for (const l of lists) {
      const got = await one<Record<string, number | null>>(
        `SELECT ${firstQuoNumSql("x.q")} f, ${nums.map((n) => `${quoNumHasSql(String(n), "x.q")} h${n}`).join(", ")} FROM (SELECT ? q) x`, [l]);
      const js = parseQuoNums(l);
      expect(got!.f === null ? null : Number(got!.f), JSON.stringify(l)).toBe(js[0] ?? null);
      for (const n of nums) expect(!!Number(got![`h${n}`]), `${JSON.stringify(l)} ${n}`).toBe(js.includes(n));
    }
  });
  it("견적 줄 상태(조정 줄 포함): lineStatusOf·isOpenLine·isUnpaidLine·isCardLine 과 SQL 짝이 같은 답", async (ctx) => {
    if (!up) return ctx.skip();
    const { lineStatusOf, lineStatusSql, isOpenLine, lineOpenSql, isUnpaidLine, lineUnpaidSql, isCardLine, cardLineSql } = await import("@/lib/rules");
    const sts = [null, "", " ", "페이먼트", "페이먼트등록", " 페이먼트등록 ", "조정", "임시저장", "팀장반려", "대표승인", "법카사용"];
    for (const st of sts) for (const card of [null, 0, 7]) for (const ex of [null, 0, 5000, -5000]) {
      const l = { pay_status: st, card_num: card, quo_execute: ex };
      const r = await one<Record<string, string | number>>(
        `SELECT ${lineStatusSql("x.")} s, ${lineOpenSql("x.")} o, ${lineUnpaidSql("x.")} u, ${cardLineSql("x.")} c
           FROM (SELECT CAST(? AS CHAR) pay_status, CAST(? AS SIGNED) card_num, CAST(? AS SIGNED) quo_execute) x`, [st, card, ex]);
      const k = JSON.stringify(l);
      expect(String(r!.s), k).toBe(lineStatusOf(l));
      expect([!!Number(r!.o), !!Number(r!.u), !!Number(r!.c)], k).toEqual([isOpenLine(l), isUnpaidLine(l), isCardLine(l)]);
    }
  });
  it("이월이 풀리는 규칙: JS 판과 SQL 판이 같은 답", async (ctx) => {
    if (!up) return ctx.skip();
    const { carryReleased, carryReleasedSql } = await import("@/lib/carryRules");
    const cases: [number | null, string | null][] = [[2027, "2027-01-05"], [2027, "2026-12-30"], [2027, null], [null, "2027-01-01"], [2027, "2028-03-01"]];
    for (const [to, d] of cases) {
      const r = await one<{ a: number }>(`SELECT ${carryReleasedSql("x.t", "x.d")} a FROM (SELECT ? t, CAST(? AS DATETIME) d) x`, [to, d]);
      expect(!!Number(r!.a)).toBe(carryReleased(to, d ? Number(d.slice(0, 4)) : null));
    }
  });
});
