/**
 * 잠그고 다시 확인과 한 묶음 저장을 지킨다.
 *  - 코드 검사: 고치는 저장 함수는 모두 lockFresh(설정은 checkSeen·대조표는 lockLedger)를 거치고,
 *    잠그기 전에 견주던 checkVer 는 다시 생기지 않는다. 저장하는 칸은 지문 칸 목록에 있거나 다른 칸에서 다시 만드는 칸뿐이다.
 *  - DB 시험: 화면을 연 뒤 다른 사람(또는 가져오기)이 고치면 저장이 막히고 아무것도 바뀌지 않는다.
 *    같은 지문으로 둘이 동시에 저장하면 하나만 된다. 같은 묶음의 뒷일이 실패하면 앞의 저장도 남지 않는다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool } from "@/lib/db";
import { diffRows } from "@/lib/audit";
import { STALE_SAVE, verOf } from "@/lib/ver";
import { CARD_MASTER_VER, CATE1_VER, CATE2_VER, CLIENT_VER, getCard, getCate1, getCate2, getClient, getPartner, insertCard, insertCate1, insertCate2, insertPartner, PARTNER_VER, renameCate1, setCateOff, updateCard, updateCate2, updateClient, updatePartner } from "@/lib/repo/masters";
import { PROJECT_SAVE_COLS, PROJECT_VER } from "@/lib/repo/projects";
import { CARD_VER } from "@/lib/repo/cards";
import { CAL_VER } from "@/lib/repo/calendar";
import { BILL_VER, RESERVE_VER } from "@/lib/repo/reserve";
import { deleteMember, getMemberByNo, insertMember, MEMBER_VER, PROFILE_VER, updateMember } from "@/lib/repo/members";
import { getSettings, readSettingsNow, saveSettings, settingsVer } from "@/lib/settings";
import { SECTION_KEYS } from "@/lib/settingsRules";
import { deleteLedger, getLedger, LEDGER_NEW, ledgerSig, lockLedger, saveLedger } from "@/lib/repo/ledger";
import { tx } from "@/lib/db";
import { likeStart } from "./likeStart";

const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

/** 파일에서 이름이 name 인 함수의 본문(다음 export 앞까지) */
function body(file: string, name: string): string {
  const src = read(file);
  const at = src.search(new RegExp(`export ((async )?function ${name}\\b|const ${name} = )`));
  expect(at, `${file} 에 ${name} 이 없다`).toBeGreaterThanOrEqual(0);
  const next = src.indexOf("\nexport ", at + 10);
  return src.slice(at, next < 0 ? undefined : next);
}
/** 본문 안 「UPDATE 표 SET a=?, b = ? WHERE」 의 칸 이름 */
function setCols(code: string, table: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(new RegExp(`UPDATE ${table} SET ([\\s\\S]*?) WHERE`, "g")))
    for (const c of m[1].matchAll(/(\w+)\s*=\s*\?/g)) out.push(c[1]);
  return out;
}

function filesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? filesUnder(path.join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(dir, e.name)] : [],
  );
}

