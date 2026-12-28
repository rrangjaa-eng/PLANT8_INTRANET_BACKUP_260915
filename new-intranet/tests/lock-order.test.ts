/**
 * 저장들이 같은 차례(db.ts 의 tx 주석)로 잠그는가를 실제 연결 두 개로 겹쳐 본다.
 *   - 설정을 한 번도 저장하지 않아 줄이 없어도 설정 저장과 그 설정을 쓰는 저장은 서로 기다린다(settingGate)
 *   - 리저브·세금 구분 저장: 설정 문 → 직원 → 페이먼트
 *   - 법인카드 수정·「내 행사 아님」: 견적 항목 → 법인카드 사용
 *   - 화면의 고른 값과 가져오기: 분류 → 업체 → 클라이언트 → 보유 카드
 * 교착은 db.tx 가 한 번 다시 해서 가려지므로, 시험마다 다시 하기가 한 번도 없었는지 본다. 로컬 DB 에 닿지 않으면 건너뛴다.
 */
import fs from "node:fs";
import path from "node:path";
import type { PoolConnection } from "mysql2/promise";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) { super(`redirect ${url}`); }
}
const h = vi.hoisted(() => ({ me: null as unknown, warned: [] as string[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/log", async (real) => {
  const m = await real<typeof import("@/lib/log")>();
  return { ...m, logWarn: (...a: Parameters<typeof m.logWarn>) => { h.warned.push(a[1]); m.logWarn(...a); } };
});
vi.mock("@/lib/session", async () => {
  const { noteActing } = await import("@/lib/once");
  const who = async () => { const m = { ...(h.me as object) }; noteActing(m as never); return m; };
  return { requireUser: who, requireAdminTeam: who, currentUser: who };
});

import { dbUp } from "./dbUp";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { noteActing, withOnceSlot } from "@/lib/once";
import { newOnceToken } from "@/lib/onceToken";
import type { Member } from "@/lib/roles";
import { holdReserveSwitch, inReserveLock, lockTaxRules, readSettingsNow, settingsVer } from "@/lib/settings";
import { SECTION_KEYS } from "@/lib/settingsRules";
import { verOf } from "@/lib/ver";
import { isFreeCate2 } from "@/lib/cateRules";
import { CARD_VER, getCardUse, insertCardUses, returnCardUse, updateCardUse, type CardUseInput } from "@/lib/repo/cards";
import { CLIENT_VER, getClient, pickableCates, updateClient } from "@/lib/repo/masters";
import { getProject, PROJECT_VER, updateProject } from "@/lib/repo/projects";
import { saveCardUse } from "@/app/(app)/cards/actions";
import { saveSettingsAction } from "@/app/(app)/settings/actions";
import { LOCK_ORDER } from "../scripts/syncMerge";
import { dropPayments } from "./dropPayments";

const T = "__t_order";
const CO = `${T}_c`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RC = { readCommitted: true };
let up = false;
let pro = 0, pay = 0, client = 0;
let staff: Member, owner: Member, admin: Member;
let v: CardUseInput;
let saved: { k: string; v: string; updated_at: string | null; updated_by: string | null }[] = [];
const item = { used_date: "2026.11.20", used_name: "시험", reason: "식대", money: 30000, remark: "" };
const as = <R,>(m: Member, fn: () => Promise<R>) => withOnceSlot(async () => { noteActing(m); return fn(); });
/** 이 시험이 줄이 없는 상태로 볼 설정과 그 문. 있던 값은 끝나고 되돌린다 */
const KEYS = ["taxRules", "reserveOn", "taxGate", "reserveGate"];

const clean = async () => {
  await dropPayments("pay_wirteid = ?", [`${T}_s`]);
  const ps = (await rows<{ n: number }>("SELECT pro_num n FROM fone_project WHERE LEFT(writeid, ?) = ?", [T.length, T])).map((r) => r.n);
  for (const p of ps) for (const t of ["QUOTATION_LINE", "app_approval_log", "fone_project"]) await exec(`DELETE FROM ${t} WHERE pro_num = ?`, [p]);
  await exec("DELETE R FROM app_card_return R JOIN CARD_USED C ON C.num = R.card_use_num WHERE LEFT(C.writeID, ?) = ?", [T.length, T]);
  await exec("DELETE FROM CARD_USED WHERE LEFT(writeID, ?) = ?", [T.length, T]);
  await exec("DELETE FROM fone_card WHERE card_num = ?", [T]);
  await exec("DELETE FROM fone_client WHERE LEFT(partner_id, ?) = ?", [CO.length, CO]);
  await exec("DELETE FROM fone_member WHERE LEFT(neo_id, ?) = ?", [T.length, T]);
  await exec("DELETE FROM app_audit_log WHERE LEFT(actor_id, ?) = ?", [T.length, T]);
};
beforeAll(async () => {
  up = await dbUp();
  if (up) saved = await rows("SELECT * FROM app_setting WHERE k IN (?, ?, ?, ?)", KEYS);
});
beforeEach(async () => {
  if (!up) return;
  await clean();
  await exec("DELETE FROM app_setting WHERE k IN (?, ?, ?, ?)", KEYS);
  const add = async (id: string, name: string, team: string): Promise<Member> => {
    const n = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '기획실', ?, '', 1)", [id, name, team])).insertId;
    return (await one<Member>("SELECT * FROM fone_member WHERE neo_no = ?", [n]))!;
  };
  staff = await add(`${T}_s`, "처음이름", "__t차례팀");
  owner = await add(`${T}_o`, "등록자", "__t차례팀");
  admin = await add(`${T}_m`, "관리", "관리팀");
  client = (await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, ?)", [`${T}고객`, CO])).insertId;
  pro = (await exec("INSERT INTO fone_project (project_name, writeid, subteam, common_project, project_date, client, client_kor) VALUES (?, ?, '__t차례팀', 'common', '2026.11.20', ?, ?)", [T, owner.neo_id, CO, `${T}고객`])).insertId;
  pay = (await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_wirteid, tax) VALUES (?, ?, '')", [pro, staff.neo_id])).insertId;
  await exec("INSERT INTO fone_card (card_name, card_num) VALUES (?, ?)", [T, T]);
  const { c1, c2 } = await pickableCates();
  const sub = c2.find((x) => !isFreeCate2(x.NUM) && c1.some((k) => k.cate_num === Number(x.CATE_NUM)))!;
  v = { cate1: Number(sub.CATE_NUM), cate2: sub.NUM, cate1_text: "", cate2_text: "", gubun: "", neo_team: "기획실", neo_subteam: "__t차례팀", card_gbn: T, event_num: pro };
  h.warned = [];
});
afterEach(() => {
  // 교착이 나면 db.tx 가 한 번 다시 해서 저장은 되고, 이 글만 남는다
  expect(h.warned.filter((w) => w.includes("교착"))).toEqual([]);
});
afterAll(async () => {
  if (up) {
    await clean();
    await exec("DELETE FROM app_setting WHERE k IN (?, ?, ?, ?)", KEYS);
    for (const r of saved) await exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES (?, ?, ?, ?)", [r.k, r.v, r.updated_at, r.updated_by]);
  }
  await pool().end();
});

/** 앞 줄(first)을 쥔 채 저장을 시작하면, 기다리는 저장은 뒤 줄(then)을 아직 쥐고 있지 않아야 한다. 놓아 주면 저장이 끝난다 */
async function waitsBefore<R>(first: (c: PoolConnection) => Promise<unknown>, then: (c: PoolConnection) => Promise<unknown>, start: () => Promise<R>): Promise<R> {
  let run!: Promise<{ ok: R } | { err: unknown }>;
  await tx(async (c) => {
    await first(c);
    run = start().then((ok) => ({ ok }), (err: unknown) => ({ err }));
    expect(await Promise.race([run, wait(400).then(() => "기다림")])).toBe("기다림");
    await then(c);
  }, undefined, RC);
  const r = await run;
  if ("err" in r) throw r.err;
  return r.ok;
}
const lockNow = (table: string, key: string, n: number) => (c: PoolConnection) => one(`SELECT 1 FROM ${table} WHERE ${key} = ? FOR UPDATE NOWAIT`, [n], c);

/** 시스템 설정의 「페이먼트」 묶음을 화면처럼 저장한다. 세금 구분 「없음」이 아닌 첫 구분의 식을 바꾼다 */
async function saveTax(): Promise<string> {
  h.me = admin;
  const st = await readSettingsNow();
  const live = st.taxRules.filter((r) => !r.off);
  const at = live.findIndex((r) => r.mode !== "none");
  await exec("UPDATE QUOTATION_PAYMENT SET tax = ? WHERE num = ?", [live[at].name, pay]);
  const fd = new FormData();
  const set = { section: "payment", _ver: settingsVer(st, SECTION_KEYS.payment), taxRules: JSON.stringify(live.map((r, i) => (i === at ? { ...r, formula: "공급가 * 0.5" } : r))), payDateReasons: st.payDateReasons.join("\n"), rejectReasons: st.rejectReasons.join("\n") };
  for (const [k, x] of Object.entries(set)) fd.set(k, x);
  const e = await saveSettingsAction(fd).catch((x: unknown) => x);
  if (!(e instanceof Moved)) throw e;
  const q = new URLSearchParams(e.url.split("?")[1]);
  return q.get("error") ?? q.get("msg") ?? "";
}

describe("설정을 한 번도 저장하지 않아 줄이 없을 때도 잠근다", () => {
  it("세금 구분: 처음 바꾸는 저장이 끝나기를 페이먼트 저장이 기다렸다가 새 식을 읽는다", async (ctx) => {
    if (!up) return ctx.skip();
    const rule = [{ id: "x", name: "시험구분", mode: "none", formula: "" }, { id: "y", name: "기타소득", mode: "none", formula: "" }];
    const got = await waitsBefore(
      (c) => lockTaxRules(c, "UPDATE"),
      (c) => exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('taxRules', ?, '2026-12-28 00:00:00', 't')", [JSON.stringify(rule)], c),
      () => tx((c) => lockTaxRules(c, "SHARE"), undefined, RC));
    expect(got.map((r) => r.name)).toContain("시험구분");
  });
  it("세금 구분: 저장 중인 페이먼트가 끝나기를 처음 바꾸는 저장이 기다린다. 페이먼트 저장끼리는 기다리지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await tx((c) => lockTaxRules(c, "SHARE"), undefined, RC); // 처음 한 번은 잠글 줄을 만드느라 차례로 돈다
    await waitsBefore(
      async (c) => { await lockTaxRules(c, "SHARE"); await tx((d) => lockTaxRules(d, "SHARE"), undefined, RC); },
      async () => undefined,
      () => tx((c) => lockTaxRules(c, "UPDATE"), undefined, RC));
  });
  it("리저브: 메뉴를 닫으며 세는 동안 새 쓰기는 기다렸다가 닫힌 것을 본다", async (ctx) => {
    if (!up) return ctx.skip();
    const open = await waitsBefore(
      (c) => holdReserveSwitch(c),
      (c) => exec("INSERT INTO app_setting (k, v, updated_at, updated_by) VALUES ('reserveOn', 'N', '2026-12-28 00:00:00', 't')", [], c),
      () => inReserveLock(async (_c, on) => on));
    expect(open).toBe(false);
  });
  it("설정 줄을 잠가 읽어 문을 대신하는 곳이 없다(팀 목록은 문을 잡은 뒤 읽는다)", () => {
    const files = (fs.readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
    expect(files.filter((f) => /app_setting\b[^\n;]*FOR (SHARE|UPDATE|\$)/.test(fs.readFileSync(path.join("src", f), "utf8")))).toEqual([path.join("lib", "repo", "teamGate.ts")]);
  });
});

describe("설정 문 → 직원 → 페이먼트 차례", () => {
  it("리저브 쓰기는 설정 문을 기다리는 동안 누른 사람의 직원 줄을 쥐고 있지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    let ran = 0;
    await waitsBefore((c) => holdReserveSwitch(c), lockNow("fone_member", "neo_no", admin.neo_no), () => as(admin, () => inReserveLock(async () => ++ran)));
    expect(ran).toBe(1);
  });
  it("세금 구분 저장은 직원 줄을 기다리는 동안 페이먼트를 쥐고 있지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const msg = await waitsBefore(lockNow("fone_member", "neo_no", admin.neo_no), lockNow("QUOTATION_PAYMENT", "num", pay), saveTax);
    expect(msg).toContain("설정을 저장했습니다");
  });
});

