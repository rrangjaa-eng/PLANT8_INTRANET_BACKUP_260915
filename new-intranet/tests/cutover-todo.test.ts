/** 전환 전후에 사람이 할 일(lib/cutoverTodo): 문서의 표와 같은지, 세는 값이 맞는지. DB 시험은 로컬 DB 에 닿지 않으면 건너뛴다 */
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));

import { afterCut, CUTOVER_TODO } from "@/lib/cutoverTodo";
import { addDaysIso, kstTodayIso } from "@/lib/dates";
import { exec, pool } from "@/lib/db";
import { NATIVE_ID_START } from "@/lib/paymentTables";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";

const DOC = fs.readFileSync("docs/cutover-day.md", "utf8");

describe("할 일 목록", () => {
  it("문서 맨 앞 표와 줄·차례가 같다", () => {
    const table = [...DOC.matchAll(/^\| \[[ x]\] \| (.+?) \| (.+?) \| (.+?) \| (.+?) \|$/gm)].map((m) => m.slice(1).join(" / "));
    expect(table).toEqual(CUTOVER_TODO.map((t) => [t.what, t.who, t.by, t.count ? "건수" : "사람"].join(" / ")));
    expect(DOC.indexOf("| 끝남 |")).toBeLessThan(DOC.indexOf("## 7일 전"));
  });
  it("정할 것을 다른 문서에 따로 적지 않는다", () => {
    expect(fs.readFileSync("docs/operations.md", "utf8")).not.toMatch(/정할 것:/);
  });
  it("직원 메일과 백업 연결은 전환한 뒤에 하고, 전환 화면의 두 목록은 겹치지 않는다", () => {
    const by = (s: string) => CUTOVER_TODO.find((t) => t.what.includes(s))?.by;
    expect(by("백업")).toBe("전환 직후");
    expect(by("직원 메일")).toBe("전환한 날");
    expect(CUTOVER_TODO.filter(afterCut).map((t) => t.by)).toEqual(["전환한 날", "전환한 날", "전환 직후"]);
  });
});

// 예전 인트라넷 번호(1,000,000 아래)에서 다른 시험이 쓰지 않는 자리
const P = 981_100, CO = "할 일 시험 업체";
const clear = async () => {
  await exec("DELETE FROM QUOTATION_PAYMENT WHERE com_name LIKE ?", [likeStart(CO)]);
  await exec("DELETE FROM QUOTATION_LINE WHERE quo_company LIKE ?", [likeStart(CO)]);
  await exec("DELETE FROM fone_project WHERE writeid = 'ct_user'");
  await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart("ct_user")]);
  await exec("DELETE FROM fone_partners WHERE company = ?", [CO]);
};
let up = false;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await clear();
});
afterAll(async () => { if (up) await clear(); });

describe("남은 건수", () => {
  /** 넣기 전과 뒤의 차이로 본다(시험 DB 에 다른 자료가 있다) */
  const grew = async (what: string, add: () => Promise<unknown>) => {
    const t = CUTOVER_TODO.find((x) => x.what.includes(what))!, before = await t.count!();
    await add();
    return (await t.count!()) - before;
  };
  const project = (num: number, name: string, date: string | null) => exec("INSERT INTO fone_project (pro_num, writeid, project_name, project_date) VALUES (?, 'ct_user', ?, ?)", [num, name, date]);
  const pay = (num: number, over: Record<string, string | null> = {}) => {
    const v = { num, pro_num: P, com_name: CO, pay_money: "1000", pay_account: "우리은행 1002-000-000001 김예시", app_date: "2026-01-02 10:00:00", PAY_STATUS: "N", REQ_MANAGER: "N", REQ_ADMIN: "N", REQ_CEO: "N", ...over };
    return exec(`INSERT INTO QUOTATION_PAYMENT (${Object.keys(v).join(", ")}) VALUES (?)`, [Object.values(v)]);
  };

  it("번호가 겹친 프로젝트는 겹친 것 모두를, 새 인트라넷에서 만든 것은 빼고 센다", async (t) => {
    if (!up) return t.skip();
    expect(await grew("번호가 겹치는", async () => {
      await project(P, "[98110] 가", "2026.03.01");
      await project(P + 1, "[98110]나", "2026.03.01");
      await project(P + 2, "[98112] 다", "2026.03.01");
      await project(NATIVE_ID_START + P, "[98112] 시험", "2026.03.01");
    })).toBe(2);
  });
  it("행사일이 비었거나 읽을 수 없는 프로젝트", async (t) => {
    if (!up) return t.skip();
    expect(await grew("행사일 없는", async () => { await project(P + 3, "라", null); await project(P + 4, "마", "미정"); await project(P + 5, "바", "2026.05.01"); })).toBe(2);
  });
  it("프로젝트가 없는 견적 항목과 업체 등록에 없는 업체의 견적 항목", async (t) => {
    if (!up) return t.skip();
    await exec("INSERT INTO fone_partners (company, account_number) VALUES (?, '우리은행 1002-000-000001 김예시')", [CO]);
    const line = (num: number, pro: number, co: string) => exec("INSERT INTO QUOTATION_LINE (num, pro_num, quo_company) VALUES (?, ?, ?)", [num, pro, co]);
    expect(await grew("프로젝트가 없는", async () => { await line(P, P, CO); await line(P + 1, P + 99, CO); })).toBe(1);
    expect(await grew("업체 등록에 없는", async () => { await line(P + 2, P, `${CO} 없음`); await line(P + 3, P, `${CO} 없음`); await line(P + 4, P, CO); })).toBe(2);
  });
  it("계좌가 다른 페이먼트는 승인이 끝난 것과 업체 등록에 없는 업체를 빼고 센다", async (t) => {
    if (!up) return t.skip();
    const other = { pay_account: "우리은행 1002-000-000009 김예시" };
    expect(await grew("등록 계좌와 다른", async () => {
      await pay(P);
      await pay(P + 1, other);
      await pay(P + 2, { ...other, REQ_CEO: "Y" });
      await pay(P + 3, { ...other, com_name: `${CO} 없음` });
    })).toBe(1);
  });
  it("두 달 넘게 결재 중인 페이먼트와, 반려했는데 앞 승인이 남은 페이먼트", async (t) => {
    if (!up) return t.skip();
    const ago = (d: number) => ({ PAY_STATUS: "Y", app_date: `${addDaysIso(kstTodayIso(), -d)} 10:00:00` });
    expect(await grew("결재 중 페이먼트", async () => { await pay(P + 4, ago(61)); await pay(P + 5, ago(59)); await pay(P + 6, { ...ago(61), REQ_CEO: "Y" }); await pay(P + 7); })).toBe(1);
    expect(await grew("앞 승인이 남은", async () => { await pay(P + 8, { PAY_STATUS: "R", REQ_MANAGER: "Y" }); await pay(P + 9, { PAY_STATUS: "R" }); })).toBe(1);
  });
  it("메일이 빈 직원은 로그인할 수 있는 사람만", async (t) => {
    if (!up) return t.skip();
    const add = (id: string, auth: number, mail: string) => exec("INSERT INTO fone_member (neo_id, neo_name, neo_pass, neo_auth, neo_mail) VALUES (?, '이예시', '', ?, ?)", [id, auth, mail]);
    expect(await grew("직원 메일", async () => { await add("ct_user1", 1, ""); await add("ct_user2", 0, ""); await add("ct_user3", 1, "a@example.com"); })).toBe(1);
  });
});