describe("잠그고 다시 확인 — 코드 검사", () => {
  /** 고치는 저장 함수 → 저장하는 표, 지문 칸, 지문 밖이어도 되는 칸(저장 때 다른 칸에서 다시 만드는 칸) */
  const SAVES = [
    // 프로젝트는 저장 칸을 한 목록(PROJECT_SAVE_COLS: UPDATE_COLS·DATE_COLS)으로 만들어 SET 을 짠다
    { file: "src/lib/repo/projects.ts", fn: "updateProject", table: "fone_project", ver: PROJECT_VER, derived: ["client_kor"], listed: PROJECT_SAVE_COLS },
    { file: "src/lib/repo/cards.ts", fn: "updateCardUse", table: "CARD_USED", ver: CARD_VER, derived: ["cate1_align", "cate2_align", "neo_team", "writer", "event_tit", "event_date"] },
    { file: "src/lib/repo/masters.ts", fn: "updatePartner", table: "fone_partners", ver: PARTNER_VER, derived: [] },
    { file: "src/lib/repo/masters.ts", fn: "updateClient", table: "fone_client", ver: CLIENT_VER, derived: [] },
    { file: "src/lib/repo/members.ts", fn: "updateMember", table: "fone_member", ver: MEMBER_VER, derived: [] },
    // 내 정보(에서 찾음: 이 화면만 지문·트랜잭션이 빠져 있었다)
    { file: "src/lib/repo/members.ts", fn: "saveOwnProfile", table: "fone_member", ver: PROFILE_VER, derived: [] },
    // 보유 법인카드·비용 분류(동시-13·14: 지문이 없거나 바꾸기 전 이름을 잠그기 전에 읽었다)
    { file: "src/lib/repo/masters.ts", fn: "updateCard", table: "fone_card", ver: CARD_MASTER_VER, derived: [] },
    { file: "src/lib/repo/masters.ts", fn: "renameCate1", table: "REPORT_CATEGORY1", ver: CATE1_VER, derived: [] },
    { file: "src/lib/repo/masters.ts", fn: "updateCate2", table: "REPORT_CATEGORY2", ver: CATE2_VER, derived: [] },
    { file: "src/lib/repo/calendar.ts", fn: "updateEvent", table: "app_calendar", ver: [...CAL_VER] as string[], derived: ["updated_at"] },
    { file: "src/lib/repo/reserve.ts", fn: "updateBill", table: "app_reserve_bill", ver: [...BILL_VER] as string[], derived: ["updated_at"] },
    { file: "src/lib/repo/reserve.ts", fn: "updateReserve", table: "app_reserve", ver: [...RESERVE_VER] as string[], derived: ["updated_at"] },
  ];

  it.each(SAVES)("$fn 은 줄을 잠근 뒤 지문을 견주고(lockFresh), 저장하는 칸은 모두 지문 칸이다", ({ file, fn, table, ver, derived, ...x }) => {
    const b = body(file, fn);
    expect(b).toMatch(/lockFresh\(|lockFresh<|checkSeen\(/);
    const listed = "listed" in x ? (x.listed as readonly string[]) : undefined;
    if (listed) expect(b).toMatch(/UPDATE fone_project SET \$\{UPDATE_COLS\.map/);
    const cols = listed ? [...listed] : setCols(b, table);
    expect(cols.length).toBeGreaterThan(0);
    expect(cols.filter((c) => !ver.includes(c) && !derived.includes(c))).toEqual([]);
  });

  it("설정 저장은 설정 잠금 안에서 묶음 지문을 견주고, 대조표 저장·삭제는 lockLedger 를 거친다", () => {
    const s = body("src/lib/settings.ts", "saveSettings");
    expect(s).toMatch(/checkSeen/);
    expect(s).toMatch(/SETTINGS_LOCK/);
    const a = read("src/app/(app)/settings/actions.ts");
    // 설정 화면 저장은 늘 지문을 보낸다(seen 이 null 인 것은 지금 값에서 계산하는 팀 이름 바꾸기뿐)
    expect(a).toMatch(/keys: SECTION_KEYS\[sec\], ver: str\(fd, "_ver"/);
    const l = read("src/app/(app)/ledger/actions.ts");
    expect(l.match(/lockLedger\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
  });

  it("잠그기 전에 견주는 checkVer 는 어디에도 없다", () => {
    const hit = [...filesUnder(path.join(ROOT, "src")), ...filesUnder(path.join(ROOT, "scripts"))]
      .filter((f) => /\bcheckVer\s*[(=]/.test(fs.readFileSync(f, "utf8")))
      .map((f) => path.relative(ROOT, f));
    expect(hit).toEqual([]);
  });

  it("수정 화면은 모두 지문을 ActionForm 의 ver 로 보낸다(지문이 바뀌면 폼을 새로 그려 남이 고친 칸이 새 값으로 선다 — 동시-12)", () => {
    const pages: Record<string, RegExp> = {
      "partners/page.tsx": /ver=\{edit \? verOf\(edit, PARTNER_VER\)/,
      "clients/page.tsx": /ver=\{edit \? verOf\(edit, CLIENT_VER\)/,
      "members/page.tsx": /ver=\{edit \? verOf\(edit, MEMBER_VER\)/,
      "profile/page.tsx": /ver=\{verOf\(me, PROFILE_VER\)\}/,
      "projects/ProjectForm.tsx": /ver=\{p \? verOf\(p, PROJECT_VER\)/,
      "cards/CardForm.tsx": /ver=\{c \? verOf\(c, CARD_VER\)/,
      "payments/request/page.tsx": /ver=\{existing \? verOf\(existing, PAYMENT_VER\)/,
      "cards/master/page.tsx": /ver=\{edit \? verOf\(edit, CARD_MASTER_VER\)/,
      "settings/categories/page.tsx": /ver=\{verOf\(sel, CATE1_VER\)\}[\s\S]*ver=\{verOf\(x, CATE2_VER\)\}/,
      "inbox/calendar.tsx": /ver=\{memberVer\(p\)\}[\s\S]*ver=\{ev \? calVer\(ev\)/,
      "reserve/bill/[id]/page.tsx": /ver=\{billVer\(/,
      "reserve/[id]/page.tsx": /ver=\{reserveVer\(/,
    };
    for (const [p, re] of Object.entries(pages)) expect(read(`src/app/(app)/${p}`), p).toMatch(re);
    // 설정: 저장 폼은 하나도 빠짐없이 지문을 보내고, 지문의 묶음과 보내는 묶음 이름이 같다(한 묶음에 폼이 둘일 수 있다: 회사 로고의 저장과 되돌리기)
    const setPage = read("src/app/(app)/settings/page.tsx");
    const forms = [...setPage.matchAll(/ver=\{settingsVer\(st, SECTION_KEYS\.(\w+)\)\} action=\{saveSettingsAction\}[^>]*>\s*<input type="hidden" name="section" value="(\w+)" \/>/g)];
    expect(forms.length).toBe(setPage.match(/action=\{saveSettingsAction\}/g)?.length);
    for (const [, keys, section] of forms) expect(section).toBe(keys);
    expect([...new Set(forms.map((f) => f[1]))].sort()).toEqual(Object.keys(SECTION_KEYS).sort());
    expect(read("src/app/(app)/ledger/page.tsx")).toMatch(/ledgerSig\(/);
    // 숨은 지문 칸을 직접 그리는 곳은 ActionForm 하나뿐이다(직접 그리면 지문이 바뀌어도 폼이 새로 서지 않는다)
    const raw = filesUnder(path.join(ROOT, "src")).filter((f) => /name="_ver"/.test(fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))).map((f) => path.relative(ROOT, f));
    expect(raw).toEqual(["src/components/ActionForm.tsx"]);
  });
});

/* ───── DB 시험 ───── */

let up = false;
const T = "__t_fresh";
const acc = { bank: "KB국민은행", account: "111-22-333", holder: "티업체" };
const mem = { neo_name: "시험직원", neo_id: `${T}_m`, neo_team: "기획실", neo_subteam: "__t신선팀", neo_manager: "", neo_auth: 1, neo_mail: "" };
const actor = { neo_id: T, neo_name: "시험" };
/** 직원 화면이 보내는 지문 */
const mver = async (no: number) => verOf(await getMemberByNo(no), MEMBER_VER);
let perAuditBefore: string | undefined;

async function cleanup() {
  await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM fone_partners WHERE company LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM fone_client WHERE partner_name LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM fone_card WHERE card_name LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM REPORT_CATEGORY2 WHERE SUBCATE_TIT LIKE ? OR CATE_TIT LIKE ?", [likeStart(T), likeStart(T)]);
  await exec("DELETE FROM REPORT_CATEGORY1 WHERE cate_title LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM app_member_auth WHERE neo_id LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM app_session_cut WHERE neo_id LIKE ?", [likeStart(T)]);
  await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart(T)]);
  await exec("DELETE G FROM app_ledger G JOIN fone_project P ON P.pro_num = G.pro_num WHERE P.project_name = ?", [`${T}대조표`]);
  await exec("DELETE FROM fone_project WHERE project_name = ?", [`${T}대조표`]);
}

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await cleanup();
  perAuditBefore = (await one<{ v: string }>("SELECT v FROM app_setting WHERE k = 'perAudit'"))?.v;
});
afterAll(async () => {
  if (up) {
    await cleanup();
    if (perAuditBefore === undefined) await exec("DELETE FROM app_setting WHERE k = 'perAudit'");
    else await exec("UPDATE app_setting SET v = ? WHERE k = 'perAudit'", [perAuditBefore]);
  }
  await pool().end();
});

const pIn = (company: string, phone = "02-000-0000") => ({ company, contact_name: "담당", contact_phone: phone, contact_hphone: "", account_number: "" });

describe("잠그고 다시 확인 — 화면을 연 뒤 남이 고치면 저장이 막힌다 (로컬 DB)", () => {
  it("업체: 가져오기가 전화번호를 바꾼 뒤 옛 화면으로 저장하면 막히고 아무것도 바뀌지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await insertPartner(pIn(`${T}업체`), acc);
    const seen = verOf(await getPartner(id), PARTNER_VER);
    await exec("UPDATE fone_partners SET contact_phone = '02-111-1111' WHERE num = ?", [id]); // 다른 사람·가져오기
    await expect(updatePartner(id, seen, pIn(`${T}업체`, "02-999-9999"), { ...acc, account: "999" })).rejects.toThrow(STALE_SAVE);
    const now = await getPartner(id);
    expect(now?.contact_phone).toBe("02-111-1111");
    expect(now?.account_number).toContain("111-22-333");
    // 새로 연 화면의 지문이면 저장된다
    await updatePartner(id, verOf(now, PARTNER_VER), pIn(`${T}업체`, "02-999-9999"), acc);
    expect((await getPartner(id))?.contact_phone).toBe("02-999-9999");
    // 빈 지문은 「같음」이 아니다
    await expect(updatePartner(id, "", pIn(`${T}업체`), acc)).rejects.toThrow(STALE_SAVE);
  });

  it("업체: 합치면 100자를 넘는 계좌의 예금주 뒷부분만 남이 바꿔도 막힌다. 변경 기록에도 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const long = { bank: "KB국민은행", account: "111-22-333", holder: "가".repeat(90) + "나" };
    const id = await insertPartner(pIn(`${T}긴계좌`), long);
    const seen = verOf(await getPartner(id), PARTNER_VER);
    let changes: Record<string, unknown> = {};
    await updatePartner(id, seen, pIn(`${T}긴계좌`), { ...long, holder: "가".repeat(90) + "다" }, async (c, r) => { changes = diffRows(r.before, await getPartner(id, c)); });
    expect(Object.keys(changes)).toEqual(["holder"]);
    await expect(updatePartner(id, seen, pIn(`${T}긴계좌`, "02-5"), long)).rejects.toThrow(STALE_SAVE);
  });

  it("바꾸지 않은 칸은 변경 기록에 남지 않는다: 저장 전후를 같은 모습으로 읽는다(보유 법인카드의 사용 중지 등)", async (ctx) => {
    if (!up) return ctx.skip();
    const got: string[][] = [];
    const id = (await insertCard(`${T}기록카드`, `${T}-0909`)).insertId;
    const card = (await getCard(id))!;
    await updateCard(id, verOf(card, CARD_MASTER_VER), `${T}기록카드2`, `${T}-0909`, async (c, r) => { got.push(Object.keys(diffRows(r.before, await getCard(id, c)))); });
    const p = await insertPartner(pIn(`${T}기록업체`), acc);
    await updatePartner(p, verOf(await getPartner(p), PARTNER_VER), { ...pIn(`${T}기록업체`), contact_name: "바꿈" }, acc, async (c, r) => { got.push(Object.keys(diffRows(r.before, await getPartner(p, c)))); });
    expect(got).toEqual([["card_name"], ["contact_name"]]);
  });

  it("소분류 추가·사용 중지의 변경 기록에는 잠근 뒤 읽은 지금 이름이 들어간다", async (ctx) => {
    if (!up) return ctx.skip();
    const c1 = (await insertCate1(`${T}지금이름`)).insertId;
    let parent = "", off = "";
    await insertCate2({ ...(await getCate1(c1))!, cate_title: "옛 이름" }, `${T}기록소`, 1, async (_c, r) => { parent = r.parent; });
    expect(await setCateOff(1, c1, true, "t", async (_c, n) => { off = n; })).toBe(true);
    await setCateOff(1, c1, false, "t");
    expect([parent, off]).toEqual([`${T}지금이름`, `${T}지금이름`]);
    await expect(setCateOff(2, 999999999, true, "t")).rejects.toThrow(/삭제된 분류/);
  });

  it("업체: 같은 화면 지문으로 둘이 동시에 저장하면 하나만 된다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await insertPartner(pIn(`${T}동시`), acc);
    const seen = verOf(await getPartner(id), PARTNER_VER);
    const r = await Promise.allSettled([
      updatePartner(id, seen, pIn(`${T}동시`, "02-1"), acc),
      updatePartner(id, seen, pIn(`${T}동시`, "02-2"), acc),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(r.filter((x) => x.status === "rejected").map((x) => String((x as PromiseRejectedResult).reason?.message))).toEqual([STALE_SAVE]);
  });

  it("클라이언트: 그사이 이름이 바뀌었으면 코드 수정이 막힌다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await exec("INSERT INTO fone_client (partner_name, partner_id) VALUES (?, '__tc1')", [`${T}고객`]);
    const seen = verOf(await getClient(r.insertId), CLIENT_VER);
    await exec("UPDATE fone_client SET partner_name = ? WHERE num = ?", [`${T}고객2`, r.insertId]);
    await expect(updateClient(r.insertId, seen, { name: "__t", code: "__tc2" })).rejects.toThrow(STALE_SAVE);
    expect((await getClient(r.insertId))?.partner_id).toBe("__tc1");
  });

  it("보유 법인카드: 그사이 카드 이름이 바뀌었으면 번호 수정이 막히고 아무것도 바뀌지 않는다 (동시-14)", async (ctx) => {
    if (!up) return ctx.skip();
    const id = (await insertCard(`${T}카드`, `${T}-0001`)).insertId;
    const seen = verOf(await getCard(id), CARD_MASTER_VER);
    await exec("UPDATE fone_card SET card_name = ? WHERE num = ?", [`${T}카드2`, id]);
    await expect(updateCard(id, seen, `${T}카드`, `${T}-0002`)).rejects.toThrow(STALE_SAVE);
    expect(await getCard(id)).toMatchObject({ card_name: `${T}카드2`, card_num: `${T}-0001` });
    const r = await updateCard(id, verOf(await getCard(id), CARD_MASTER_VER), `${T}카드2`, `${T}-0002`);
    expect(r.before.card_num).toBe(`${T}-0001`);
    expect((await getCard(id))?.card_num).toBe(`${T}-0002`);
  });

  it("비용 분류: 대분류·소분류 이름 바꾸기는 잠근 뒤 지문을 견주고, 바꾸기 전 이름도 잠근 행에서 읽는다 (동시-13)", async (ctx) => {
    if (!up) return ctx.skip();
    const c1 = (await insertCate1(`${T}대`)).insertId;
    const seen1 = verOf(await getCate1(c1), CATE1_VER);
    await exec("UPDATE REPORT_CATEGORY1 SET cate_title = ? WHERE cate_num = ?", [`${T}대-남`, c1]);
    await expect(renameCate1(c1, seen1, `${T}대-나`)).rejects.toThrow(STALE_SAVE);
    expect((await getCate1(c1))?.cate_title).toBe(`${T}대-남`);
    const r1 = await renameCate1(c1, verOf(await getCate1(c1), CATE1_VER), `${T}대-나`);
    expect(r1.before.cate_title).toBe(`${T}대-남`); // 옛 이름은 잠근 행에서 — 줄·카드 내역의 옛 이름을 바르게 찾는다
    expect(await renameCate1(c1, verOf(await getCate1(c1), CATE1_VER), `${T}대-나`)).toMatchObject({ same: true });

    const c2 = (await insertCate2((await getCate1(c1))!, `${T}소`, 1)).insertId;
    const seen2 = verOf(await getCate2(c2), CATE2_VER);
    await exec("UPDATE REPORT_CATEGORY2 SET SUBCATE_ALIGN = 9 WHERE NUM = ?", [c2]);
    await expect(updateCate2(c2, c1, seen2, `${T}소-나`, 1)).rejects.toThrow(STALE_SAVE);
    expect((await getCate2(c2))?.SUBCATE_TIT).toBe(`${T}소`);
    const r2 = await updateCate2(c2, c1, verOf(await getCate2(c2), CATE2_VER), `${T}소-나`, 9);
    expect(r2.before.SUBCATE_TIT).toBe(`${T}소`);
    expect((await getCate2(c2))?.SUBCATE_TIT).toBe(`${T}소-나`);
  });

  it("직원: 그사이 팀이 바뀌었으면 수정이 막히고 비밀번호도 바뀌지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { no } = await insertMember(mem, "first-pass-1");
    const seen = verOf(await getMemberByNo(no), MEMBER_VER);
    const hash = (await one<{ pass_hash: string }>("SELECT pass_hash FROM app_member_auth WHERE neo_id = ?", [mem.neo_id]))?.pass_hash;
    await exec("UPDATE fone_member SET neo_subteam = '__t다른팀' WHERE neo_no = ?", [no]);
    await expect(updateMember(no, seen, { ...mem, neo_name: "바꿈" }, { pass: "second-pass-2" })).rejects.toThrow(STALE_SAVE);
    expect((await getMemberByNo(no))?.neo_name).toBe("시험직원");
    expect((await one<{ pass_hash: string }>("SELECT pass_hash FROM app_member_auth WHERE neo_id = ?", [mem.neo_id]))?.pass_hash).toBe(hash);
    await deleteMember(no, await mver(no));
  });

  it("설정: 다른 사람이 같은 묶음을 먼저 저장했으면 막히고, 다른 묶음은 막히지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const keys = SECTION_KEYS.screen;
    const seen = settingsVer(await readSettingsNow(), keys);
    const otherSeen = settingsVer(await readSettingsNow(), SECTION_KEYS.login);
    await saveSettings({ perAudit: 41 }, actor, undefined, { keys, ver: seen }); // 앞 사람
    await expect(saveSettings({ perAudit: 42 }, actor, undefined, { keys, ver: seen })).rejects.toThrow(STALE_SAVE);
    expect((await getSettings()).perAudit).toBe(41);
    // 화면 묶음이 바뀌어도 로그인 묶음 화면 지문은 그대로다
    expect(settingsVer(await readSettingsNow(), SECTION_KEYS.login)).toBe(otherSeen);
    // 묶음 밖 칸은 저장하지 않는다
    await expect(saveSettings({ perAudit: 43 }, actor, undefined, { keys: SECTION_KEYS.login, ver: otherSeen })).rejects.toThrow("묶음 밖");
  });

  it("대조표: 화면이 본 값과 지금 값이 다르면 멈추고, 아직 입력하지 않은 줄은 그 표시(LEDGER_NEW)로 본다", async (ctx) => {
    if (!up) return ctx.skip();
    // 없는 프로젝트의 대조표 줄은 잠글 수도 넣을 수도 없다
    await expect(tx((c) => lockLedger(2098, 987654321, LEDGER_NEW, "[시험]", c))).rejects.toThrow("이미 삭제되었을 수 있습니다");
    const pro = Number((await exec("INSERT INTO fone_project (project_name) VALUES (?)", [`${T}대조표`])).insertId);
    ctx.onTestFinished(async () => {
      await deleteLedger(2098, pro);
      await exec("DELETE FROM fone_project WHERE pro_num = ?", [pro]);
    });
    expect(ledgerSig(undefined)).toBe(LEDGER_NEW);
    await expect(tx((c) => lockLedger(2098, pro, LEDGER_NEW, "[시험]", c))).resolves.toEqual({ before: undefined, title: `${T}대조표`, own: false });
    // 지문이 빠진 요청은 「아직 입력 전」이 아니다
    await expect(tx((c) => lockLedger(2098, pro, "", "[시험]", c))).rejects.toThrow();
    await saveLedger(2098, pro, { sales: 100, cost: 50, memo: "a|b" }, { ...mem, neo_no: 0, neo_id: T, neo_mail: null });
    const was = ledgerSig(await getLedger(2098, pro));
    // 메모에 | 가 있어도 다른 값과 지문이 겹치지 않는다
    expect(ledgerSig({ sales: 100, cost: 50, memo: "a|b" })).not.toBe(ledgerSig({ sales: 100, cost: null, memo: "50|a|b" }));
    await exec("UPDATE app_ledger SET memo = '남이 고침' WHERE year = 2098 AND pro_num = ?", [pro]);
    await expect(tx((c) => lockLedger(2098, pro, was, "[시험]", c))).rejects.toThrow(STALE_SAVE);
    await expect(tx((c) => lockLedger(2098, pro, LEDGER_NEW, "[시험]", c))).rejects.toThrow(STALE_SAVE);
  });
});

describe("한 묶음 저장 — 뒷일이 실패하면 앞의 저장도 남지 않는다 (로컬 DB)", () => {
  const boom = async () => {
    throw new Error("변경 기록 실패");
  };

  it("새 업체: 변경 기록이 실패하면 업체도 계좌도 생기지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await expect(insertPartner(pIn(`${T}실패`), acc, boom)).rejects.toThrow("변경 기록 실패");
    expect(await one("SELECT num FROM fone_partners WHERE company = ?", [`${T}실패`])).toBeUndefined();
  });

  it("업체 수정: 변경 기록이 실패하면 업체·계좌 모두 그대로", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await insertPartner(pIn(`${T}되돌림`), acc);
    const seen = verOf(await getPartner(id), PARTNER_VER);
    await expect(updatePartner(id, seen, pIn(`${T}되돌림`, "02-777"), { ...acc, account: "777-77" }, boom)).rejects.toThrow("변경 기록 실패");
    const p = await getPartner(id);
    expect(p?.contact_phone).toBe("02-000-0000");
    expect((await one<{ account_no: string }>("SELECT account_no FROM app_partner_account WHERE partner_num = ?", [id]))?.account_no).toBe("111-22-333");
  });

  it("직원 수정+비밀번호: 변경 기록이 실패하면 이름도 비밀번호도 그대로", async (ctx) => {
    if (!up) return ctx.skip();
    const m2 = { ...mem, neo_id: `${T}_m2` };
    const { no } = await insertMember(m2, "first-pass-1");
    const hash = (await one<{ pass_hash: string }>("SELECT pass_hash FROM app_member_auth WHERE neo_id = ?", [m2.neo_id]))?.pass_hash;
    const seen = verOf(await getMemberByNo(no), MEMBER_VER);
    await expect(updateMember(no, seen, { ...m2, neo_name: "바꿈" }, { pass: "second-pass-2", alsoDo: boom })).rejects.toThrow("변경 기록 실패");
    expect((await getMemberByNo(no))?.neo_name).toBe("시험직원");
    expect((await one<{ pass_hash: string }>("SELECT pass_hash FROM app_member_auth WHERE neo_id = ?", [m2.neo_id]))?.pass_hash).toBe(hash);
    await deleteMember(no, await mver(no));
  });

  it("직원 삭제: 변경 기록이 실패하면 직원·비밀번호가 남는다. 성공하면 셋 다 지워진다", async (ctx) => {
    if (!up) return ctx.skip();
    const m3 = { ...mem, neo_id: `${T}_m3` };
    const { no } = await insertMember(m3, "first-pass-1");
    await expect(deleteMember(no, await mver(no), boom)).rejects.toThrow("변경 기록 실패");
    expect(await getMemberByNo(no)).toBeTruthy();
    expect(await one("SELECT neo_id FROM app_member_auth WHERE neo_id = ?", [m3.neo_id])).toBeTruthy();
    expect((await deleteMember(no, await mver(no)))?.neo_id).toBe(m3.neo_id);
    expect(await getMemberByNo(no)).toBeUndefined();
    expect(await one("SELECT neo_id FROM app_member_auth WHERE neo_id = ?", [m3.neo_id])).toBeUndefined();
    expect(await deleteMember(no, "")).toBeNull();
  });
});
