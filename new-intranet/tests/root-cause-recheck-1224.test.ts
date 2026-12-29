/**
 * 결재·페이먼트·줄 규칙이 한 곳에서만 정해지는지 보는 시험.
 *  - 업체 이름 바꾸기는 페이먼트에 묶인 줄(줄 상태 칸이 '페이먼트등록'으로 남은 옛 줄 포함)을 건드리지 않는다(rules.isFreeLine·lineFreeSql)
 *  - 줄 상태·반려 R 의 SQL 판은 앞뒤 빈칸을 JS trim 과 같은 글자 모음으로 지운다
 *  - 업체 삭제는 계좌·업체·변경 기록을 한 트랜잭션으로
 *  - 줄 쓰기는 lockLineForEdit 가 같은 트랜잭션에서 프로젝트 승인까지 다시 본 줄만 받는다
 *  - 반려한 단계는 결재 기록으로, 자기 건 규칙 한 곳·자동 통과 기록 따로
 *  - 세금 구분 예전 이름은 자르지 않고, 처음 설치 때 이름은 번호로 지금 설정을 찾는다; 이름 목록이 틀리면 알린다
 * 만든 자료는 끝에 지운다. DB에 닿지 않으면 DB 시험은 건너뛴다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { dropPayments } from "./dropPayments";
import { dropClient, makeClient } from "./clientFixture";
import { exec, one, pool, rows, tx } from "@/lib/db";
import type { Member } from "@/lib/roles";
import {
  AUTO_PASS_ACTION, isFreeLine, isUnpaidLine, LINE_STATUS, lineFreeSql, lineStatusOf, lineStatusSql, ownPaymentRule,
  paymentActions, payStatusKind, payStatusKindSql, rejectedStepOf, requestTransition, type LinePay,
} from "@/lib/rules";
import { deleteProject, insertProject } from "@/lib/repo/projects";
import { getLine, insertLine, LINE_DELETE_VER } from "@/lib/repo/lines";
import { lockLineForEdit } from "@/lib/repo/lineLock";
import { setPaymentLines } from "@/lib/repo/paymentLines";
import { deletePartner, getPartner, insertPartner, partnerLineCount, PARTNER_VER, updatePartner } from "@/lib/repo/masters";
import { signers } from "@/lib/repo/payments";
import { payeesOf } from "@/lib/repo/accounts";
import { offWhyText, verOf } from "@/lib/ver";
import { DEFAULT_TAX_RULES, findRule, rulesOf } from "@/lib/taxFormula";
import { parseSettings } from "@/lib/settingsRules";
import { likeStart, likeText } from "./likeStart";

const staff: Member = { neo_no: 0, neo_id: "__r_staff", neo_name: "다시직원", neo_team: "기획실", neo_subteam: "__r결재팀", neo_manager: "", neo_auth: 1, neo_mail: null };
const CO = "__r업체";
const acc = { bank: "KB국민은행", account: "111-22-333", holder: "알업체" };
const cat = { cate1: 43, cate2: 1000, cate1_text: "테스트대분류", cate2_text: "테스트소분류" };
const base = {
  client: "__r", client_kor: "다시고객", client_name: "", team: "기획실", subteam: "__r결재팀", project_quotation: 0,
  start_date: "2096.03.05", end_date: "", project_place: "", project_target: "", project_name: "__다시찾기",
  po_gbn: "N", po_number: "", description: "", common_project: "team",
};

let up = false;
let proNum = 0;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await makeClient("__r", "다시고객");
  // 담당 팀은 설정 목록이나 지금 직원이 있는 팀만 받는다
  await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_auth) VALUES ('__r_team', '시험', '기획실', ?, 1)", [staff.neo_subteam]);
  proNum = (await insertProject(base, staff.neo_id, null, "2096-03-01 09:00:00")).id;
});
afterAll(async () => {
  if (up) {
    await exec("DELETE FROM fone_member WHERE neo_id = '__r_team'");
    if (proNum) {
      await exec("DELETE L FROM app_payment_line L JOIN QUOTATION_PAYMENT P ON P.num = L.pay_num WHERE P.pro_num = ?", [proNum]);
      await dropPayments("pro_num = ?", [proNum]);
      await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ?", [proNum]);
      await deleteProject(proNum);
    }
    await exec("DELETE FROM app_project_code_seq WHERE prefix = '96'");
    await exec("DELETE A FROM app_partner_account A JOIN fone_partners P ON P.num = A.partner_num WHERE P.company LIKE ? OR P.company LIKE ?", [likeStart("__r"), `%${likeText("__r업체")}%`]);
    await exec("DELETE FROM fone_partners WHERE company LIKE ? OR company LIKE ?", [likeStart("__r"), `%${likeText("__r업체")}%`]);
    await exec("DELETE FROM app_audit_log WHERE title LIKE ?", [likeStart("__r")]);
    await dropClient("__r");
  }
  await pool().end();
});

describe("업체 이름 바꾸기와 페이먼트에 묶인 줄", () => {
  it("isFreeLine 과 lineFreeSql 이 같은 답: 묶인 줄은 상태 칸이 '페이먼트등록'이어도 묶이지 않은 줄이 아니다", async (ctx) => {
    if (!up) return ctx.skip();
    const free = await insertLine(proNum, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: CO, remark: "" }, staff.neo_id, pool());
    const bound = await insertLine(proNum, { ...cat, price: 1000, qty: 1, days: 1, execute: 1000, company: CO, remark: "" }, staff.neo_id, pool());
    const adjust = await insertLine(proNum, { ...cat, price: 0, qty: 1, days: 1, execute: -500, company: CO, remark: "환불" }, staff.neo_id, pool());
    const pay = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money, pay_wirteid, REQ_MANAGER, REQ_ADMIN, REQ_CEO) VALUES (?, '1,000', ?, 'N','N','N')", [proNum, staff.neo_id]);
    await setPaymentLines(pay.insertId, [bound], pool());
    const flags: LinePay = { PAY_STATUS: "", REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N" };
    for (const [n, p] of [[free, null], [bound, flags], [adjust, null]] as const) {
      const l = (await getLine(n))!;
      const r = await one<{ f: number }>(`SELECT ${lineFreeSql("QUOTATION_LINE.")} f FROM QUOTATION_LINE WHERE num = ?`, [n]);
      expect(!!Number(r!.f), String(n)).toBe(isFreeLine(l, p));
    }
    expect(isFreeLine((await getLine(bound))!, flags)).toBe(false);
    // 상태 칸만 보는 판은 묶인 줄도 「아직」으로 본다: 그래서 줄을 고르는 데는 쓰지 않는다
    expect(isUnpaidLine((await getLine(bound))!)).toBe(true);
  });

  it("업체 이름을 바꾸면 묶이지 않은 줄만 새 이름이 되고, 묶인 옛 줄은 페이먼트 업체와 같은 예전 이름 그대로", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await insertPartner({ company: CO, contact_name: "", contact_phone: "", contact_hphone: "", account_number: "" }, acc);
    const r = await updatePartner(id, verOf(await getPartner(id), PARTNER_VER), { company: `${CO}새`, contact_name: "", contact_phone: "", contact_hphone: "", account_number: "" }, acc);
    expect(r.moved).toBe(2); // 묶이지 않은 줄 + 조정 줄
    const names = await rows<{ c: string; bound: number }>(
      `SELECT quo_company c, EXISTS (SELECT 1 FROM app_payment_line X WHERE X.line_num = L.num) bound FROM QUOTATION_LINE L WHERE pro_num = ? ORDER BY num`, [proNum]);
    expect(names.map((x) => [x.c, Number(x.bound)])).toEqual([[`${CO}새`, 0], [CO, 1], [`${CO}새`, 0]]);
  });
});

describe("업체 삭제는 한 트랜잭션", () => {
  it("계좌도 함께 지우고, 변경 기록이 실패하면 아무것도 지우지 않는다. 줄 수는 앞뒤 빈칸을 무시해 센다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await insertPartner({ company: `${CO}삭제`, contact_name: "", contact_phone: "", contact_hphone: "", account_number: "" }, acc);
    await insertLine(proNum, { ...cat, price: 1, qty: 1, days: 1, execute: 1, company: `${CO}삭제\t`, remark: "" }, staff.neo_id, pool());
    await exec("UPDATE QUOTATION_LINE SET quo_company = ? WHERE pro_num = ? AND quo_company = ?", [`${CO}삭제\t`, proNum, `${CO}삭제`]);
    const seen = verOf(await getPartner(id), PARTNER_VER);
    expect(await partnerLineCount(`${CO}삭제`)).toBe(1);
    expect(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_partner_account WHERE partner_num = ?", [id]))?.n)).toBe(1);
    // 견적 항목에 쓰인 업체는 지우지 않는다. 항목이 없어지면 지울 수 있다
    await expect(deletePartner(id, seen)).rejects.toThrow("견적 항목 1건에 사용 중이어서");
    expect(await getPartner(id)).toBeTruthy();
    await exec("DELETE FROM QUOTATION_LINE WHERE pro_num = ? AND quo_company = ?", [proNum, `${CO}삭제\t`]);
    await expect(deletePartner(id, seen, async () => { throw new Error("기록 실패"); })).rejects.toThrow("기록 실패");
    expect(await getPartner(id)).toBeTruthy();
    expect(await deletePartner(id, seen)).toBeTruthy();
    expect(await getPartner(id)).toBeUndefined();
    expect(Number((await one<{ n: number }>("SELECT COUNT(*) n FROM app_partner_account WHERE partner_num = ?", [id]))?.n)).toBe(0);
    expect(await deletePartner(id, seen)).toBeNull();
  });
});

describe("줄 쓰기는 잠근 줄만", () => {
  it("화면이 본 뒤 프로젝트 승인이 나면 lockLineForEdit 가 막는다(부른 쪽이 넘긴 프로젝트 값을 믿지 않는다)", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await insertLine(proNum, { ...cat, price: 1, qty: 1, days: 1, execute: 1, company: CO, remark: "" }, staff.neo_id, pool());
    const seen = (await getLine(n))!;
    await exec("UPDATE fone_project SET confirm_admin = 'Y' WHERE pro_num = ?", [proNum]);
    try {
      await expect(tx((c) => lockLineForEdit(seen, c))).rejects.toThrow(/승인이 끝난 프로젝트가 되어/);
    } finally {
      await exec("UPDATE fone_project SET confirm_admin = 'N' WHERE pro_num = ?", [proNum]);
    }
    await expect(tx((c) => lockLineForEdit(seen, c))).resolves.toMatchObject({ num: n });
  });
  it("「사용 내역 없는 옛 카드 줄」인지는 잠근 줄로 다시 본다: 카드 사용 내역이 있으면 지울 권한이 있어도 막는다", async (ctx) => {
    if (!up) return ctx.skip();
    const n = await insertLine(proNum, { ...cat, price: 1, qty: 1, days: 1, execute: 1, company: CO, remark: "" }, staff.neo_id, pool());
    const use = await exec("INSERT INTO CARD_USED (event_num, event_tit) VALUES (?, '__r카드')", [proNum]);
    try {
      await exec("UPDATE QUOTATION_LINE SET card_num = ?, pay_status = '법카사용' WHERE num = ?", [use.insertId, n]);
      const seen = (await getLine(n))!;
      const ver = verOf(seen, LINE_DELETE_VER);
      await expect(tx((c) => lockLineForEdit(seen, c, { forDelete: true, seen: ver, mayDropOrphanCard: true }))).rejects.toThrow(`${offWhyText("card", { confirm_admin: "Y", confirm_ceo: "N" })} 삭제할 수 없습니다`);
      await exec("DELETE FROM CARD_USED WHERE num = ?", [use.insertId]);
      await expect(tx((c) => lockLineForEdit(seen, c, { forDelete: true, seen: "옛 화면", mayDropOrphanCard: true }))).rejects.toThrow(/삭제하지 않았습니다/);
      await expect(tx((c) => lockLineForEdit(seen, c, { forDelete: true, seen: ver, mayDropOrphanCard: true }))).resolves.toMatchObject({ num: n });
      await expect(tx((c) => lockLineForEdit(seen, c, { forDelete: true, seen: ver }))).rejects.toThrow(`${offWhyText("card", { confirm_admin: "Y", confirm_ceo: "N" })} 삭제할 수 없습니다`);
    } finally {
      await exec("DELETE FROM CARD_USED WHERE num = ?", [use.insertId]);
      await exec("DELETE FROM QUOTATION_LINE WHERE num = ?", [n]);
    }
  });
});

describe("업체 계좌 찾기도 같은 이름 비교", () => {
  it("업체명 앞뒤에 탭이 붙어 있어도 받을 곳(계좌)을 찾는다", async (ctx) => {
    if (!up) return ctx.skip();
    const id = await insertPartner({ company: `${CO}탭`, contact_name: "", contact_phone: "", contact_hphone: "", account_number: "" }, acc);
    await exec("UPDATE fone_partners SET company = ? WHERE num = ?", [`\t${CO}탭\u3000`, id]);
    const { payees } = await payeesOf(`${CO}탭`);
    expect(payees.length).toBeGreaterThan(0);
  });
});

describe("SQL 판도 JS trim 과 같은 빈칸을 지운다", () => {
  it("탭·전각 빈칸이 붙은 줄 상태·반려 R 을 JS 와 같게 읽는다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const st of ["조정\t", "\t페이먼트등록", "법카사용\u3000", "\n팀장반려"]) {
      const r = await one<{ s: string }>(`SELECT ${lineStatusSql("x.")} s FROM (SELECT CAST(? AS CHAR) pay_status, NULL card_num, 100 quo_execute) x`, [st]);
      expect(r!.s, JSON.stringify(st)).toBe(lineStatusOf({ pay_status: st, card_num: null, quo_execute: 100 }));
    }
    for (const v of ["R\t", "\tr", "R\u3000", " Y\t", ""]) {
      const r = await one<{ k: string }>(`SELECT ${payStatusKindSql("x.v")} k FROM (SELECT CAST(? AS CHAR) v) x`, [v]);
      expect(r!.k, JSON.stringify(v)).toBe(payStatusKind(v));
    }
  });
});

describe("결재 규칙", () => {
  const admin: Member = { ...staff, neo_id: "__r_admin", neo_name: "다시관리팀장", neo_team: "경영관리", neo_subteam: "관리팀", neo_manager: "admin" };
  it("반려한 단계는 결재 기록이 있으면 그것으로, 없거나 예전 인트라넷에서 바뀌었으면 줄 상태로", () => {
    expect(rejectedStepOf({ last_action: "adminReject", line_status: LINE_STATUS.leaderRejected })).toBe("admin");
    expect(rejectedStepOf({ last_action: "ceoReset", line_status: null })).toBe("ceo");
    expect(rejectedStepOf({ last_action: null, line_status: LINE_STATUS.leaderRejected })).toBe("leader");
    expect(rejectedStepOf({ last_action: "oldIntranet", line_status: LINE_STATUS.adminRejected })).toBe("admin");
    expect(rejectedStepOf({})).toBeNull();
    // 마지막 기록이 반려가 아닌 새 인트라넷 동작이면 줄 상태로 짐작하지 않는다
    expect(rejectedStepOf({ last_action: "request", line_status: LINE_STATUS.leaderRejected })).toBeNull();
  });
  it("자기 건 규칙 한 곳: 관리팀장은 올릴 때 관리팀 단계까지 자동 통과하고, 올라온 자기 건을 단추로 관리팀 승인하지 않는다", () => {
    expect(ownPaymentRule.autoLevel(admin, null)).toBe("admin");
    expect(requestTransition(admin, null)).toMatchObject({ REQ_MANAGER: "Y", REQ_ADMIN: "Y", REQ_CEO: "N" });
    const p = { pay_wirteid: admin.neo_id, PAY_STATUS: "Y", REQ_MANAGER: "Y", REQ_ADMIN: "N", REQ_CEO: "N", leader_now: "" } as unknown as Parameters<typeof paymentActions>[1];
    expect(ownPaymentRule.buttonApproves(admin, p)).toBe(false);
    expect(paymentActions(admin, p)).not.toContain("adminApprove");
    expect(paymentActions(admin, { ...p, pay_wirteid: staff.neo_id })).toContain("adminApprove");
  });
  it("자동 통과 기록은 사람이 누른 승인과 다른 동작으로 남고, 결재란 이름은 그 기록에서 온다", async (ctx) => {
    if (!up) return ctx.skip();
    const pay = await exec("INSERT INTO QUOTATION_PAYMENT (pro_num, pay_money, pay_wirteid) VALUES (?, '1', ?)", [proNum, admin.neo_id]);
    await exec(
      "INSERT INTO app_approval_log (target, target_num, pro_num, action, actor_id, actor_name, reason, created_at) VALUES ('payment', ?, ?, 'request', ?, ?, NULL, NOW()), ('payment', ?, ?, ?, ?, ?, NULL, NOW())",
      [pay.insertId, proNum, admin.neo_id, admin.neo_name, pay.insertId, proNum, AUTO_PASS_ACTION.admin, admin.neo_id, admin.neo_name],
    );
    try {
      expect((await signers(pay.insertId, { admin: true, ceo: false })).admin).toBe(admin.neo_name);
    } finally {
      await exec("DELETE FROM app_approval_log WHERE target = 'payment' AND target_num = ?", [pay.insertId]);
    }
  });
});

describe("세금 구분", () => {
  it("예전 이름은 몇 번을 바꿔도 남고, 처음 설치 때 이름은 그 구분의 번호로 지금 설정을 찾는다", () => {
    const was = Array.from({ length: 12 }, (_, i) => `예전${i}`);
    const list = rulesOf([{ id: "vat", name: "부가세 10%", mode: "add", formula: DEFAULT_TAX_RULES[1].formula, was }])!;
    expect(list[0].was).toEqual(was);
    expect(findRule(list, "예전0").name).toBe("부가세 10%");
    // 「부가세」는 was 에 없지만 처음 설치 때 이름: 번호(vat)가 같은 지금 구분으로 계산한다
    expect(findRule(list, "부가세").name).toBe("부가세 10%");
    expect(findRule([], "부가세").name).toBe("부가세");
  });
  it("예전 이름 목록으로 만든 세금 구분이 검사에 걸리면 조용히 기본값으로 바꾸지 않고 알린다(페이먼트 저장 막음)", () => {
    // 45자를 넘는 이름은 검사에 걸린다(페이먼트 세금 칸이 45자)
    const st = parseSettings({ taxOptions: JSON.stringify(["부가세", "가".repeat(46)]) });
    expect(st.taxRulesBroken).toMatch(/너무 깁니다/);
    expect(parseSettings({ taxOptions: JSON.stringify(["부가세"]) }).taxRulesBroken).toBe("");
  });
});

/* ───── 비켜 가기 금지(같은 원인이 다시 생기지 않게) ───── */
const ROOT = path.resolve(__dirname, "..");
function files(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(dir, e.name).replaceAll("\\", "/")] : [],
  );
}
const CODE = [...files("src"), ...files("scripts")].map((f) => ({ f, text: fs.readFileSync(path.join(ROOT, f), "utf8") }));
function hits(re: RegExp, allow: string[] = []) {
  const out: string[] = [];
  for (const { f, text } of CODE) {
    if (allow.includes(f)) continue;
    text.split("\n").forEach((l, i) => {
      if (re.test(l)) out.push(`${f}:${i + 1} ${l.trim()}`);
    });
  }
  return out;
}

