/**
 * 「마지막으로 고침」(불편-37, repo/lastEdit.ts). 시험 기록은 actor_id 「__t37…」로 적고 끝에 지운다.
 * 전환 기록(app_cutover)을 바꾸는 시험은 트랜잭션 안에서 하고 되돌린다. 로컬 DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { dbUp } from "./dbUp";
import { LastEdit } from "@/components/LastEdit";
import { audit, auditView, ledgerNote, LOST_ACTION, SYSTEM_ACTOR, type AuditKind } from "@/lib/audit";
import { exec, pool, tx } from "@/lib/db";
import { lastEdit } from "@/lib/repo/lastEdit";
import { logApproval } from "@/lib/repo/projects";
import { RESTORE_LOST_MARK } from "@/lib/restoreHold";
import { likeStart } from "./likeStart";

const KIM = { neo_id: "__t37kim", neo_name: "김시험" };
const LEE = { neo_id: "__t37lee", neo_name: "이시험" };
/** 실제 자료에 없는 번호 */
const N = 2100000037;
let up = false;
const clear = () => exec("DELETE FROM app_audit_log WHERE actor_id LIKE ? OR target_num = ? OR pro_num = ?", [likeStart("__t37"), N, N]);
beforeAll(async () => { up = await dbUp(); });
beforeEach(async () => { if (up) await clear(); });
afterAll(async () => {
  if (up) await clear();
  await pool().end();
});
const put = (kind: AuditKind, action: string, who = KIM, num = N, pro = N) => audit(who, { kind, action, num, pro, title: "시험", note: "시험" });

