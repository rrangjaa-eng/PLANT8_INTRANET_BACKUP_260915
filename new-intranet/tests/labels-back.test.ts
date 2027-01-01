/** 돌아갈 주소(back·next)를 자르지 않기, 변경 기록의 칸 이름·전환 전 기록, 업체 저장 기록·안내 */
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

class Moved extends Error {
  constructor(public url: string) { super(`redirect ${url}`); }
}
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/partners" }), cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  redirect: (u: string) => { throw new Moved(u); },
  unstable_rethrow: (e: unknown) => { if (e instanceof Moved) throw e; },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
const me = { neo_no: 0, neo_id: "__lb_staff", neo_name: "이름표직원", neo_team: "기획실", neo_subteam: "__lb팀", neo_manager: "", neo_auth: 1, neo_mail: null };
vi.mock("@/lib/session", () => ({ requireUser: async () => me }));

import { savePartner } from "@/app/(app)/partners/actions";
import { fieldLabel, isDerived, isTrialRecord, parseDetail, shownDetail, valueLabel } from "@/lib/auditLabels";
import { payAsk } from "@/lib/payAsk";
import { PAYMENT_ACTION_LABEL } from "@/lib/rules";
import { SECTION_KEYS, sectionSave, type SettingsSection } from "@/lib/settingsRules";
import { exec, one, pool, rows } from "@/lib/db";
import { backOf, backTo, FormError, PATH_MAX, str } from "@/lib/form";
import { PAYMENT_HIDDEN } from "@/lib/guards";
import { getPartner, PARTNER_VER } from "@/lib/repo/masters";
import { savePartnerAccount } from "@/lib/repo/accounts";
import { verOf } from "@/lib/ver";
import { dbUp } from "./dbUp";

const form = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

describe("돌아갈 주소는 중간에서 자르지 않는다", () => {
  const long = "/projects?q=" + encodeURIComponent("가".repeat(120)) + "&dir=desc&page=7";
  it("1,000자를 넘어도 끝까지 그대로 돌아간다", () => {
    expect(long.length).toBeGreaterThan(1000);
    expect(backOf(form({ back: long }), "/x")).toBe(long);
    expect(backOf(form({ next: long }), "", "next")).toBe(long);
    expect(backTo(form({ back: long }), "/projects")).toBe(long);
  });
  it("한도를 넘으면 잘린 주소가 아니라 기본 화면으로", () => {
    const over = "/projects?q=" + "a".repeat(PATH_MAX);
    expect(backOf(form({ back: over }), "/projects")).toBe("/projects");
    expect(backTo(form({ back: over }), "/projects")).toBe("/projects");
  });
  it("다른 칸은 길면 앞부분만 쓰지 않고 멈춘다(결정 2026-12-29)", () => expect(() => str(form({ memo: "가".repeat(20) }), "memo", 5)).toThrow(FormError));
});