describe("비켜 가기 금지 (12-24 다시 찾기)", () => {
  it("줄 상태 칸만 보는 lineUnpaidSql 로 줄을 고르지 않는다(rules.ts 밖에서는 lineFreeSql)", () => {
    expect(hits(/\blineUnpaidSql\b/, ["src/lib/rules.ts"])).toEqual([]);
  });
  it("SQL 앞뒤 빈칸 지우기는 roleSql.teamNameSql 한 벌(SQL TRIM 은 탭·전각 빈칸을 남겨 JS trim 과 다르다)", () => {
    expect(hits(/\bTRIM\(/)).toEqual([]);
  });
  it("화면이 보낸 지문·합계가 비면 「같음」으로 건너뛰지 않는다(ver.sameVer)", () => {
    expect(hits(/(\w+) !== "" && \1 !== /)).toEqual([]);
  });
  it("잠근 줄(LockedLine)은 lineLock.lockLineForEdit 만 만든다", () => {
    expect(hits(/as LockedLine\b/, ["src/lib/repo/lineLock.ts"])).toEqual([]);
  });
  it("자동 통과는 사람이 누른 승인 동작에 사유 글자로 숨기지 않는다(rules.AUTO_PASS_ACTION)", () => {
    expect(hits(/자동 통과\((작성자|등록자) 단계\)/, ["src/lib/rules.ts"])).toEqual([]);
  });
  it("자기 건 결재 규칙은 rules.ownPaymentRule 한 곳: 결재 단추·승인요청이 작성자 비교를 따로 적지 않는다", () => {
    const src = fs.readFileSync(path.join(ROOT, "src/lib/rules.ts"), "utf8");
    const body = (name: string) => src.slice(src.indexOf(`export function ${name}`), src.indexOf("\n}\n", src.indexOf(`export function ${name}`)));
    expect(body("paymentActions")).toMatch(/ownPaymentRule\.buttonApproves/);
    expect(body("requestTransition")).toMatch(/ownPaymentRule\.autoLevel/);
    expect(body("requestTransition")).not.toMatch(/requestLevel\(/);
  });
  it("카드 사용 내역의 행사명·행사일 복사본은 cardKinds.cardEventOf 로만 만든다", () => {
    expect(hits(/project_name[^\n]*\.slice\(0, 200\)|event_tit[^\n]*\.slice\(0, 200\)/, ["src/lib/cardKinds.ts"])).toEqual([]);
  });
});
