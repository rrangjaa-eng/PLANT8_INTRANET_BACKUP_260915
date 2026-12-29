/**
 * 여러 사람이 함께 쓸 때 서로 막지 않는가(직원 10~20명 동시 이용 기준).
 *   - 연결 묶음: 다 쓰이고 있으면 끝없이 기다리지 않고 한도에서 멈춘다(db.takeConn)
 *   - 이름 잠금을 기다리는 저장은 연결을 쥐지 않는다: 같은 저장이 몰려도 다른 사람의 화면 읽기는 바로 돈다(db.tx)
 *   - 교착으로 되돌려진 저장은 한 번 다시 해서 끝난다(db.tx)
 *   - 법인카드 수정이 줄 표를 card_num 으로 고치는 동안 다른 프로젝트의 줄 추가는 기다리지 않는다(READ COMMITTED + 색인)
 *   - 페이먼트 줄 표 맞추기는 다시 적을 페이먼트만 잠근다(paymentLines.rebuildPaymentLines)
 *   - 이미 지워진 법인카드 내역을 지우면 「지운 것 없음」을 알린다(cards.deleteCardUse)
 * 실제 연결 여러 개로 겹쳐 본다. 로컬 DB 에 닿지 않으면 건너뛴다.
 */
import fs from "node:fs";
import path from "node:path";
import mysql, { type PoolConnection } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
vi.mock("server-only", () => ({}));
import { connectionOptions, exec, one, pool, POOL_SIZE, PoolBusy, rows, snapshot, takeConn, tx } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { rebuildPaymentLines, setPaymentLines } from "@/lib/repo/paymentLines";
import { CARD_VER, cardDeleteSeen, deleteCardUse, getCardUse, insertCardUses, listCardUses, updateCardUse } from "@/lib/repo/cards";
import { partnerPage } from "@/lib/repo/masters";
import { listAudit } from "@/lib/audit";
import { dbMessage } from "@/lib/action";
import { FormError } from "@/lib/form";
import type { Member } from "@/lib/roles";
import { verOf } from "@/lib/ver";

const T = "__t_concurrency";
let PRO = 0, OTHER = 0;
let up = false;
let payA = 0, payB = 0, l1 = 0, l2 = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** ms 안에 끝나면 그 값, 아니면 "기다림" */
const within = <V>(p: Promise<V>, ms: number) => Promise.race([p, new Promise<"기다림">((r) => setTimeout(() => r("기다림"), ms))]);
/** 열린 채로 둔 트랜잭션: release() 를 부를 때까지 커밋하지 않는다 */
function holdOpen(fn: (c: PoolConnection) => Promise<unknown>, opt: { readCommitted?: boolean } = {}) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  let ready!: () => void;
  const started = new Promise<void>((r) => (ready = r));
  const done = tx(async (c) => {
    await fn(c);
    ready();
    await gate;
  }, undefined, opt);
  return { started, release, done };
}

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  const project = async () => (await exec("INSERT INTO fone_project (project_name, confirm_admin, confirm_ceo) VALUES (?, 'N', 'N')", [T])).insertId;
  PRO = await project();
  OTHER = await project();
  const line = async () =>
    (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_remark, quo_company, cate1_name, app_date) VALUES (?, ?, '업체', '분류', '2026-12-28 00:00:00')", [PRO, T])).insertId;
  l1 = await line();
  l2 = await line();
  payA = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, remark) VALUES (?, ?)", [PRO, T])).insertId;
  payB = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, remark) VALUES (?, ?)", [PRO, T])).insertId;
  await setPaymentLines(payA, [l1], pool());
  await setPaymentLines(payB, [l2], pool());
  await exec(`CREATE TABLE IF NOT EXISTS ${T} (id INT PRIMARY KEY, v INT NOT NULL DEFAULT 0) ENGINE=InnoDB`);
  await exec(`INSERT IGNORE INTO ${T} (id) VALUES (1), (2)`);
});

afterAll(async () => {
  if (!up) return;
  await exec("DELETE FROM app_payment_line WHERE pay_num IN (?, ?)", [payA, payB]);
  await exec("DELETE FROM QUOTATION_PAYMENT WHERE remark = ?", [T]);
  await exec("DELETE FROM QUOTATION_LINE WHERE quo_remark = ?", [T]);
  await exec("DELETE FROM fone_project WHERE pro_num IN (?, ?)", [PRO, OTHER]);
  await exec(`DROP TABLE IF EXISTS ${T}`);
});

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");

