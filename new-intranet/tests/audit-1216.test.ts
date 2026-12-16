/**
 * 12-16 점검 항목의 DB 동작 (로컬 DB). 만든 자료는 끝에 지운다. DB에 닿지 않으면 건너뛴다.
 *  - B-10: 페이먼트 화면(결재란 이름 읽기)은 DB에 쓰지 않고, 굳히는 일은 가져오기 뒤(fixImportedSigns)에 한다
 *  - B-14: 손으로 적은 6자리 번호 프로젝트를 지워도 다음 자동 번호가 뛰지 않는다
 *  - ⑨: 반려 메일을 꺼 두면 메일 기록(「안 보냄」)도 남기지 않는다
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");

import { exec, one } from "@/lib/db";
import { fixImportedSigns, signers } from "@/lib/repo/payments";
import { deleteProject, issuedMax } from "@/lib/repo/projects";
import { sendRejectMail } from "@/lib/mail";
import { DEFAULTS } from "@/lib/settingsRules";

let up = false;
let payNum = 0;
let proNum = 0;
beforeAll(async () => {
  try {
    await one("SELECT 1");
    up = true;
  } catch {
    up = false;
  }
});
afterAll(async () => {
  if (!up) return;
  if (payNum) {
    await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [payNum]);
    await exec("DELETE FROM app_payment_sign WHERE pay_num = ?", [payNum]);
  }
  if (proNum) await exec("DELETE FROM fone_project WHERE pro_num = ?", [proNum]);
  await exec("DELETE FROM app_project_code_seq WHERE prefix = '97'");
});

describe("결재란 이름 굳히기 (B-10)", () => {
  it("화면은 읽기만 하고, 가져오기 뒤에 결재 기록 없는 승인 건만 굳힌다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, pay_money, REQ_MANAGER, REQ_ADMIN, REQ_CEO, PAY_STATUS) VALUES (0, '', '1000', 'Y', 'Y', 'N', 'Y')");
    payNum = r.insertId;
    const shown = await signers(payNum, { admin: true, ceo: false });
    expect(typeof shown.admin).toBe("string");
    expect(await one("SELECT pay_num FROM app_payment_sign WHERE pay_num = ?", [payNum])).toBeUndefined();
    expect(await fixImportedSigns()).toBeGreaterThan(0);
    const row = await one<{ admin_name: string; ceo_name: string }>("SELECT admin_name, ceo_name FROM app_payment_sign WHERE pay_num = ?", [payNum]);
    expect(row).toEqual({ admin_name: shown.admin, ceo_name: "" });
    // 두 번째에는 이미 굳힌 건을 건드리지 않는다
    expect(await one("SELECT COUNT(*) n FROM app_payment_sign WHERE pay_num = ?", [payNum])).toEqual({ n: 1 });
  });
});

describe("손으로 적은 번호 (B-14)", () => {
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

describe("지급예정일과 자기 건 (B-01 뒤)", () => {
  it("관리팀은 자기 건을 승인하지 못해도 지급예정일은 적을 수 있다", async () => {
    const { dueEditable } = await import("@/lib/repo/payments");
    const { paymentActions } = await import("@/lib/rules");
    const me = { neo_no: 0, neo_id: "__t_adm", neo_name: "관리", neo_team: "관리팀", neo_subteam: "관리팀", neo_manager: "", neo_auth: 1, neo_mail: null } as never;
    const p = { num: 1, pay_wirteid: "__t_adm", PAY_STATUS: "Y", REQ_MANAGER: "Y", REQ_ADMIN: "N", REQ_CEO: "N" } as never;
    expect(paymentActions(me, p)).not.toContain("adminApprove");
    expect(dueEditable(me, p)).toBe(true);
  });
});

describe("검토 12-16 반영 (로컬 DB)", () => {
  it("멈춘 전환을 다시 예약했다가 취소하면 다시 멈춤으로 돌아가 저장을 계속 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    const { requestCutover, cancelCutover, getCutover } = await import("@/lib/cutover");
    const saved = await one<Record<string, unknown>>("SELECT * FROM app_cutover WHERE id = 1");
    try {
      await exec("INSERT INTO app_cutover (id, status, message) VALUES (1, 'broken', '시험 멈춤') AS n ON DUPLICATE KEY UPDATE status = n.status, message = n.message");
      expect(await requestCutover({ neo_id: "__t", neo_name: "시험" })).toBeNull();
      expect((await getCutover())?.status).toBe("requested");
      expect(await cancelCutover()).toBe(true);
      expect((await getCutover())?.status).toBe("broken");
      // 멈춤이 아니던 예약은 취소하면 「취소」
      await exec("UPDATE app_cutover SET status = 'failed', message = NULL WHERE id = 1");
      expect(await requestCutover({ neo_id: "__t", neo_name: "시험" })).toBeNull();
      expect(await cancelCutover()).toBe(true);
      expect((await getCutover())?.status).toBe("canceled");
    } finally {
      await exec("DELETE FROM app_cutover WHERE id = 1");
      if (saved) {
        const keys = Object.keys(saved);
        await exec(`INSERT INTO app_cutover (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`, keys.map((k) => saved[k] as never));
      }
    }
  });

  it("가져오기 뒤 굳힌 건에 나중에 대표 승인이 나면 대표 이름도 채운다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, quo_num, pay_money, REQ_MANAGER, REQ_ADMIN, REQ_CEO, PAY_STATUS) VALUES (0, '', '1000', 'Y', 'Y', 'N', 'Y')");
    const n = r.insertId;
    try {
      await fixImportedSigns();
      const first = await one<{ admin_name: string; ceo_name: string }>("SELECT admin_name, ceo_name FROM app_payment_sign WHERE pay_num = ?", [n]);
      expect(first?.ceo_name).toBe("");
      await exec("UPDATE QUOTATION_PAYMENT SET REQ_CEO = 'Y' WHERE num = ?", [n]);
      await fixImportedSigns();
      const now = await signers(n, { admin: true, ceo: true });
      const after = await one<{ admin_name: string; ceo_name: string }>("SELECT admin_name, ceo_name FROM app_payment_sign WHERE pay_num = ?", [n]);
      expect(after).toEqual({ admin_name: first?.admin_name, ceo_name: now.ceo });
    } finally {
      await exec("DELETE FROM QUOTATION_PAYMENT WHERE num = ?", [n]);
      await exec("DELETE FROM app_payment_sign WHERE pay_num = ?", [n]);
    }
  });

  it("전환 때 예전 번호의 결재란 이름·세금 식 이전 금액은 남긴다", async () => {
    const { CUTOVER_WIPE } = await import("@/lib/cutover");
    const w = Object.fromEntries(CUTOVER_WIPE.map((x) => [x.table, x.where ?? ""]));
    expect(w.app_payment_sign).toBe("pay_num >= 1000000");
    expect(w.app_payment_calc).toBe("pay_num >= 1000000");
    expect(w.app_payment_due).toBe("");
  });
});
