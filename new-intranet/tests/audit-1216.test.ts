/**
 * 결재란 이름 굳히기·손으로 적은 번호·반려 메일 끄기 등의 DB 동작 (로컬 DB). 만든 자료는 끝에 지운다. DB에 닿지 않으면 건너뛴다.
 *  - 결재 기록 없이 승인된 단계의 결재란은 사람 이름을 짐작하지 않고 「예전 인트라넷 승인」이다(2026-12-17 결정)
 *  - 손으로 적은 6자리 번호 프로젝트를 지워도 다음 자동 번호가 뛰지 않는다
 *  - 반려 메일을 꺼 두면 메일 기록(「안 보냄」)도 남기지 않는다
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { reqCut } from "./cutover-req";

import { exec, one } from "@/lib/db";
import { OLD_INTRANET_SIGN, signers } from "@/lib/repo/payments";
import { deleteProject, getProject, issuedMax, projectDeleteSeen, type DeletedProject } from "@/lib/repo/projects";
import { sendRejectMail } from "@/lib/mail";
import { DEFAULTS } from "@/lib/settingsRules";
import { STALE_DELETE } from "@/lib/ver";

let up = false;
let payNum = 0;
let proNum = 0;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
});
afterAll(async () => {
  if (!up) return;
  if (payNum) {
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [payNum]);
  }
  if (proNum) await exec("DELETE FROM fone_project WHERE pro_num = ?", [proNum]);
  await exec("DELETE FROM app_project_code_seq WHERE prefix = '97'");
});

describe("결재 기록 없는 승인의 결재란", () => {
  it("화면은 읽기만 하고, 승인된 단계만 「예전 인트라넷 승인」, 승인 전 단계는 빈칸이다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, pay_money, REQ_MANAGER, REQ_ADMIN, REQ_CEO, PAY_STATUS) VALUES (0, '', '1000', 'Y', 'Y', 'N', 'Y')");
    payNum = r.insertId;
    expect(await signers(payNum, { admin: true, ceo: false })).toEqual({ leader: "", admin: OLD_INTRANET_SIGN, ceo: "" });
    // 팀장 칸도 같은 규칙: 이름 칸이 비면 팀장 결재 칸(REQ_MANAGER_ID)의 사람으로 짐작하지 않고 「예전 인트라넷 승인」
    expect(await signers(payNum, { leader: true, admin: true, ceo: false, leaderName: "" })).toEqual({ leader: OLD_INTRANET_SIGN, admin: OLD_INTRANET_SIGN, ceo: "" });
    expect(await signers(payNum, { leader: true, admin: true, ceo: false, leaderName: " 이팀장 " })).toEqual({ leader: "이팀장", admin: OLD_INTRANET_SIGN, ceo: "" });
  });
  it("가져오기가 결재 칸을 예전 인트라넷 값으로 바꾼 뒤엔 그 앞 결재자 이름을 쓰지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { lastRejectOf } = await import("@/lib/rules");
    const r = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, pay_money, REQ_MANAGER, REQ_ADMIN, REQ_CEO, PAY_STATUS) VALUES (0, '', '1000', 'Y', 'Y', 'N', 'Y')");
    const num = r.insertId;
    try {
      const log = (action: string, name: string, reason: string | null = null) =>
        exec("INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at) VALUES ('payment', ?, 0, ?, '', ?, ?, NOW())", [num, action, name, reason]);
      await log("adminApprove", "관리팀A");
      expect((await signers(num, { admin: true, ceo: false })).admin).toBe("관리팀A");
      // 예전 인트라넷에서 반려 뒤 관리팀 B가 다시 승인 → 가져오기가 「예전 인트라넷에서 바뀜」을 남긴다
      await log("oldIntranet", "예전 인트라넷");
      expect((await signers(num, { admin: true, ceo: false })).admin).toBe(OLD_INTRANET_SIGN);
      // 반려 안내도 그 앞의 반려 사유를 보이지 않는다
      const reject = { action: "adminReject", reason: "옛 사유" };
      expect(lastRejectOf([reject])).toBe(reject);
      expect(lastRejectOf([reject, { action: "oldIntranet", reason: null }])).toBeUndefined();
      expect(lastRejectOf([{ action: "oldIntranet", reason: null }, reject])).toBe(reject);
    } finally {
      await exec("DELETE FROM app_approval_log WHERE target = 'payment' AND target_num = ?", [num]);
      await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [num]);
    }
  });
});

describe("손으로 적은 번호", () => {
  it("6자리 손번호 프로젝트를 지워도 발번 기록에 남지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const before = await issuedMax("97");
    const r = await exec("INSERT INTO fone_project (writeid, project_name, confirm_manager, confirm_kuckjang, confirm_admin, confirm_ceo) VALUES ('__t', '[970915] 손번호', 'N', 'N', 'N', 'N')");
    proNum = r.insertId;
    await deleteProject(proNum);
    proNum = 0;
    expect(await issuedMax("97")).toBe(before);
  });
});

describe("반려 메일 꺼 둠 (⑨)", () => {
  it("꺼 두면 off를 돌려주고 메일 기록을 남기지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    // 설정 표는 건드리지 않고 읽어 둔 설정(캐시)만 꺼 둔 값으로 바꾼다
    globalThis.__plant8Settings = { at: Date.now(), value: { ...DEFAULTS, mailOn: false } };
    try {
      const before = await one<{ n: number }>("SELECT COUNT(*) n FROM app_mail_log");
      const p = { num: 0, pro_num: 0, pay_wirteid: "" } as unknown as Parameters<typeof sendRejectMail>[0];
      expect(await sendRejectMail(p, "leaderReject", "시험", "사유")).toBe("off");
      expect(await one("SELECT COUNT(*) n FROM app_mail_log")).toEqual(before);
    } finally {
      globalThis.__plant8Settings = undefined;
    }
  });
});

describe("지급예정일과 자기 건(관리팀 자기 승인 막은 뒤)", () => {
  it("관리팀은 자기 건을 승인하지 못해도 지급예정일은 적을 수 있다", async () => {
    const { paymentActions, paymentDueEditable } = await import("@/lib/rules");
    const me = { neo_no: 0, neo_id: "__t_adm", neo_name: "관리", neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "", neo_auth: 1, neo_mail: null } as never;
    const p = { num: 1, pay_wirteid: "__t_adm", PAY_STATUS: "Y", REQ_MANAGER: "Y", REQ_ADMIN: "N", REQ_CEO: "N" } as never;
    expect(paymentActions(me, p)).not.toContain("adminApprove");
    expect(paymentDueEditable(me, p)).toBe(true);
  });
});

describe("검토 12-16 반영 (로컬 DB)", () => {
  it("멈춘 전환을 다시 예약했다가 취소하면 다시 멈춤으로 돌아가 저장을 계속 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { cancelCutover, cutoverSeen, getCutover } = await import("@/lib/cutover");
    const saved = await one<Record<string, unknown>>("SELECT * FROM app_cutover WHERE id = 1");
    try {
      await exec("INSERT INTO app_cutover (id, status, message, base_ref) VALUES (1, 'broken', '시험 멈춤', '') AS n ON DUPLICATE KEY UPDATE base_ref = n.base_ref, status = n.status, message = n.message");
      expect(await reqCut({ neo_id: "__t", neo_name: "시험" })).toBeNull();
      expect((await getCutover())?.status).toBe("requested");
      expect(await cancelCutover(cutoverSeen(await getCutover()))).toBeNull();
      expect((await getCutover())?.status).toBe("broken");
      // 멈춤이 아니던 예약은 취소하면 「취소」
      await exec("UPDATE app_cutover SET status = 'failed', message = NULL WHERE id = 1");
      expect(await reqCut({ neo_id: "__t", neo_name: "시험" })).toBeNull();
      expect(await cancelCutover(cutoverSeen(await getCutover()))).toBeNull();
      expect((await getCutover())?.status).toBe("canceled");
    } finally {
      await exec("DELETE FROM app_cutover WHERE id = 1");
      if (saved) {
        const keys = Object.keys(saved);
        await exec(`INSERT INTO app_cutover (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`, keys.map((k) => saved[k] as never));
      }
    }
  });

  it("멈춘 전환을 다시 하다 바꾸기 전에 실패해도 멈춤이 풀리지 않는다(화면 예약·명령줄 모두)", async (ctx) => {
    if (!up) return ctx.skip();
    const { takeCutover, finishCutover, markCutoverRunning, getCutover } = await import("@/lib/cutover");
    const saved = await one<Record<string, unknown>>("SELECT * FROM app_cutover WHERE id = 1");
    try {
      await exec("INSERT INTO app_cutover (id, status, message, base_ref) VALUES (1, 'broken', '시험 멈춤', '') AS n ON DUPLICATE KEY UPDATE base_ref = n.base_ref, status = n.status, message = n.message");
      expect(await reqCut({ neo_id: "__t", neo_name: "시험" })).toBeNull();
      expect(await takeCutover()).not.toBeNull();
      await finishCutover(false, "덤프 없음");
      expect((await getCutover())?.status).toBe("broken");
      // 명령줄로 다시 해도 같다
      await markCutoverRunning();
      await finishCutover(false, "백업 실패");
      expect((await getCutover())?.status).toBe("broken");
      // 멈춘 뒤 화면에서 다시 예약해 둔 것은 명령줄도 예약으로 집는다(sync-job.ts work)
      await exec("UPDATE app_cutover SET status = 'broken', message = '시험 멈춤' WHERE id = 1");
      expect(await reqCut({ neo_id: "__t", neo_name: "시험" })).toBeNull();
      await expect(markCutoverRunning()).rejects.toThrow("예약");
      expect(await takeCutover()).not.toBeNull();
      await finishCutover(false, "백업 실패");
      expect((await getCutover())?.status).toBe("broken");
      // 멈춘 적 없는 예약의 실패는 「실패」
      await exec("UPDATE app_cutover SET status = 'canceled', message = NULL WHERE id = 1");
      expect(await reqCut({ neo_id: "__t", neo_name: "시험" })).toBeNull();
      await takeCutover();
      await finishCutover(false, "덤프 없음");
      expect((await getCutover())?.status).toBe("failed");
    } finally {
      await exec("DELETE FROM app_cutover WHERE id = 1");
      if (saved) {
        const keys = Object.keys(saved);
        await exec(`INSERT INTO app_cutover (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`, keys.map((k) => saved[k] as never));
      }
    }
  });

  it("프로젝트 삭제는 잠근 뒤 규칙을 다시 보고, 예전 번호면 지운 기록을 바로 남긴다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = 999_001;
    // 있는 자료는 건드리지 않는다: 이 번호가 이미 쓰였으면 건너뛴다
    if ((await one("SELECT pro_num FROM fone_project WHERE pro_num = ?", [id])) || (await one("SELECT pro_num FROM app_project_gone WHERE pro_num = ?", [id]))) return ctx.skip();
    await exec("INSERT INTO fone_project (pro_num, project_name, confirm_manager) VALUES (?, '[시험] 삭제 재확인', 'Y')", [id]);
    try {
      await expect(deleteProject(id, { guard: (p) => (p.confirm_manager === "Y" ? "승인요청됨" : null), seen: "" })).rejects.toThrow("승인요청됨");
      expect(await one("SELECT pro_num FROM fone_project WHERE pro_num = ?", [id])).toBeTruthy();
      const seen = (await projectDeleteSeen([(await getProject(id))!])).get(id)!.ver;
      // 화면을 연 뒤 누가 대조표에 적었으면(함께 지워지는 값) 지우지 않는다
      await exec("INSERT INTO app_ledger (pro_num, year, sales, cost, memo, by_id, by_name, updated_at) VALUES (?, 2026, 500, NULL, '', '__t', '시험', '2026-12-28 00:00:00')", [id]);
      await expect(deleteProject(id, { guard: () => null, seen })).rejects.toThrow(STALE_DELETE);
      expect(await one("SELECT pro_num FROM app_ledger WHERE pro_num = ?", [id])).toBeTruthy();
      const now = (await projectDeleteSeen([(await getProject(id))!])).get(id)!.ver;
      let kept: DeletedProject | undefined;
      await deleteProject(id, { guard: () => null, seen: now }, async (_c, b) => void (kept = b));
      // 변경 기록으로 되살릴 수 있게 딸린 값까지 받는다
      expect(kept?.side.ledger).toMatchObject([{ year: 2026, sales: 500 }]);
      expect(await one("SELECT pro_num FROM app_ledger WHERE pro_num = ?", [id])).toBeUndefined();
      expect(await one("SELECT pro_num FROM app_project_gone WHERE pro_num = ?", [id])).toBeTruthy();
    } finally {
      await exec("DELETE FROM app_ledger WHERE pro_num = ?", [id]);
      await exec("DELETE FROM fone_project WHERE pro_num = ?", [id]);
      await exec("DELETE FROM app_project_gone WHERE pro_num = ?", [id]);
    }
  });

  it("그사이 지워진 행사에는 법인카드 사용을 붙이지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { insertCardUses } = await import("@/lib/repo/cards");
    const gone = 999_002;
    if (await one("SELECT pro_num FROM fone_project WHERE pro_num = ?", [gone])) return ctx.skip();
    const before = await one<{ n: number }>("SELECT COUNT(*) n FROM CARD_USED WHERE event_num = ?", [gone]);
    await expect(
      insertCardUses(
        { gubun: "", cate1: 0, cate2: 0, cate1_text: "", cate2_text: "", neo_team: "", neo_subteam: "", card_gbn: "시험", event_num: gone },
        [{ used_date: "2026.12.16", used_name: "시험", reason: "시험", money: 1000, remark: "" }],
        { neo_no: 0, neo_id: "__t", neo_name: "시험", neo_team: "", neo_subteam: "", neo_manager: "", neo_auth: 1, neo_mail: null },
      ),
    ).rejects.toThrow("삭제되었습니다");
    expect((await one<{ n: number }>("SELECT COUNT(*) n FROM CARD_USED WHERE event_num = ?", [gone]))?.n).toBe(before?.n);
  });

  it("전환 때 예전 번호의 세금 식 이전 금액은 남긴다", async () => {
    const { CUTOVER_WIPE } = await import("@/lib/cutover");
    const { nativeSql } = await import("@/lib/origin");
    const w = Object.fromEntries(CUTOVER_WIPE.map((x) => [x.table, x.where ?? ""]));
    // 새 인트라넷에서 만든 페이먼트 것만 지운다(cafe24 이관분은 번호가 1,000,000대여도 남김: 점검)
    // 예전에 결재란 이름을 굳혀 두던 표(app_payment_sign)는 쓰지 않아 목록에서 뺐다(12-17 결정, 표는 따로 지운다)
    expect(w.app_payment_sign).toBeUndefined();
    expect(w.app_payment_calc).toBe(nativeSql("QUOTATION_PAYMENT", "pay_num"));
    expect(w.app_payment_due).toBe("");
  });
});