describe("변경 기록 이름표", () => {
  it("법인카드 칸 이름은 등록 화면과 같다(필수 표시 * 는 이름이 아니다)", () => {
    const card = fs.readFileSync("src/app/(app)/cards/CardItems.tsx", "utf8");
    for (const k of ["used_reason", "used_remark"]) expect(card).toMatch(new RegExp(`data-l="${fieldLabel("card", k)}( \\*)?"><input name="${k}"`));
  });
  it("페이먼트를 읽을 때 함께 오는 칸은 한글 이름이 있거나 화면에서 뺀다", () => {
    for (const k of ["line_nums", "leader_now", "approver_team", "see_team", "project_team", "pro_common", "body_account", "body_amount", "body_reason", "body_lines"])
      expect(isDerived("payment", k) || fieldLabel("payment", k) !== k, k).toBe(true);
    expect(fieldLabel("payment", "pro_team")).toBe("담당 팀");
    expect(isDerived("line", "company_text") && isDerived("line", "remark_text")).toBe(true);
    expect(isDerived("line", "quo_company")).toBe(false);
  });
  it("전환이 끝난 뒤에만, 끝난 때보다 앞선 기록이 시험 기간 기록이다", () => {
    const done = { status: "done", finished_at: "2027-01-04 09:00:00" };
    expect(isTrialRecord("2027-01-04 08:59:59", done)).toBe(true);
    expect(isTrialRecord("2027-01-04 09:00:00", done)).toBe(false);
    expect(isTrialRecord("2026-12-28 09:00:00", { status: "requested", finished_at: null })).toBe(false);
    expect(isTrialRecord("2026-12-28 09:00:00", null)).toBe(false);
  });
  it("업체 목록 열람 기록에는 검색어의 숫자를 가려서 남긴다", () => {
    const page = fs.readFileSync("src/app/(app)/partners/page.tsx", "utf8");
    const audit = fs.readFileSync("src/lib/audit.ts", "utf8");
    // 가리는 곳은 auditView 하나. 화면은 그것으로만 남긴다
    expect(audit.slice(audit.indexOf("export async function auditView"))).toMatch(/^[\s\S]{0,300}const note = maskNumbersIn\(/);
    expect(page).toMatch(/await auditView\(me, \{ kind: "partner", title: "업체 목록"/);
    expect(page).not.toMatch(/\baudit\(/);
  });
  it("볼 수 없는 페이먼트 안내는 결재할 팀·결재한 팀도 말한다", () => expect(PAYMENT_HIDDEN).toMatch(/맡은 프로젝트.*결재할 것·결재한 것/));
});

describe("업체 저장 (로컬 DB)", () => {
  const CO = "__lb업체";
  const RAW = "국민 123456-78-901234 홍길동";
  let up = false;
  const wipe = async () => {
    await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company = ?", [CO]);
    await exec("DELETE FROM fone_partners WHERE company = ?", [CO]);
    await exec("DELETE FROM app_audit_log WHERE actor_id = ?", [me.neo_id]);
  };
  const make = async (raw: string) => Number((await exec("INSERT INTO fone_partners (company, account_number) VALUES (?, ?)", [CO, raw])).insertId);
  const save = async (id: number, acc: { bank: string; account_no: string; holder: string }) => {
    const p = (await getPartner(id))!;
    const e = await savePartner(form({ num: String(id), back: "/partners", _ver: verOf(p, PARTNER_VER), company: CO, ...acc })).catch((x: unknown) => x);
    if (!(e instanceof Moved)) throw e;
    return new URL(e.url, "http://x").searchParams;
  };
  beforeAll(async () => { up = await dbUp(); if (up) await wipe(); });
  afterAll(async () => { if (up) await wipe(); await pool().end(); });

  it("자동으로 나눈 계좌를 값 그대로 확인만 해도 기록이 남고, 이미 확인한 계좌면 남지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const acc = { bank: "KB국민은행", account_no: "123456-78-901234", holder: "홍길동" };
    const id = await make("KB국민은행 123456-78-901234 홍길동");
    await exec("INSERT INTO app_partner_account (partner_num, bank, account_no, holder, raw, sure, note, updated_at) VALUES (?,?,?,?,?,0,'확인 필요','2026-12-28 10:00:00')",
      [id, acc.bank, acc.account_no, acc.holder, "KB국민은행 123456-78-901234 홍길동"]);
    await save(id, acc);
    await save(id, acc);
    const list = await rows<{ detail: string }>("SELECT detail FROM app_audit_log WHERE actor_id = ? AND target_num = ?", [me.neo_id, id]);
    expect(list.length).toBe(1);
    expect(list[0].detail).toContain("자동으로 나눈 예전 계좌를 확인함");
    expect(list[0].detail).not.toContain("123456");
    expect(Number((await one<{ sure: number }>("SELECT sure FROM app_partner_account WHERE partner_num = ?", [id]))?.sure)).toBe(1);
  });
  it("계좌를 비워 저장해도 같은 이름의 다른 확인된 계좌가 있으면 페이먼트를 만들 수 없다고 하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await wipe();
    const id = await make(RAW);
    const none = { bank: "", account_no: "", holder: "" };
    expect((await save(id, none)).get("msg")).toContain("이 업체로는 페이먼트를 만들 수 없습니다");
    const other = await make("");
    await savePartnerAccount(other, { bank: "우리은행", account: "1002-333-444444", holder: "홍길동" });
    const msg = (await save(id, none)).get("msg");
    expect(msg).toContain("같은 업체명의 다른 등록에 있는 계좌는 사용할 수 있습니다");
    expect(msg).not.toContain("만들 수 없습니다");
  });
});

describe("저장된 값을 화면 말로", () => {
  it("직원을 차단한 기록은 「로그인: 허용 → 차단」, 카드 사용 중지는 「사용 여부: 사용 중 → 사용 중지」", () => {
    const show = (kind: string, changes: Record<string, [string, string]>) =>
      Object.entries(parseDetail(shownDetail(JSON.stringify({ changes }))).changes!).map(([k, [a, b]]) => `${fieldLabel(kind, k)}: ${a} → ${b}`);
    expect(show("member", { neo_auth: ["1", "0"] })).toEqual(["로그인: 허용 → 차단"]);
    for (const kind of ["cardMaster", "partner", "category"]) expect(show(kind, { stopped: ["0", "1"] })).toEqual(["사용 여부: 사용 중 → 사용 중지"]);
    expect(show("project", { confirm_kuckjang: ["N", "Y"], common_project: ["team", "common"], po_gbn: ["Y", "N"] })).toEqual(["팀장 승인: 승인 안 됨 → 승인", "공통 프로젝트: 아니요 → 예", "PO 구분: 있음 → 없음"]);
    expect(show("payment", { PAY_STATUS: ["Y", "R"] })).toEqual(["진행 상태: 승인요청 → 반려"]);
  });
  it("칸 이름에 저장 값(1·0)을 풀어 적은 것이 남아 있지 않다", () => {
    for (const [kind, key] of [["member", "neo_auth"], ["card", "stopped"], ["cardMaster", "stopped"], ["partner", "stopped"], ["category", "stopped"]]) expect(fieldLabel(kind, key)).not.toMatch(/[01]/);
  });
  it("모르는 값·다른 칸·메모는 그대로 둔다. 읽을 수 없는 기록도 깨지지 않는다", () => {
    expect([valueLabel("neo_auth", "7"), valueLabel("quo_soo", "1"), valueLabel("neo_auth", ""), valueLabel("confirm_ceo", "Y ")]).toEqual(["7", "1", "", "승인"]);
    expect(JSON.parse(shownDetail(JSON.stringify({ values: { no_biz: "1", quo_day: "0" }, note: "0" }))!)).toEqual({ values: { no_biz: "예", quo_day: "0" }, note: "0" });
    for (const v of [null, "x{", '{"note":"가"}', "[]"]) expect(shownDetail(v)).toBe(v);
  });
});

describe("묻는 글과 저장 단추 이름", () => {
  it("승인요청 취소는 「…페이먼트의 승인요청을 취소하시겠습니까?」", () => {
    expect(payAsk("홍사회(MC)", "1,207,410", PAYMENT_ACTION_LABEL.requestCancel)).toBe("홍사회(MC) 1,207,410원 페이먼트의 승인요청을 취소하시겠습니까?");
    expect(payAsk("예시무대", "1,000", PAYMENT_ACTION_LABEL.leaderApprove)).toBe("예시무대 1,000원 페이먼트를 팀장 승인 하시겠습니까?");
    expect(payAsk("예시무대", "1,000", PAYMENT_ACTION_LABEL.delete)).toBe("예시무대 1,000원 페이먼트를 삭제하시겠습니까?");
    expect(payAsk("예시무대", "1,000", "저장하고 승인요청")).toBe("예시무대 1,000원 페이먼트를 저장하고 승인요청 하시겠습니까?");
  });
  it("시스템 설정의 저장 단추 이름은 묶음마다 다르다", () => {
    const all = (Object.keys(SECTION_KEYS) as SettingsSection[]).map(sectionSave);
    expect(all).toContain("공지 저장");
    expect(new Set(all).size).toBe(all.length);
  });
});
