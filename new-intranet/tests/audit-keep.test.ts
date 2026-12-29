/**
 * 변경 기록 남기는 규칙(src/lib/audit.ts, 2026-12-17 사용자 결정).
 *   - 계좌 칸은 끝 4자리만(새 기록·이미 적힌 기록), 지운 자료는 자르지 않음
 *   - 「열람」은 같은 것을 10분 안에 다시 열면 한 줄, 변경 기록 화면 「전체」에서는 빠짐
 *   - 보관: 열람 1년, 나머지 5년
 * 시험 기록은 actor_id 「__t_keep」로 적고 끝에 지운다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, rows } from "@/lib/db";
import { nowKst } from "@/lib/dates";
import { FILE_KEEP_YEARS } from "@/lib/fileKinds";
import { audit, auditView, diffRows, KEEP, listAudit, maskDetail, maskStoredAccounts, pruneAudit, valuesOf, VIEW_ACTION } from "@/lib/audit";
import { maskAccountNo, maskFileName, maskNumbersIn } from "@/lib/bankAccount";
import { pool } from "@/lib/db";

const ME = { neo_id: "__t_keep", neo_name: "시험" };
let up = false;
const mine = () => rows<{ id: number; action: string; created_at: string; detail: string | null; title: string }>("SELECT id, action, created_at, detail, title FROM app_audit_log WHERE actor_id = ? ORDER BY id", [ME.neo_id]);
const clear = () => exec("DELETE FROM app_audit_log WHERE actor_id = ?", [ME.neo_id]);

beforeAll(async () => {
  up = await dbUp();
  if (up) await clear();
});
afterAll(async () => {
  if (up) await clear();
});

describe("계좌는 끝 4자리만", () => {
  it("파일 이름 속 계좌번호는 가리고, 사진·스캔 이름의 날짜와 시각은 둔다", () => {
    expect(maskFileName("신한_110-123-456789_통장.pdf")).toBe("신한_***-***-**6789_통장.pdf");
    for (const d of ["–", "—", "−", "·", " – "]) expect(maskFileName(`신한_110${d}123${d}456789.pdf`)).toMatch(/^신한_[*\s-]*\*\*6789\.pdf$/);
    expect(maskNumbersIn("신한 110–123–456789")).not.toContain("110");
    for (const n of ["IMG_20261229_153012.jpg", "20261229153012.png", "2026-12-29 견적서.pdf", "2026-12-29_15-30-12.jpg", "20261229_153012_1.jpg", "세금계산서 1204.pdf"]) expect(maskFileName(n)).toBe(n);
    expect(maskFileName("IMG_2026–12–29_15–30–12.jpg")).toBe("IMG_2026-12-29_15-30-12.jpg");
    // 날짜 뒤에 붙은 계좌는 가리고 날짜는 둔다. 날짜처럼 시작하는 계좌는 통째로 가린다
    for (const [n, out] of [["신한_20261229–123456789.pdf", "신한_20261229-*****6789.pdf"], ["20261229_110-123-456789.pdf", "20261229_***-***-**6789.pdf"], ["20261229-3456789.pdf", "20261229-***6789.pdf"], ["2010-1212-3456789.pdf", "****-****-***6789.pdf"], ["20261229123456789.pdf", "*************6789.pdf"]]) {
      expect(maskFileName(n)).toBe(out);
      expect(maskFileName(out)).toBe(out);
    }
  });
  it("숫자 끝 4자리만 두고, 은행·예금주·「-」 모양은 그대로, 두 번 가려도 같다", () => {
    expect(maskAccountNo("하나 340-910058-15104 박현석")).toBe("하나 ***-******-*5104 박현석");
    expect(maskAccountNo("1234")).toBe("1234");
    expect(maskAccountNo("")).toBe("");
    const once = maskAccountNo("국민/ 446001-01-016353");
    expect(maskAccountNo(once)).toBe(once);
  });

  it("바뀐 칸·내용 모두 이름에 account 가 든 칸은 가린다", () => {
    const d = diffRows({ account_number: "기업 015437-04-001395 전시은", company: "가" }, { account_number: "기업 015437-04-009999 전시은", company: "가" });
    expect(d.account_number).toEqual(["기업 ******-**-**1395 전시은", "기업 ******-**-**9999 전시은"]);
    const same = diffRows({ pay_account: "1111-2222-3333" }, { pay_account: "9999-2222-3333" });
    expect(same.pay_account[1]).toContain("가린 자리가 바뀜");
    expect(valuesOf({ body_account: "우리 1005-303-167366", com_name: "시오" })).toEqual({ body_account: "우리 ****-***-**7366", com_name: "시오" });
  });

  it("이미 적힌 기록도 한 번에 가린다", async (ctx) => {
    if (!up) return ctx.skip();
    const old = JSON.stringify({ changes: { account_number: ["농협 301-1234-5678-91", "농협 301-1234-9999-91"], company: ["가", "나"] }, values: { pay_account: "신한 110-123-456789" } });
    expect(maskDetail(old)).not.toBeNull();
    expect(maskDetail(JSON.stringify({ changes: { company: ["가", "나"] } }))).toBeNull();
    await exec("INSERT INTO app_audit_log (created_at, actor_id, kind, action, title, detail) VALUES (?,?,?,?,?,?)", [nowKst(), ME.neo_id, "partner", "수정", "옛 기록", old]);
    expect(await maskStoredAccounts(pool())).toBeGreaterThanOrEqual(1);
    const d = JSON.parse((await mine()).at(-1)!.detail!);
    expect(d.changes.account_number).toEqual(["농협 ***-****-**78-91", "농협 ***-****-**99-91"]);
    expect(d.changes.company).toEqual(["가", "나"]);
    expect(d.values.pay_account).toBe("신한 ***-***-**6789");
    // 두 번째는 고칠 것이 없다
    const again = await maskStoredAccounts(pool());
    expect(JSON.parse((await mine()).at(-1)!.detail!)).toEqual(d);
    expect(again).toBe(0);
  });
});

describe("지운 자료는 통째로", () => {
  it("삭제 기록은 500자를 넘어도 자르지 않고, 추가 기록은 화면만큼 자른다", async (ctx) => {
    if (!up) return ctx.skip();
    await clear();
    const long = "설명".repeat(2500);
    await audit(ME, { kind: "project", action: "삭제", title: "긴 프로젝트", before: { description: long, account_number: "12345678" } });
    await audit(ME, { kind: "project", action: "추가", title: "긴 프로젝트", after: { description: long } });
    const [del, add] = await mine();
    expect(JSON.parse(del.detail!).values.description).toBe(long);
    expect(JSON.parse(del.detail!).values.account_number).toBe("****5678");
    expect(JSON.parse(add.detail!).values.description.length).toBeLessThan(long.length);
  });
});

describe("열람 기록", () => {
  it("같은 것을 10분 안에 다시 열면 한 줄, 다른 메모면 새 줄", async (ctx) => {
    if (!up) return ctx.skip();
    await clear();
    expect(await auditView(ME, { kind: "partner", title: "업체 목록", note: "1쪽 · 20곳" })).toBe(true);
    expect(await auditView(ME, { kind: "partner", title: "업체 목록", note: "1쪽 · 20곳" })).toBe(false);
    expect(await auditView(ME, { kind: "partner", title: "업체 목록", note: "2쪽 · 20곳" })).toBe(true);
    expect(await auditView(ME, { kind: "payment", num: 7, title: "P.NO 7", note: "인쇄" })).toBe(true);
    expect((await mine()).map((r) => r.action)).toEqual([VIEW_ACTION, VIEW_ACTION, VIEW_ACTION]);
  });

  it("앞선 열람을 확인하지 못해도(되살리는 동안 표가 잠깐 없음) 서버 기록에는 누가 무엇을 봤는지 남고, 이름은 적지 않는다", async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(process.stderr, "write").mockImplementation((x) => (lines.push(String(x)), true));
    const broken = { query: async () => { throw new Error("no table"); }, execute: async () => { throw new Error("no table"); } } as never;
    try {
      expect(await auditView(ME, { kind: "partner", num: 7, title: "비밀 업체" }, broken)).toBe(false);
    } finally {
      spy.mockRestore();
    }
    expect(lines.join("\n")).toMatch(new RegExp(`되살리는 중 열람\\(partner\\): ${ME.neo_id} 번호 7`));
    expect(lines.join("\n")).not.toContain("비밀 업체");
  });

  it("변경 기록 화면 「전체」에서는 열람·로그인이 빠지고, 작업을 「열람」으로 고르면 보인다", async (ctx) => {
    if (!up) return ctx.skip();
    const quiet = await listAudit({ actor: ME.neo_id, routineOff: true }, 0, 100);
    expect(quiet.list.filter((r) => r.action === VIEW_ACTION)).toEqual([]);
    const views = await listAudit({ actor: ME.neo_id, action: VIEW_ACTION }, 0, 100);
    expect(views.total).toBe(3);
  });
});

describe("보관 기간", () => {
  it(`열람은 ${KEEP.viewYears}년, 페이먼트는 ${KEEP.paymentYears}년, 나머지는 ${KEEP.otherYears}년이 지나면 지운다`, async (ctx) => {
    if (!up) return ctx.skip();
    await clear();
    const ago = async (days: number) => String((await one<{ d: string }>("SELECT DATE_FORMAT(DATE_SUB(?, INTERVAL ? DAY), '%Y-%m-%d %H:%i:%s') d", [nowKst(), days]))!.d);
    const put = async (action: string, days: number, title: string, kind = "partner") =>
      exec("INSERT INTO app_audit_log (created_at, actor_id, kind, action, title) VALUES (?,?,?,?,?)", [await ago(days), ME.neo_id, kind, action, title]);
    await put(VIEW_ACTION, 400, "오래된 열람");
    await put(VIEW_ACTION, 300, "남는 열람");
    await put("수정", 400, "남는 수정");
    await put("수정", 5 * 366 + 2, "오래된 수정");
    await put("수정", 5 * 366 + 2, "남는 페이먼트", "payment");
    await put("수정", 7 * 366 + 2, "오래된 페이먼트", "payment");
    await put(VIEW_ACTION, 400, "오래된 페이먼트 열람", "payment");
    await pruneAudit();
    expect((await mine()).map((r) => r.title).sort()).toEqual(["남는 수정", "남는 열람", "남는 페이먼트"]);
  });

  it("페이먼트 기록은 증빙 파일과 같은 기간 남는다", () => {
    expect(KEEP.paymentYears).toBe(FILE_KEEP_YEARS);
  });
});