describe("견적 항목 → 법인카드 사용 차례", () => {
  const add = async () => {
    const [n] = await insertCardUses(v, [item], staff);
    const line = (await one<{ num: number }>("SELECT num FROM QUOTATION_LINE WHERE card_num = ?", [n]))!.num;
    return { n, line, seen: verOf(await getCardUse(n), CARD_VER) };
  };
  it("수정", async (ctx) => {
    if (!up) return ctx.skip();
    const { n, line, seen } = await add();
    await waitsBefore(lockNow("QUOTATION_LINE", "num", line), lockNow("CARD_USED", "num", n), () => updateCardUse(n, seen, v, { ...item, money: 40000 }, staff));
    expect(await one("SELECT quo_execute e FROM QUOTATION_LINE WHERE num = ?", [line])).toEqual({ e: 40000 });
  });
  it("「내 행사 아님」", async (ctx) => {
    if (!up) return ctx.skip();
    const { n, line } = await add();
    await waitsBefore(lockNow("QUOTATION_LINE", "num", line), lockNow("CARD_USED", "num", n), () => returnCardUse(n, pro, owner));
    expect((await getCardUse(n))?.event_num).toBeNull();
  });
  it("같은 프로젝트의 상관없는 항목은 기다리지 않는다(가져오기가 그 항목을 쥐고 법인카드를 기다리면 서로 막힌다)", async (ctx) => {
    if (!up) return ctx.skip();
    const { n, seen } = await add();
    const other = (await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_remark, app_date) VALUES (?, ?, '2026-12-01 00:00:00')", [pro, T])).insertId;
    // 색인을 고르는 것은 DB 라, 프로젝트 색인으로도 카드 색인으로도 훑지 않게 되는지 실제로 겹쳐 본다
    await tx(async (c) => {
      await lockNow("QUOTATION_LINE", "num", other)(c);
      const done = await Promise.race([updateCardUse(n, seen, v, { ...item, money: 50000 }, staff).then(() => "끝"), wait(3000).then(() => "기다림")]);
      expect(done).toBe("끝");
    }, undefined, RC);
    await tx(async (c) => {
      await lockNow("QUOTATION_LINE", "num", other)(c);
      expect(await Promise.race([returnCardUse(n, pro, owner).then(() => "끝"), wait(3000).then(() => "기다림")])).toBe("끝");
    }, undefined, RC);
  });
  it("가져오기는 화면처럼 분류 → 업체 → 클라이언트 → 보유 카드 차례로 잠근다. 화면의 등록은 분류를 기다리는 동안 보유 카드를 쥐고 있지 않는다", async (ctx) => {
    expect(LOCK_ORDER.slice(LOCK_ORDER.indexOf("CARD_USED") + 1)).toEqual(["REPORT_CATEGORY1", "REPORT_CATEGORY2", "fone_partners", "fone_client", "fone_card"]);
    if (!up) return ctx.skip();
    const card = (await one<{ num: number }>("SELECT num FROM fone_card WHERE card_num = ?", [T]))!.num;
    await waitsBefore(lockNow("REPORT_CATEGORY1", "cate_num", v.cate1), lockNow("fone_card", "num", card), () => insertCardUses(v, [item], staff));
  });
});

