/**
 * 페이먼트에 묶은 견적 줄(2026-12-17 다른 분야 I-04, src/lib/repo/paymentLines.ts).
 *   - 옛 칸 quo_num 을 다루는 곳이 정해진 곳뿐인가(읽기는 연결 표로만, 쓰기는 setPaymentLines 한 곳)
 *   - 표와 옛 칸이 어긋나지 않는가, 표로 찾은 페이먼트가 맞는가
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { pool } from "@/lib/db";
import { linesOfText, rebuildPaymentLines, setPaymentLines } from "@/lib/repo/paymentLines";
import { getPayment, paymentForLine } from "@/lib/repo/payments";

const ROOT = path.resolve(__dirname, "..");
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === "node_modules" ? [] : files(p);
    return /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
/** 주석을 뺀 코드 */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

// 옛 칸을 코드로 다뤄도 되는 곳과 그 까닭
const ALLOWED: Record<string, string> = {
  "src/lib/repo/paymentLines.ts": "표와 옛 칸을 함께 적고(setPaymentLines), 옛 칸에서 표를 맞춘다(rebuildPaymentLines)",
  "src/lib/legacyNormalize.ts": "예전 인트라넷 글 모양을 고른다(뒤에 rebuildPaymentLines 가 표를 맞춘다)",
  "src/lib/schema.ts": "칸 너비 넓히기",
  "src/lib/auditLabels.ts": "변경기록 칸 이름",
  "scripts/syncMerge.ts": "가져오기: 예전 인트라넷 자료(옛 칸)끼리 비교한다. 끝에 rebuildPaymentLines",
};

describe("옛 칸 quo_num 을 다루는 곳 (다른 분야 I-04)", () => {
  const all = [...files(path.join(ROOT, "src")), ...files(path.join(ROOT, "scripts"))];
  it("정해진 파일 밖에서는 옛 칸을 읽지도 쓰지도 않는다", () => {
    const users = all.filter((f) => /\bquo_num\b/.test(code(fs.readFileSync(f, "utf8")))).map((f) => path.relative(ROOT, f));
    expect(users.filter((f) => !(f in ALLOWED))).toEqual([]);
  });
  it("새 인트라넷 코드는 옛 칸에 값을 쓰지 않는다(setPaymentLines 한 곳만)", () => {
    for (const f of all) {
      const rel = path.relative(ROOT, f);
      if (rel === "src/lib/repo/paymentLines.ts" || rel.startsWith("scripts/") || rel === "src/lib/legacyNormalize.ts") continue;
      const src = code(fs.readFileSync(f, "utf8"));
      expect(src, rel).not.toMatch(/SET[^;`]*\bquo_num\s*=/i);
      expect(src, rel).not.toMatch(/INSERT INTO QUOTATION_PAYMENT[^`]*\bquo_num\b/i);
    }
  });
  it("줄 번호를 글로 풀어 읽는 함수(parseQuoNums)를 페이먼트 화면·저장 코드가 쓰지 않는다", () => {
    for (const f of all) {
      const rel = path.relative(ROOT, f);
      if (rel in ALLOWED || rel === "src/lib/rules.ts") continue;
      expect(code(fs.readFileSync(f, "utf8")), rel).not.toMatch(/\bparseQuoNums\s*\(/);
    }
  });
});

describe("표와 옛 칸 (DB)", async () => {
  const up = await dbUp();
  afterAll(async () => {
    if (up) await pool().end();
  });

  it.skipIf(!up)("다시 맞추면 고칠 것이 없다: 표 = 옛 칸(있는 견적 줄만)", async () => {
    await rebuildPaymentLines();
    expect(await rebuildPaymentLines()).toBe(0);
    const [pays] = (await pool().query("SELECT num, quo_num FROM QUOTATION_PAYMENT")) as unknown as [{ num: number; quo_num: string | null }[]];
    const [lines] = (await pool().query("SELECT num FROM QUOTATION_LINE")) as unknown as [{ num: number }[]];
    const have = new Set(lines.map((r) => Number(r.num)));
    const sample = pays.filter((p) => p.quo_num).slice(0, 50);
    expect(sample.length).toBeGreaterThan(0);
    for (const p of sample) {
      const got = (await getPayment(p.num))!;
      expect(got.line_nums, `페이먼트 ${p.num}`).toEqual(linesOfText(p.quo_num).filter((x) => have.has(x)));
    }
  });

  it.skipIf(!up)("표로 찾은 「이 줄의 페이먼트」는 그 줄을 정확히 담은 것이다(21이 2160에 걸리지 않음)", async () => {
    const [rows] = (await pool().query(
      "SELECT PL.pay_num, PL.line_num, P.pro_num FROM app_payment_line PL JOIN QUOTATION_PAYMENT P ON P.num = PL.pay_num ORDER BY PL.pay_num LIMIT 30",
    )) as unknown as [{ pay_num: number; line_num: number; pro_num: number }[]];
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const p = await paymentForLine(Number(r.pro_num), Number(r.line_num));
      expect(p?.line_nums, `줄 ${r.line_num}`).toContain(Number(r.line_num));
    }
    // 없는 줄 번호(글로 찾으면 다른 번호의 일부로 걸리던 모양)
    const r = rows[0];
    expect(await paymentForLine(Number(r.pro_num), Number(String(r.line_num).slice(0, -1) || 0))).toBeUndefined();
  });

  it.skipIf(!up)("setPaymentLines: 표(순서 포함)와 옛 칸을 같이 적는다", async () => {
    const [[p]] = (await pool().query(
      "SELECT pay_num FROM app_payment_line GROUP BY pay_num HAVING COUNT(*) >= 2 ORDER BY pay_num LIMIT 1",
    )) as unknown as [{ pay_num: number }[]];
    if (!p) return;
    const c = await pool().getConnection();
    try {
      await c.beginTransaction();
      const before = (await getPayment(p.pay_num, c))!;
      const flipped = [...before.line_nums].reverse();
      await setPaymentLines(p.pay_num, flipped, c);
      const after = (await getPayment(p.pay_num, c))!;
      expect(after.line_nums).toEqual(flipped);
      const [[q]] = (await c.query("SELECT quo_num FROM QUOTATION_PAYMENT WHERE num = ?", [p.pay_num])) as unknown as [{ quo_num: string }[]];
      expect(q.quo_num).toBe(flipped.join(","));
      expect(await rebuildPaymentLines(c)).toBe(0);
    } finally {
      await c.rollback();
      c.release();
    }
  });
});
