/**
 * 프로젝트 저장: 잘못된 칸을 한 번에 모두 알리는지, 저장한 뒤 어디로 가는지(등록은 견적서, 수정은 보던 목록).
 * 서버 동작을 그대로 불러 본다. 만든 자료는 끝에 지운다. DB 에 닿지 않으면 그 시험만 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ me: null as unknown }));
class Moved extends Error { constructor(public url: string) { super(`redirect ${url}`); } }
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({ redirect: (u: string) => { throw new Moved(u); }, unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; } }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me, currentUser: async () => who.me, requireAdminTeam: async () => who.me }));

import { dbUp } from "./dbUp";
import { dropClient, makeClient } from "./clientFixture";
import { saveProject } from "@/app/(app)/projects/actions";
import { verOf } from "@/lib/action";
import { DATE_RANGE, endFrom } from "@/lib/dates";
import { exec, one, pool } from "@/lib/db";
import { SCREEN_OKS } from "@/lib/formMatch";
import { ODD_OK } from "@/lib/oddValues";
import { newOnceToken } from "@/lib/onceToken";
import { getProject, PROJECT_VER } from "@/lib/repo/projects";
import type { Member } from "@/lib/roles";

const ID = `__ps${process.pid}`, TEAM = `${ID}팀`;
const me = { neo_no: 0, neo_id: ID, neo_name: "저장관리", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin", neo_auth: 1, neo_mail: null } as Member;
let up = false;
const save = async (v: Record<string, string | string[]>) => {
  const fd = new FormData();
  for (const [k, x] of Object.entries({ _once: newOnceToken(), client: ID, subteam: TEAM, projectname: `${ID} 행사`, start_date: "2026-12-01", po_gbn: "Y", po_number: "PO-1", common_project: "team", ...v })) for (const y of [x].flat()) fd.append(k, y);
  try { await saveProject(fd); return ""; } catch (e) { if (e instanceof Moved) return decodeURIComponent(e.url.replaceAll("+", " ")); throw e; }
};
const mine = async () => Number((await one<{ n: number }>("SELECT COUNT(*) n FROM fone_project WHERE writeid = ?", [ID]))!.n);
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  who.me = me;
  await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?,?,?,?,?,1), (?,?,?,?,?,1)", [ID, "저장관리", "경영관리", "관리팀", "admin", `${ID}s`, "저장직원", "기획실", TEAM, "팀장아님"]);
  await makeClient(ID, "저장고객");
});
afterAll(async () => {
  if (up) {
    for (const t of ["app_invoice_extra", "app_carry"]) await exec(`DELETE x FROM ${t} x JOIN fone_project p ON p.pro_num = x.pro_num WHERE p.writeid = ?`, [ID]).catch(() => undefined);
    await exec("DELETE FROM fone_project WHERE writeid = ?", [ID]);
    await dropClient(ID);
    await exec("DELETE FROM fone_member WHERE neo_id IN (?, ?)", [ID, `${ID}s`]);
    await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [ID]);
  }
  await pool().end();
});

describe("여러 칸이 잘못되면 한 번에 알린다", () => {
  it("등록: 첫 잘못의 글과 모두 몇 곳인지를 알리고 아무것도 저장하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    // 클라이언트, 행사명, 종료일, 사전견적, PO 번호: 다섯
    expect(await save({ client: "", projectname: "", end_date: "2026-11-30", quotation: "만원", po_number: "" })).toContain("클라이언트를 선택해 주세요. (모두 5곳)");
    // 계산서 두 줄: 1번째는 발행일, 2번째는 금액과 발행일. 행사명까지 넷
    expect(await save({ projectname: "", invoice_money: ["1,000", "만원"], invoice_date: ["", ""], invoice_raw: ["", ""], invoice_issuer: ["", ""], invoice_memo: ["", ""] })).toContain("행사명을 입력해 주세요. (모두 4곳)");
    expect(await mine()).toBe(0);
  });
  it("하나만 잘못됐으면 그 글만 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await save({ po_number: "" });
    expect(r).toContain("PO 번호");
    expect(r).not.toContain("모두");
  });
});

describe("저장한 뒤 가는 곳", () => {
  it("등록하면 그 프로젝트의 견적서, 수정하면 보던 목록, 행사의 해가 바뀌면 그 해의 목록", async (ctx) => {
    if (!up) return ctx.skip();
    const made = await save({});
    const id = (await one<{ n: number }>("SELECT pro_num n FROM fone_project WHERE writeid = ?", [ID]))!.n;
    expect(made).toMatch(new RegExp(`^/projects/${id}/quotation\\?msg=프로젝트를 등록했습니다`));
    const edit = async (v: Record<string, string>) => save({ pro_num: String(id), _ver: verOf(await getProject(id), PROJECT_VER), ...v });
    expect(await edit({ back: "/projects?gyear=all&client=저장&page=2", place: "가" })).toMatch(/^\/projects\?gyear=all&client=저장&page=2&msg=/);
    expect(await edit({ place: "나" })).toMatch(/^\/projects\?gyear=2026&msg=/);
    expect(await edit({ back: "/payments", place: "다" })).toMatch(/^\/projects\?msg=/);
    expect(await edit({ back: "/projects?gyear=2026&page=2", start_date: "2027-01-05" })).toMatch(/^\/projects\?gyear=2027&msg=/);
  });
});

it("묻는 창이 채우는 칸은 「고쳐서 다시 보낸 것」으로 보지 않는다", () => expect(SCREEN_OKS).toContain(ODD_OK));

it("종료일 달력은 시작일부터 고를 수 있고, 시작일이 아직 날짜가 아니면 막지 않는다", () => {
  expect(endFrom("2026-12-05")).toEqual({ min: "2026-12-05", max: DATE_RANGE.max });
  for (const v of ["", "0002-12-05", "2026-13-01"]) expect(endFrom(v), v).toEqual(DATE_RANGE);
});
