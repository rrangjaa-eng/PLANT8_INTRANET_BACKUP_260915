/**
 * 변경 기록만 보고 무엇이 바뀌고 지워졌는지 알 수 있는가(저장 화면의 동작을 그대로 부른다).
 *   - 기록에 적는 이름·메모는 저장하는 순간의 것이다(저장을 누른 뒤 잠금을 기다리는 사이 바뀐 것이 남지 않게)
 *   - 함께 지워진 것(계산서의 PO별 리저브, 이월로 지워진 「이월 안 함」)의 값이 남는다
 *   - 딸린 프로젝트의 「이 프로젝트 기록만」에 나온다. 다른 프로젝트로 옮긴 것은 떠난 프로젝트에서도
 * 로컬 DB 에 닿지 않으면 건너뛴다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) { super(`redirect ${url}`); }
}
const { me } = vi.hoisted(() => ({ me: { neo_no: 0, neo_id: "__t_rec", neo_name: "처음이름", neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "", neo_auth: 1, neo_mail: null } }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/projects" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", async () => {
  const { noteActing } = await import("@/lib/once");
  const who = async () => { const m = { ...me }; noteActing(m as never); return m; };
  return { requireUser: who, requireAdminTeam: who };
});

import { addLineRow } from "@/app/(app)/projects/lineActions";
import { carryDecide } from "@/app/(app)/projects/carryActions";
import { editBill, removeBill, removeReserve, saveBill, saveReserve } from "@/app/(app)/reserve/actions";
import { unlockLoginAction } from "@/app/(app)/members/actions";
import { audit, listAudit } from "@/lib/audit";
import { fieldLabel, parseDetail, type AuditDetail } from "@/lib/auditLabels";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { getCate1, getCate2 } from "@/lib/repo/masters";
import { billDeleteVer, billTargetVer, billVer, getBill, listReserves, reserveVer } from "@/lib/repo/reserve";
import { getCarry, setCarry, setKept } from "@/lib/repo/carry";
import { carrySeen } from "@/lib/carryRules";
import { newOnceToken } from "@/lib/onceToken";
import { readSettingsNow, saveSettings } from "@/lib/settings";
import { applySchema } from "@/lib/schema";
import { NATIVE_ID_START } from "@/lib/paymentTables";
import { dbUp } from "./dbUp";
import { dropClient, makeClient } from "./clientFixture";

const form = (o: Record<string, string | number>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, String(v)); return f; };
/** 이월 단추: 화면이 본 해와 이월 상태를 함께 보낸다 */
const press = async (carry_act: string, from_year: number) => go(carryDecide(form({ pro_num: pro, carry_act, from_year, _carry_seen: carrySeen(await getCarry(pro)) })));
/** 저장 동작을 부르고 옮겨 간 화면의 안내를 돌려준다 */
const go = async (p: Promise<unknown>) => {
  const e = await p.catch((x: unknown) => x);
  if (!(e instanceof Moved)) throw e;
  const u = new URL(e.url, "http://x");
  expect(u.searchParams.get("error")).toBeNull();
  return { path: u.pathname, msg: u.searchParams.get("msg") ?? "" };
};
type Rec = { action: string; title: string; pro_num: number | null; target_num: number; actor_name: string; d: AuditDetail };
const records = async (kind: string): Promise<Rec[]> =>
  (await rows<Rec & { detail: string }>("SELECT * FROM app_audit_log WHERE actor_id = ? AND kind = ? ORDER BY id", [me.neo_id, kind])).map((r) => ({ ...r, d: parseDetail(r.detail) }));

