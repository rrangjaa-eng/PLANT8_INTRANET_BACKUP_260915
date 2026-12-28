/**
 * 옛 화면에서 누른 삭제가 다른 직원이 방금 고친 내용을 지우지 않는다.
 *  - 코드 검사: 삭제 단추(action={remove…})는 모두 지문을 보내고, 삭제 동작은 모두 지문을 견준다. 새 삭제 단추를 더해도 여기서 걸린다.
 *  - DB 시험: 목록이 보낸 지문과 잠근 행의 지문이 같은 모양인가(같으면 지워지고, 고쳐졌으면 남는가).
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one } from "@/lib/db";
import { checkDelete } from "@/lib/fresh";
import { STALE_DELETE, verOf } from "@/lib/ver";
import { CARD_VER, cardVersForProject, deleteCardUse, getCardUse } from "@/lib/repo/cards";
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
  it("프로젝트: 목록이 보낸 지문으로 지울 수 있고, 그사이 견적 항목이 늘면 남는다", async (ctx) => {
    if (!up) return ctx.skip();
    const all = { neo_id: "zq", neo_auth: 9, neo_team: "경영관리", neo_subteam: "경영관리" } as unknown as Member;
    const seen = async () => {
      const r = (await listProjects({ search: NAME } as never, all, 0, 50) as unknown as { list: { pro_num: number }[] }).list.find((x) => x.pro_num === pro);
      return verOf(r, PROJECT_DELETE_VER);
    };
    const old = await seen();
    expect(old).not.toBe("");
    const guard = (sent: string) => (now: object, n: { lines: number }) => (checkDelete(sent, { ...now, line_n: n.lines }, PROJECT_DELETE_VER), null);
    await exec("INSERT INTO QUOTATION_LINE (pro_num, quo_company) VALUES (?, '시험')", [pro]);
    await expect(deleteProject(pro, guard(old))).rejects.toThrow(STALE_DELETE);
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM QUOTATION_LINE WHERE pro_num = ?", [pro]))?.n).toBe(1);
    await deleteProject(pro, guard(await seen()));
    expect(await getProject(pro)).toBeUndefined();
  });
});