describe("DB 연결 묶음", () => {
  it("연결이 다 쓰이고 있으면 한도까지만 기다리고 PoolBusy 로 멈춘다(늦게 온 연결은 돌려준다)", async (ctx) => {
    if (!up) return ctx.skip();
    const small = mysql.createPool({ ...connectionOptions(), connectionLimit: 1 });
    try {
      const held = await small.getConnection();
      const t0 = Date.now();
      await expect(takeConn(small, 300)).rejects.toBeInstanceOf(PoolBusy);
      expect(Date.now() - t0).toBeLessThan(2000);
      held.release();
      // 한도로 포기한 받기가 연결을 쥔 채 남지 않는다: 다음 받기가 바로 된다
      const again = await takeConn(small, 1000);
      again.release();
    } finally {
      await small.end();
    }
  });

  it("같은 이름 잠금을 기다리는 저장이 연결 수보다 많아도 다른 사람의 화면 읽기는 기다리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const lock = { name: `${T}_lock`, busy: () => new FormError("바쁨") };
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    const first = tx(async () => {
      await gate;
    }, lock);
    await sleep(100);
    // 연결 수(POOL_SIZE)보다 많은 저장이 같은 잠금을 기다린다. 예전에는 기다리는 동안 저마다 연결을 쥐어 묶음이 바닥났다
    const waiting = Array.from({ length: POOL_SIZE + 2 }, () => tx(async () => undefined, lock));
    await sleep(200);
    const t0 = Date.now();
    const reads = await within(Promise.all(Array.from({ length: 10 }, () => rows("SELECT 1 ok"))), 3000);
    const took = Date.now() - t0;
    open();
    await first;
    await Promise.all(waiting);
    expect(reads).not.toBe("기다림");
    expect(took).toBeLessThan(1000);
  });

  it("교착으로 되돌려진 저장은 한 번 다시 해서 둘 다 끝난다", async (ctx) => {
    if (!up) return ctx.skip();
    let triesA = 0;
    let triesB = 0;
    // A: 1번 → 2번, B: 2번 → 1번 차례로 잠가 일부러 엇갈리게 한다
    const a = tx(async (c) => {
      triesA++;
      await one(`SELECT id FROM ${T} WHERE id = 1 FOR UPDATE`, [], c);
      await sleep(300);
      await exec(`UPDATE ${T} SET v = v + 1 WHERE id = 2`, [], c);
    });
    const b = tx(async (c) => {
      triesB++;
      await one(`SELECT id FROM ${T} WHERE id = 2 FOR UPDATE`, [], c);
      await sleep(300);
      await exec(`UPDATE ${T} SET v = v + 1 WHERE id = 1`, [], c);
    });
    const got = await Promise.allSettled([a, b]);
    expect(got.map((g) => g.status)).toEqual(["fulfilled", "fulfilled"]);
    // 둘 중 하나는 교착으로 되돌려졌다가 다시 했다(어느 쪽인지는 DB가 고른다): 모두 세 번 돌았다
    expect(triesA + triesB).toBe(3);
  });

  it("이름 잠금 풀기가 실패한 연결은 묶음에 돌려보내지 않고 버려서 잠금도 함께 푼다", async (ctx) => {
    if (!up) return ctx.skip();
    const lock = { name: "plant8_test_release_fail", busy: () => new Error("잠금 기다림") };
    await tx(async (c) => {
      // 잠금 풀기 질의만 실패하게 만든다(연결이 반쯤 끊긴 경우)
      const real = c.query.bind(c) as (...a: unknown[]) => unknown;
      (c as unknown as { query: (...a: unknown[]) => unknown }).query = (...a: unknown[]) =>
        String(a[0]).includes("RELEASE_LOCK") ? Promise.reject(new Error("끊김")) : real(...a);
    }, lock);
    // 버린 연결이 DB 에서 정리되면 다른 연결이 같은 잠금을 바로 얻는다
    const other = await mysql.createConnection(connectionOptions());
    try {
      let got = 0;
      for (let i = 0; i < 20 && got !== 1; i++) {
        const [r] = await other.query("SELECT GET_LOCK(?, 0) g", [lock.name]);
        got = Number((r as { g: number }[])[0].g);
        if (got !== 1) await sleep(100);
      }
      expect(got).toBe(1);
    } finally {
      await other.end(); // 연결을 닫으면 얻은 잠금도 풀린다
    }
  });
});