describe("법인카드 등록자 이름은 저장하는 순간의 이름", () => {
  it("등록을 누른 뒤 저장이 기다리는 사이 이름이 바뀌면 내역과 변경 기록에 같은 새 이름이 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    h.me = staff;
    const fd = new FormData();
    const f = { _once: newOnceToken(), gubun: "", neo_subteam: v.neo_subteam, card_gbn: T, event_num: pro, cate1: v.cate1, cate2: v.cate2, used_date: "2026-11-20", used_name: staff.neo_name, used_name_text: "", used_reason: "식대", used_money: "30000", used_remark: "" };
    for (const [k, x] of Object.entries(f)) fd.set(k, String(x));
    let url = "";
    await waitsBefore(
      (c) => exec("UPDATE fone_member SET neo_name = '바뀐이름' WHERE neo_no = ?", [staff.neo_no], c), async () => undefined,
      () => saveCardUse(fd).catch((e: unknown) => { if (!(e instanceof Moved)) throw e; url = decodeURIComponent(e.url); }));
    expect(url).toMatch(/등록했습니다/);
    const c = await one<{ num: number; writer: string }>("SELECT num, writer FROM CARD_USED WHERE writeID = ?", [staff.neo_id]);
    const log = await one<{ actor_name: string }>("SELECT actor_name FROM app_audit_log WHERE kind = 'card' AND target_num = ? AND actor_id = ?", [c!.num, staff.neo_id]);
    expect([c!.writer, log?.actor_name]).toEqual(["바뀐이름", "바뀐이름"]);
  });
});