const CODE = "__t_rec_c";
const LOCKED = "__t_rec_lock";
let up = false;
let wasOn = false;
let client = 0;
let pro = 0;
let [proA, proB] = [0, 0];
const clean = async () => {
  await exec("DELETE FROM app_reserve WHERE by_id = ?", [me.neo_id]);
  await exec("DELETE FROM app_reserve_bill WHERE by_id = ?", [me.neo_id]);
  await exec("DELETE L FROM QUOTATION_LINE L JOIN fone_project P ON P.pro_num = L.pro_num WHERE P.writeid = ?", [me.neo_id]);
  await exec("DELETE C FROM app_project_carry C JOIN fone_project P ON P.pro_num = C.pro_num WHERE P.writeid = ?", [me.neo_id]);
  await exec("DELETE FROM fone_project WHERE writeid = ?", [me.neo_id]);
  await exec("DELETE FROM app_approval_log WHERE actor_id = ?", [me.neo_id]);
  await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [me.neo_id]);
  for (const t of ["fone_member", "app_member_auth", "app_session_cut"]) await exec(`DELETE FROM ${t} WHERE neo_id IN (?)`, [[me.neo_id, LOCKED]]);
};
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await clean();
  wasOn = (await readSettingsNow()).reserveOn;
  await saveSettings({ reserveOn: true }, me, undefined, null);
  await makeClient(CODE, "__시험기록클라이언트");
  client = Number((await one<{ num: number }>("SELECT num FROM fone_client WHERE partner_id = ?", [CODE]))?.num);
  // 예전 인트라넷에서 넘어온 프로젝트 둘. 읽기만 한다
  [proA, proB] = (await rows<{ pro_num: number }>(`SELECT pro_num FROM fone_project WHERE pro_num < ${NATIVE_ID_START} ORDER BY pro_num LIMIT 2`)).map((x) => Number(x.pro_num));
});
beforeEach(async () => {
  if (!up) return;
  await clean();
  me.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '관리팀', '관리팀', '', 1)", [me.neo_id, me.neo_name])).insertId;
  pro = (await exec("INSERT INTO fone_project (writeid, project_name, subteam, project_date, project_edate, confirm_admin, confirm_ceo) VALUES (?, '__t기록', '관리팀', '2026.12.01', '2026-12-01', 'Y', 'Y')", [me.neo_id])).insertId;
});
afterAll(async () => {
  if (up) {
    await saveSettings({ reserveOn: wasOn }, me, undefined, null);
    await clean();
    await dropClient(CODE);
  }
  await pool().end();
});

describe("기록은 저장하는 순간의 이름과 상태로 남는다", () => {
  /** 승인이 끝난 프로젝트에 조정 항목을 넣는 저장이 프로젝트 줄을 기다리는 사이 before 를 하고 저장을 잇는다 */
  const addWhile = async (before: (c: Parameters<Parameters<typeof tx>[0]>[0]) => Promise<unknown>) => {
    const cate = (await one<{ n: number }>("SELECT cate_num n FROM REPORT_CATEGORY1 WHERE cate_num NOT IN (SELECT cate_id FROM app_cate_off WHERE level = 1) ORDER BY cate_num LIMIT 1"))!.n;
    let run!: ReturnType<typeof addLineRow>;
    await tx(async (c) => {
      await one("SELECT 1 FROM fone_project WHERE pro_num = ? FOR UPDATE", [pro], c);
      run = addLineRow({ pro_num: pro, once: newOnceToken(), cate1: String(cate), cate1_text: "시험", cate2_text: "시험", price: "1000", qty: "1", days: "1", execute: "-500", company: "", remark: "시험 사유", adjust: "Y" });
      await new Promise((r) => setTimeout(r, 400));
      await before(c);
    });
    expect(await run).toMatchObject({ ok: true });
    return (await records("line"))[0];
  };
  it("승인이 끝난 채면 메모가 남고, 그사이 승인이 취소됐으면 「승인이 끝난 프로젝트」라고 적지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect((await addWhile(async () => undefined)).d.note).toContain("승인이 끝난 프로젝트");
    await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [me.neo_id]);
    const r = await addWhile((c) => exec("UPDATE fone_project SET confirm_admin = 'N', confirm_ceo = 'N' WHERE pro_num = ?", [pro], c));
    expect(r.action).toBe("추가");
    expect(r.d.note).toBeUndefined();
  });
  it("저장을 누른 뒤 이름이 바뀌었으면 바뀐 이름으로 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("UPDATE fone_member SET neo_name = '바뀐이름' WHERE neo_no = ?", [me.neo_no]);
    expect((await addWhile(async () => undefined)).actor_name).toBe("바뀐이름");
    await press("keep", 2026);
    expect((await one<{ by_name: string }>("SELECT by_name FROM app_project_carry WHERE pro_num = ?", [pro]))?.by_name).toBe("바뀐이름");
  });
});