describe("한 시점 읽기(snapshot)", () => {
  it("연결을 넘기지 않은 읽기도 같은 시점으로 읽고, 안에서는 쓸 수 없고, 끝나면 새 값을 읽는다", async (ctx) => {
    if (!up) return ctx.skip();
    const read = async () => (await one<{ m: string }>("SELECT pay_money m FROM QUOTATION_PAYMENT WHERE num = ?", [payA]))!.m;
    const was = await read();
    let late!: Promise<string>;
    await snapshot(async () => {
      expect(await read()).toBe(was);
      const c = await pool().getConnection();
      try {
        await c.query("UPDATE QUOTATION_PAYMENT SET pay_money = '777' WHERE num = ?", [payA]);
      } finally {
        c.release();
      }
      expect(await Promise.all([read(), read()])).toEqual([was, was]);
      await expect(exec("UPDATE QUOTATION_PAYMENT SET pay_money = '1' WHERE num = ?", [payA])).rejects.toThrow();
      late = new Promise((r) => setTimeout(r, 100)).then(read);
    });
    expect(await read()).toBe("777");
    expect(await late).toBe("777"); // 끝난 뒤 늦게 온 읽기는 돌려준 연결을 쓰지 않는다
    await exec("UPDATE QUOTATION_PAYMENT SET pay_money = ? WHERE num = ?", [was, payA]);
  });
  it("함께 바뀌는 값을 보이는 화면은 한 시점으로 읽는다", () => {
    for (const f of ["inbox/load.ts", "payments/page.tsx", "projects/[id]/lines/page.tsx", "projects/[id]/quotation/page.tsx", "reserve/page.tsx", "reserve/[id]/page.tsx", "reserve/bill/[id]/page.tsx"])
      expect(read(`src/app/(app)/${f}`), f).toMatch(/\bsnapshot\(/);
  });
  it("업체·법인카드·변경 기록 목록: 줄을 읽은 뒤 늘어난 건이 건수에만 들어가지 않는다(점검 20)", async (ctx) => {
    if (!up) return ctx.skip();
    const made: [string, number][] = [];
    /** read 의 첫 목록 질의가 끝난 바로 뒤에, 다른 연결로 한 줄을 더한다 */
    const between = async <R>(sql: string, table: string, read: () => Promise<R>): Promise<R> => {
      let added = false;
      const get = pool().getConnection.bind(pool()), undo: (() => void)[] = [];
      const spy = vi.spyOn(pool(), "getConnection").mockImplementation(async () => {
        const c = await get(), query = vi.spyOn(c, "query"), real = Object.getPrototypeOf(c).query.bind(c);
        undo.push(() => query.mockRestore());
        return query.mockImplementation((async (...a: unknown[]) => {
          const r = await real(...a);
          if (!added && /LIMIT \?, \?/.test(JSON.stringify(a[0]))) {
            added = true;
            const o = await mysql.createConnection(connectionOptions());
            made.push([table, ((await o.query(sql))[0] as { insertId: number }).insertId]);
            await o.end();
          }
          return r;
        }) as never), c;
      });
      try {
        const r = await read();
        expect(added).toBe(true);
        return r;
      } finally {
        spy.mockRestore();
        undo.forEach((f) => f());
      }
    };
    try {
      const a = await between("INSERT INTO fone_partners (company) VALUES ('__한때업체')", "fone_partners", () => partnerPage({ q: "__한때업체" }, 0, 10));
      expect([a.list.length, a.total]).toEqual([0, 0]);
      const boss = { neo_id: "__한때", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" } as never;
      const b = await between("INSERT INTO CARD_USED (used_reason, used_money, app_date) VALUES ('__한때카드', 1000, '2026-12-28 00:00:00')", "CARD_USED", () => listCardUses({ year: "all", any: "__한때카드" }, boss, 0, 10));
      expect([b.list.length, b.total, b.money]).toEqual([0, 0, 0]);
      const d = await between("INSERT INTO app_audit_log (created_at, actor_id, kind, action, title) VALUES ('2026-12-28 00:00:00', '__한때', 'card', '추가', '시험')", "app_audit_log", () => listAudit({ actor: "__한때" } as never, 0, 10));
      expect([d.list.length, d.total]).toEqual([0, 0]);
    } finally {
      for (const [t, n] of made) await exec(`DELETE FROM ${t} WHERE ${t === "app_audit_log" ? "id" : "num"} = ?`, [n]);
    }
  });
  it("목록·건수·합계만 읽는 화면은 저장용 tx(직원 줄을 잠근다)가 아니라 한 시점 읽기를 쓴다", () => {
    // 업체의 줄과 건수는 한 시점으로 묶은 partnerPage 로만 읽는다(점검 20)
    for (const f of ["src/app/(app)/partners/page.tsx", "src/lib/repo/search.ts"]) expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/\b(listPartners|countPartners)\b/);
    const page = fs.readFileSync("src/app/(app)/projects/page.tsx", "utf8");
    expect(page).toMatch(/\bsnapshot\(/);
    expect(page).not.toMatch(/\btx\(/);
    for (const [f, name] of [["payments", "listPayments"], ["projects", "listProjects"], ["projects", "projectTotals"], ["masters", "partnerPage"], ["cards", "listCardUses"]]) {
      const s = fs.readFileSync(`src/lib/repo/${f}.ts`, "utf8");
      const body = s.slice(s.indexOf(`function ${name}(`)).split("\n}\n")[0];
      expect(body, name).toMatch(/\bsnapshot\(/);
      expect(body, name).not.toMatch(/\btx\(/);
    }
  });
});

describe("넓게 훑는 저장", () => {
  it("법인카드 줄을 card_num 으로 고치는 동안 다른 프로젝트의 줄 추가는 기다리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const h = holdOpen((c) => exec("UPDATE QUOTATION_LINE SET quo_execute = quo_execute WHERE card_num = ?", [-990928], c), { readCommitted: true });
    await h.started;
    const ins = within(
      exec("INSERT INTO QUOTATION_LINE (pro_num, quo_remark, quo_company, cate1_name, app_date) VALUES (?, ?, '업체', '분류', '2026-12-28 00:00:00')", [OTHER, T]),
      2000,
    );
    const r = await ins;
    h.release();
    await h.done;
    expect(r).not.toBe("기다림");
  });

  it("페이먼트 줄 표 맞추기는 어긋난 페이먼트만 잠근다(다른 페이먼트 저장은 기다리지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    // 가져오기처럼 한 트랜잭션에서 옛 칸을 바꾸고 맞춘 채 열어 둔다
    const h = holdOpen(async (c) => {
      await exec("UPDATE QUOTATION_PAYMENT SET quo_num = ? WHERE num = ?", [`${l1},${l2}`, payA], c);
      expect(await rebuildPaymentLines(c)).toBe(1);
    }, { readCommitted: true });
    await h.started;
    const other = await within(
      tx(async (c) => {
        await one("SELECT num FROM QUOTATION_PAYMENT WHERE num = ? FOR UPDATE", [payB], c);
        await exec("DELETE FROM app_payment_line WHERE pay_num = ? AND line_num = ?", [payB, -1], c);
      }),
      2000,
    );
    h.release();
    await h.done;
    expect(other).not.toBe("기다림");
    expect((await rows<{ line_num: number }>("SELECT line_num FROM app_payment_line WHERE pay_num = ? ORDER BY pos", [payA])).map((r) => Number(r.line_num))).toEqual([l1, l2]);
    await setPaymentLines(payA, [l1], pool());
  });

  it("서버 시작처럼 트랜잭션 밖에서 맞춰도 페이먼트마다 묶어 고친다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE QUOTATION_PAYMENT SET quo_num = ? WHERE num = ?", [`${l2}`, payA]);
    const c = await pool().getConnection();
    try {
      expect(await rebuildPaymentLines(c, undefined, { ownTx: true })).toBe(1);
    } finally {
      c.release();
    }
    expect((await rows<{ line_num: number }>("SELECT line_num FROM app_payment_line WHERE pay_num = ?", [payA])).map((r) => Number(r.line_num))).toEqual([l2]);
    await setPaymentLines(payA, [l1], pool());
    expect(await rebuildPaymentLines()).toBe(0);
  });
});

describe("두 사람이 같은 것을 함께 지울 때", () => {
  it("이미 지워진 법인카드 내역을 지우면 false(지운 것 없음)를 돌려준다", async (ctx) => {
    if (!up) return ctx.skip();
    const gone = Number((await one<{ n: number }>("SELECT COALESCE(MAX(num), 0) + 1000 n FROM CARD_USED"))?.n);
    expect(await deleteCardUse(gone, "")).toBe(false);
  });
});

describe("법인카드 항목의 순서", () => {
  it("사용 내역을 다른 프로젝트로 옮기거나 지우면 정해 둔 순서도 지운다. 내용만 고치면 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const T = "__카드순서";
    const pros: number[] = [];
    try {
      for (const n of [1, 2]) pros.push((await exec("INSERT INTO fone_project (project_name, subteam) VALUES (?, '기획1팀')", [`${T}${n}`])).insertId);
      const [a, b] = pros;
      await exec("INSERT INTO fone_card (card_name, card_num) VALUES (?, ?)", [T, T]);
      const cat = await one<{ cate1: number; cate2: number }>("SELECT a.cate_num cate1, b.NUM cate2 FROM REPORT_CATEGORY2 b JOIN REPORT_CATEGORY1 a ON a.cate_num = b.CATE_NUM LIMIT 1");
      if (!cat) return ctx.skip();
      const v = (event_num: number) => ({ ...cat, cate1_text: "", cate2_text: "", gubun: "", neo_team: "기획실", neo_subteam: "기획1팀", card_gbn: T, event_num });
      const me: Member = { neo_no: 0, neo_id: "x", neo_name: "시험", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null };
      const item = { used_date: "2026.11.20", used_name: "x", reason: "식대", money: 1000, remark: "" };
      const [card] = await insertCardUses(v(a), [item], me);
      const line = (await one<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE card_num = ?", [card]))!.num;
      const order = async (pro: number) => { await exec("REPLACE INTO app_line_order (num, pro_num, pos) VALUES (?, ?, 1)", [line, pro]); };
      const left = async () => (await rows("SELECT num FROM app_line_order WHERE num = ?", [line])).length;
      const save = async (pro: number) => updateCardUse(card, verOf((await getCardUse(card))!, CARD_VER), v(pro), item);
      await order(a);
      await save(a);
      expect(await left()).toBe(1);
      await save(b);
      expect(await left()).toBe(0);
      await order(b);
      expect(await deleteCardUse(card, (await cardDeleteSeen([(await getCardUse(card))!])).get(card)!)).toBe(true);
      expect(await left()).toBe(0);
    } finally {
      for (const p of pros) {
        for (const t of ["QUOTATION_LINE", "app_line_order", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [p]);
        await exec("DELETE FROM CARD_USED WHERE event_num = ?", [p]);
      }
      await exec("DELETE FROM fone_card WHERE card_num = ?", [T]);
    }
  });
});

describe("막혔을 때 안내", () => {
  it("연결 기다림·잠금 기다림·교착은 서로 다른 까닭으로 알린다", () => {
    const busy = dbMessage(new PoolBusy());
    const wait = dbMessage({ errno: 1205 });
    const dead = dbMessage({ errno: 1213 });
    expect(new Set([busy, wait, dead]).size).toBe(3);
    expect(busy).toContain("요청이 많아");
    expect(wait).toContain("기다렸지만");
    expect(dead).toContain("두 번 시도");
    // 보내던 도중 끊겼으면 저장됐는지 모른다: 저장되지 않았다고 하지 않는다. 처음부터 닿지 못했으면 저장되지 않았다
    for (const code of ["PROTOCOL_CONNECTION_LOST", "ECONNRESET"]) expect(dbMessage({ code })).toContain("저장됐는지 확인하지 못했습니다");
    expect(dbMessage({ code: "ECONNREFUSED" })).toContain("저장되지 않았으니");
    // 등록인데 앞 전송이 저장됐는지 확인하지 못했으면 닿지 못한 때에도 단정하지 않는다
    expect(dbMessage({ code: "ECONNREFUSED" }, true)).toMatch(/^(?!.*저장되지 않았으니).*저장됐는지 확인하지 못했으니/);
  });
});

describe("잠그는 차례(코드)", () => {
  it("여러 줄을 한 번에 잠그는 곳은 줄 번호 순 도우미(lockLinesForEdit)를 쓴다", () => {
    const s = read("src/app/(app)/projects/lineActions.ts");
    expect(s).not.toMatch(/for \([^)]*\)\s*[^\n]*lockLineForEdit\(/);
    expect(s).toContain("lockLinesForEdit(");
  });
  it("회계 원장 대조표 줄은 프로젝트 행을 먼저 잠근다(없는 줄만 잠그면 둘 다 빈자리를 잡고 교착)", () => {
    const s = read("src/lib/repo/ledger.ts");
    const body = s.slice(s.indexOf("export async function lockLedger"));
    expect(body.indexOf("FROM fone_project")).toBeGreaterThan(-1);
    expect(body.indexOf("FROM fone_project")).toBeLessThan(body.indexOf("FROM app_ledger"));
  });
  it("페이먼트 줄 표 맞추기는 표 전체를 잠그지 않는다", () => {
    const s = read("src/lib/repo/paymentLines.ts");
    expect(s).not.toMatch(/FROM \$\{[PL]\}(?: ORDER BY [^`]*)? FOR (SHARE|UPDATE)/);
  });
});