describe("클라이언트 이름·코드 바꾸기와 그 클라이언트의 프로젝트 저장이 겹칠 때", () => {
  const LATE = /다른 사람이 같은 내용을 고쳤습니다/;
  const told = (p: Promise<unknown>) => p.then(() => "저장", (e: Error) => e.message);
  for (const [what, name, code] of [["이름", `${T}새이름`, CO], ["코드", `${T}고객`, `${CO}2`]] as const) {
    const start = async () => {
      const [seen, p] = [verOf(await getClient(client), CLIENT_VER), (await getProject(pro))!];
      return {
        save: (also?: () => Promise<void>) => told(updateProject(pro, verOf(p, PROJECT_VER), { ...p, project_place: "새 장소" } as never, null, admin, also)),
        rename: (also?: () => Promise<void>) => told(updateClient(client, seen, { name, code }, also)),
      };
    };
    const now = () => one<{ client: string; client_kor: string; project_place: string | null }>("SELECT client, client_kor, project_place FROM fone_project WHERE pro_num = ?", [pro]);
    /** 앞 저장을 확정 직전에 세워 두고 뒤 저장을 시작한다. 뒤 저장이 기다리는지 보고 놓아 준다 */
    const inTurn = async (first: (also: () => Promise<void>) => Promise<string>, second: () => Promise<string>) => {
      let go!: () => void, ready!: () => void;
      const gate = new Promise<void>((r) => (go = r)), at = new Promise<void>((r) => (ready = r));
      const a = first(async () => { ready(); await gate; });
      await at;
      const b = second();
      const waited = await Promise.race([b, wait(400).then(() => "기다림")]);
      go();
      expect(waited).toBe("기다림");
      return [await a, await b];
    };
    /** 이름은 저장이 늘 지금 이름을 적으므로 둘 다 저장된다. 코드는 프로젝트의 칸이라, 늦은 프로젝트 저장은 다시 확인하라고 알린다. 어느 쪽이든 옛 이름·코드로 되돌아가지 않는다 */
    const renamedFirst = async (r: string) => {
      if (what === "이름") expect(r).toBe("저장");
      else expect(r).toMatch(LATE);
      expect(await now()).toEqual({ client: code, client_kor: name, project_place: what === "이름" ? "새 장소" : null });
    };
    it(`${what}: 프로젝트 저장이 먼저면 바꾸기가 기다렸다가 그 프로젝트도 바꾼다`, async (ctx) => {
      if (!up) return ctx.skip();
      const { save, rename } = await start();
      expect(await inTurn(save, () => rename())).toEqual(["저장", "저장"]);
      expect(await now()).toEqual({ client: code, client_kor: name, project_place: "새 장소" });
    });
    it(`${what}: 바꾸기가 먼저면 프로젝트 저장이 기다렸다가 새 것을 본다`, async (ctx) => {
      if (!up) return ctx.skip();
      const { save, rename } = await start();
      const [m, r] = await inTurn(rename, () => save());
      expect(m).toBe("저장");
      await renamedFirst(r);
    });
    it(`${what}: 프로젝트를 쥔 저장과 클라이언트를 쥔 바꾸기가 정확히 엇갈려도 옛 것이 남지 않는다`, async (ctx) => {
      if (!up) return ctx.skip();
      const { save, rename } = await start();
      const card = (await exec("INSERT INTO CARD_USED (event_num, writeID) VALUES (?, ?)", [pro, staff.neo_id])).insertId;
      let r!: Promise<string>, m!: Promise<string>;
      await tx(async (c) => {
        await lockNow("CARD_USED", "num", card)(c); // 프로젝트 저장을 프로젝트 → (법인카드) → 클라이언트 사이에 세운다
        r = save();
        await wait(300);
        m = rename();
        await wait(300);
      }, undefined, RC);
      expect(await m).toBe("저장");
      // 어느 쪽을 되돌릴지는 DB 가 고른다: 바꾸기가 되돌려졌으면 프로젝트 저장이 먼저 된 것이다
      const got = await r;
      if (got !== "저장") await renamedFirst(got);
      else expect(await now()).toEqual({ client: code, client_kor: name, project_place: "새 장소" });
      // 원본 줄을 먼저 잡는 이름 바꾸기만 차례의 예외다(db.ts 의 tx 주석): 이때는 교착을 한 번 다시 한다
      expect(h.warned.filter((w) => w.includes("교착"))).toHaveLength(1);
      h.warned = [];
    });
  }
});