describe("리저브 기록", () => {
  const bill = { client_num: () => client, issue_date: "2026-12-01", total: 10_000, bill_memo: "계산서메모" };
  const make = async () => {
    const { path: at } = await go(saveBill(form({ _once: newOnceToken(), ...bill, client_num: client, moved_from: proA, po_no: "PO-1", amount: 6000, from_pro_num: proB, memo: "첫 메모" })));
    const id = Number(at.split("/").pop());
    await go(saveReserve(form({ _once: newOnceToken(), _ver: billTargetVer((await getBill(id))!), bill_id: id, po_no: "PO-2", amount: 4000, from_pro_num: proA, memo: "둘째 메모" })));
    return id;
  };
  it("계산서를 지우면 함께 지운 PO별 리저브가 한 건씩, 계산서에는 이관 원본 프로젝트가 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await make();
    await go(removeBill(form({ id, _ver: billDeleteVer((await getBill(id))!, await listReserves({ bill: id })) })));
    const gone = (await records("reserve")).filter((r) => r.action === "삭제");
    expect(gone.find((r) => r.title === "리저브 계산서")).toMatchObject({ pro_num: proA, d: { values: { client_num: String(client), total: "10000", moved_from: String(proA), memo: "계산서메모" } } });
    expect(gone.find((r) => r.title.endsWith("PO-1"))).toMatchObject({ pro_num: proB, d: { values: { bill_id: String(id), amount: "6000", from_pro_num: String(proB), memo: "첫 메모" } } });
    expect(gone.find((r) => r.title.endsWith("PO-2"))).toMatchObject({ pro_num: proA, d: { values: { amount: "4000", memo: "둘째 메모" } } });
  });
  it("등록·수정·삭제가 딸린 프로젝트의 기록에 나오고, 프로젝트를 바꾸면 떠난 쪽에서도 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await make();
    const mine = async (p: number) => (await listAudit({ kind: "reserve", actor: me.neo_id, pro: p }, 0, 50)).list.map((r) => `${r.action} ${r.title}`);
    expect(await mine(proA)).toEqual(["추가 PO별 리저브 PO-2", "추가 리저브 계산서"]);
    expect(await mine(proB)).toEqual(["추가 PO별 리저브 PO-1"]);
    await go(editBill(form({ ...bill, client_num: client, id, _ver: billVer((await getBill(id))!), moved_from: proB })));
    expect((await mine(proA))[0]).toBe("수정 리저브 계산서");
    expect((await mine(proB))[0]).toBe("수정 리저브 계산서");
    const two = (await listReserves({ bill: id })).find((r) => r.po_no === "PO-2")!;
    await go(saveReserve(form({ id: two.id, bill_id: id, _ver: reserveVer(two), po_no: "PO-2", amount: 4000, from_pro_num: "", memo: "" })));
    expect((await mine(proA))[0]).toBe("수정 PO별 리저브 PO-2");
    const first = (await listReserves({ bill: id })).find((r) => r.po_no === "PO-1")!;
    await go(removeReserve(form({ id: first.id, _ver: reserveVer(first) })));
    expect((await mine(proB))[0]).toBe("삭제 PO별 리저브 PO-1");
  });
});

describe("다른 프로젝트로 옮긴 법인카드 사용", () => {
  it("떠난 프로젝트의 「이 프로젝트 기록만」에도 나오고, 번호가 비슷한 다른 프로젝트에는 나오지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const [a, b] = [2100000041, 2100000042];
    await audit(me, { kind: "card", action: "수정", num: 1, pro: b, title: "시험", before: { event_num: a }, after: { event_num: b } });
    const n = async (p: number) => (await listAudit({ actor: me.neo_id, pro: p }, 0, 10)).total;
    expect([await n(a), await n(b), await n(210000004)]).toEqual([1, 1, 0]);
  });
});

