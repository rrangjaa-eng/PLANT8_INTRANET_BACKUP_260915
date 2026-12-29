/**
 * 고치는 저장은 그사이 남이 고쳤는지를 적은 값보다 먼저 본다(PR 91 전수 점검 3): 거꾸로면 옛 화면의 값이 틀렸다고만 알려, 남이 고친 것을 모른 채 다시 적는다.
 * 새로 등록하는 저장이 두 번째 전송인지를 먼저 보는 것은 tests/write-actions.test.ts. 로컬 DB에 닿지 않으면 건너뛴다. 모두 거절되는 저장이라 자료는 바뀌지 않는다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) {
    super(`redirect ${url}`);
  }
}
const me = { neo_no: 0, neo_id: "__eo", neo_name: "차례시험", neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "관리팀", neo_auth: 1, neo_mail: null };
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/here" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({ requireUser: async () => me, requireMgmt: async () => me, requireAdminTeam: async () => me, currentUser: async () => me }));

import { dbUp } from "./dbUp";
import { one, pool } from "@/lib/db";
import { savePartner } from "@/app/(app)/partners/actions";
import { saveClient } from "@/app/(app)/clients/actions";
import { saveCard } from "@/app/(app)/cards/master/actions";
import { renameCate1Action, saveCate2 } from "@/app/(app)/settings/categories/actions";
import { isFixedCate1, isFixedCate2 } from "@/lib/cateRules";
import { listCate1, listCate2 } from "@/lib/repo/masters";
import { STALE_SAVE } from "@/lib/ver";

let up = false;
beforeAll(async () => { up = await dbUp(); });
afterAll(async () => { if (up) await pool().end(); });

const say = async (act: (fd: FormData) => Promise<unknown>, o: Record<string, string | number>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(o)) fd.set(k, String(v));
  try {
    await act(fd);
  } catch (e) {
    if (e instanceof Moved) return decodeURIComponent(e.url.replace(/\+/g, " "));
    throw e;
  }
  return "";
};
const first = async (table: string) => Number((await one<{ n: number }>(`SELECT MIN(num) n FROM ${table}`))!.n);
const CASES: [string, (fd: FormData) => Promise<unknown>, () => Promise<number | undefined>, Record<string, string>][] = [
  ["업체", savePartner, () => first("fone_partners"), { company: "", account_no: "계좌아님" }],
  ["클라이언트", saveClient, () => first("fone_client"), { partner_name: "", partner_id: "" }],
  ["보유 법인카드", saveCard, () => first("fone_card"), { card_name: "", card_num: "번호아님" }],
  ["대분류", renameCate1Action, async () => (await listCate1()).find((c) => !isFixedCate1(c.cate_num))?.cate_num, { title: "" }],
  ["소분류", saveCate2, async () => (await listCate2()).find((c) => !isFixedCate2(c.NUM))?.NUM, { title: "", align: "숫자아님" }],
];
describe("고치는 저장이 보는 차례", () => {
  for (const [name, act, pick, bad] of CASES)
    it(`${name}: 옛 화면에서 틀린 값을 보내면 값이 아니라 남이 고친 것부터 알린다. 없어진 것이면 없어졌다고 알린다`, async (ctx) => {
      if (!up) return ctx.skip();
      const num = await pick();
      expect(num).toBeTruthy();
      expect(await say(act, { ...bad, num: num!, _ver: "옛지문" })).toContain(STALE_SAVE);
      expect(await say(act, { ...bad, num: 987654321, _ver: "옛지문" })).toContain("이미 삭제된");
    });
});