describe("마지막으로 고친 사람과 시각 (로컬 DB)", () => {
  it("기록이 없으면 줄을 보이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await lastEdit("project", N)).toBeNull();
    expect(await LastEdit({ of: "project", num: N })).toBeNull();
  });
  it("가장 나중 것 하나. 열람은 세지 않고, 인쇄에 나오지 않으며 바뀐 값은 없다", async (ctx) => {
    if (!up) return ctx.skip();
    await put("payment", "추가");
    await audit(LEE, { kind: "payment", action: "수정", num: N, pro: N, title: "시험", before: { pay_money: "111" }, after: { pay_money: "222333" } });
    await auditView(KIM, { kind: "payment", num: N, pro: N, title: "시험", note: "인쇄" });
    expect(await lastEdit("payment", N)).toMatchObject({ who: "이시험", what: "페이먼트 수정" });
    const html = renderToStaticMarkup(await LastEdit({ of: "payment", num: N }));
    expect(html).toMatch(/^<p class="last-edit muted noprint" title="[^"]+">마지막 저장: 이시험 · \d{4}\.\d{2}\.\d{2} \d{2}:\d{2} · 페이먼트 수정<\/p>$/);
  });
  it("실행가 화면: 지운 항목도 나오고, 프로젝트·페이먼트 기록과 섞이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await put("line", "추가", KIM, N + 1);
    await put("line", "삭제", LEE, N + 2);
    await put("project", "수정");
    await put("payment", "수정");
    expect(await lastEdit("lines", N)).toMatchObject({ who: "이시험", what: "견적 항목 삭제" });
    expect(await lastEdit("project", N)).toMatchObject({ who: "김시험", what: "프로젝트 수정" });
    await put("card", "삭제", KIM, N + 3);
    expect(await lastEdit("lines", N)).toMatchObject({ who: "김시험", what: "법인카드 사용 삭제" });
  });
  it("회계 원장 대조표 저장은 프로젝트를 고친 것으로 보지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await put("project", "수정");
    for (const note of [ledgerNote(2026), `${ledgerNote(2026)}에서 제외`])
      await audit(LEE, { kind: "project", action: "수정", num: N, pro: N, title: "시험", before: { ledger_sales: 1 }, after: { ledger_sales: 2 }, note });
    expect((await lastEdit("project", N))?.who).toBe("김시험");
  });
  it("캘린더에서 참여 직원만 바꾼 것은 프로젝트를 고친 것으로 보지 않고, 다른 칸도 함께 바뀐 기록은 센다", async (ctx) => {
    if (!up) return ctx.skip();
    await put("project", "수정");
    const by = (before: Record<string, string>, after: Record<string, string>) => audit(LEE, { kind: "project", action: "수정", num: N, pro: N, title: "시험", before, after });
    await by({ members: "" }, { members: "가직원, 나직원" });
    await by({ members: "가직원, 나직원" }, { members: "나직원" });
    expect((await lastEdit("project", N))?.who).toBe("김시험");
    await by({ members: "나직원", place: "가" }, { members: "", place: "나" });
    expect((await lastEdit("project", N))?.who).toBe("이시험");
  });
  it("가져오기 작업이 적은 것은 사람 이름 대신, 기록하지 못한 작업은 종류만", async (ctx) => {
    if (!up) return ctx.skip();
    await put("project", "수정", { neo_id: SYSTEM_ACTOR, neo_name: "시스템" });
    expect((await lastEdit("project", N))?.who).toBe("예전 인트라넷 자료 가져오기");
    await put("project", LOST_ACTION);
    expect(await lastEdit("project", N)).toMatchObject({ who: "김시험", what: "프로젝트" });
  });
  it("되살리기로 사라진 저장은 마지막 저장으로 세지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await put("project", "수정");
    await audit(LEE, { kind: "project", action: "삭제", num: N, pro: N, title: `${RESTORE_LOST_MARK}시험`, note: "시험" });
    expect(await lastEdit("project", N)).toMatchObject({ who: "김시험", what: "프로젝트 수정" });
  });
  it("법인카드 사용을 다른 프로젝트로 옮기면 떠난 프로젝트와 옮겨 간 프로젝트 모두에서 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    await put("line", "수정");
    await audit(LEE, { kind: "card", action: "수정", num: N, pro: N + 1, title: "시험", before: { event_num: N }, after: { event_num: N + 1 } });
    expect(await lastEdit("lines", N)).toMatchObject({ who: "이시험", what: "법인카드 사용 수정" });
    expect(await lastEdit("lines", N + 1)).toMatchObject({ who: "이시험" });
    await put("line", "추가");
    expect((await lastEdit("lines", N))?.who).toBe("김시험"); // 그 뒤의 저장이 이긴다
  });
  it("결재(승인요청·승인·반려·승인취소)와 자동 승인 풀림은 내용을 저장한 것이 아니다", async (ctx) => {
    if (!up) return ctx.skip();
    await put("project", "수정");
    await put("payment", "수정");
    for (const step of ["manager", "leader", "admin", "ceo", "ceoCancel", "reopen"]) await logApproval("project", N, N, step, LEE as never, "");
    for (const step of ["request", "leaderApprove", "leaderReject", "ceoApprove"]) await logApproval("payment", N, N, step, LEE as never, "");
    expect(await lastEdit("project", N)).toMatchObject({ who: "김시험", what: "프로젝트 수정" });
    expect(await lastEdit("payment", N)).toMatchObject({ who: "김시험", what: "페이먼트 수정" });
    await exec("DELETE FROM app_approval_log WHERE actor_id = ?", [LEE.neo_id]);
  });
  it("복사한 프로젝트의 실행가 화면에는 항목을 함께 만든 복사가 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    await put("project", "복사", LEE);
    expect(await lastEdit("lines", N)).toMatchObject({ who: "이시험", what: "프로젝트 복사" });
    await put("project", "수정");
    expect((await lastEdit("lines", N))?.who).toBe("이시험"); // 프로젝트 내용 수정은 실행가 화면의 저장이 아니다
    await put("line", "수정");
    expect(await lastEdit("lines", N)).toMatchObject({ who: "김시험", what: "견적 항목 수정" });
  });
  it("전환을 마쳤으면 그 앞(시험 기간)의 기록은 보이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await put("project", "수정");
    const undo = new Error("되돌리기");
    let seen: unknown[] = [];
    await tx(async (c) => {
      const at = async (status: string, when: string) => {
        await exec(`INSERT INTO app_cutover (id, status, finished_at) VALUES (1, ?, ?) AS n ON DUPLICATE KEY UPDATE status = n.status, finished_at = n.finished_at`, [status, when], c);
        return (await lastEdit("project", N, c))?.who ?? null;
      };
      seen = [await at("done", "2099-01-01"), await at("failed", "2099-01-01"), await at("done", "2020-01-01")];
      throw undo;
    }).catch((e) => { if (e !== undo) throw e; });
    expect(seen).toEqual([null, "김시험", "김시험"]);
  });
});