describe("이월", () => {
  it("이월을 확정하거나 되돌리면 지워진 「이월 안 함」이 기록에 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    // 지금 속한 해의 「이월 안 함」은 이월 단추로 지워지지 않는다(tests/carry-decide.test.ts). 앞 해의 것은 함께 지워진다
    const kept = async () => { await setCarry(pro, 2027, me as never); await setKept(pro, 2026, me as never); };
    await kept();
    await press("carry", 2027);
    expect((await records("project")).at(-1)?.d.changes).toEqual({ carry_year: ["2027", "2028"], kept_year: ["2026", ""] });
    await kept();
    await press("undo", 2027);
    expect((await records("project")).at(-1)?.d.changes).toEqual({ carry_year: ["2027", ""], kept_year: ["2026", ""] });
    await press("keep", 2026);
    await press("unkeep", 2026);
    expect((await records("project")).slice(-2).map((r) => r.d.changes)).toEqual([{ kept_year: ["", "2026"] }, { kept_year: ["2026", ""] }]);
  });
});

describe("로그인 잠금 풀기 안내", () => {
  const unlock = async (auth: number) => {
    const no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, '잠긴이', '기획실', '__t', '', ?)", [LOCKED, auth])).insertId;
    await exec("INSERT INTO app_member_auth (neo_id, pass_hash, updated_at, fail_count, locked_at) VALUES (?, 'x', '2026-12-28 10:00:00', 5, '2026-12-28 10:00:00')", [LOCKED]);
    return (await go(unlockLoginAction(form({ neo_no: no, _ver: "2026-12-28 10:00:00" })))).msg;
  };
  it("허용된 계정은 다시 로그인할 수 있다고, 차단된 계정은 허용으로 바꿔야 한다고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await unlock(1)).toContain("현재 비밀번호로 다시 로그인할 수 있습니다");
    for (const t of ["fone_member", "app_member_auth"]) await exec(`DELETE FROM ${t} WHERE neo_id = ?`, [LOCKED]);
    const msg = await unlock(0);
    expect(msg).toContain("「허용」으로 바꿔야 로그인할 수 있습니다");
    expect(msg).not.toContain("다시 로그인할 수 있습니다");
  });
});

describe("기록 칸 이름표와 글", () => {
  it("분류 삭제·이월·리저브 기록에 적는 칸은 모두 한글 이름이 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const c1 = await getCate1((await one<{ n: number }>("SELECT cate_num n FROM REPORT_CATEGORY1 LIMIT 1"))!.n);
    const c2 = await getCate2((await one<{ n: number }>("SELECT NUM n FROM REPORT_CATEGORY2 LIMIT 1"))!.n);
    const keys: [string, string][] = [...Object.keys({ ...c1, ...c2 }).map((k): [string, string] => ["category", k]), ["project", "carry_year"], ["project", "kept_year"], ["project", "start_time"], ["project", "end_time"], ["project", "members"],
      ...["client_num", "client", "issue_date", "total", "memo", "moved_from", "bill_id", "po_no", "amount", "from_pro_num"].map((k): [string, string] => ["reserve", k]),
      ...["kind", "title", "start_date", "end_date", "start_time", "end_time", "pro_num", "project", "members", "memo", "team", "by_name"].map((k): [string, string] => ["calendar", k])];
    expect(keys.filter(([kind, k]) => !/[가-힣]/.test(fieldLabel(kind, k)))).toEqual([]);
  });
  it("리저브 기록은 모두 딸린 프로젝트 번호를 넘긴다", () => {
    const calls = fs.readFileSync("src/app/(app)/reserve/actions.ts", "utf8").split("\n").filter((l) => /\baudit\(/.test(l));
    expect(calls.length).toBeGreaterThan(7);
    expect(calls.filter((l) => !/\bpro: /.test(l))).toEqual([]);
  });
  it("대조표 제외 확인 창은 함께 지워지는 비용 메모도 말한다", () =>
    expect(fs.readFileSync("src/app/(app)/ledger/page.tsx", "utf8")).toContain("금액과 비용 메모가 삭제되고"));
  it("src 의 글이 가리키는 deploy·scripts·docs·sql 파일은 실제로 있다", () => {
    const files = (fs.readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f)).map((f) => path.join("src", f));
    const bad = files.flatMap((f) =>
      [...fs.readFileSync(f, "utf8").matchAll(/(?<![\w/.-])(?:deploy|scripts|docs|sql)\/[\w./-]+\.(?:sh|ts|md|json|sql|yaml)\b/g)].map((m) => m[0]).filter((p) => !fs.existsSync(p)).map((p) => `${f}: ${p}`));
    expect(bad).toEqual([]);
  });
});
