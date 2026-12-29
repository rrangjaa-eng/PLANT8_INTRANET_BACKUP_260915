/** 페이먼트 번호(pay_num)에 붙는 새 표는 모두 PAYMENT_TABLES 에 있어야 한다 (지우기·가져오기·전환이 같은 목록을 쓴다) */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PAYMENT_TABLES } from "@/lib/paymentTables";
import { CUTOVER_WIPE } from "@/lib/cutover";

/** sql/ 에서 「DROP TABLE」로 지운 새 인트라넷 표(만든 파일은 운영에 돈 기록이라 남아 있다) */
function droppedTables(): string[] {
  const dir = path.join(__dirname, "..", "sql");
  return fs.readdirSync(dir).filter((x) => x.endsWith(".sql"))
    .flatMap((f) => [...fs.readFileSync(path.join(dir, f), "utf8").replace(/^\s*--.*$/gm, "").matchAll(/DROP TABLE (?:IF EXISTS )?`?(app_\w+)`?/g)].map((m) => m[1]));
}

describe("페이먼트에 붙는 표 목록", () => {
  it("sql/ 에서 pay_num 을 기본 키로 쓰는 표가 빠짐없이 들어 있다", () => {
    const dir = path.join(__dirname, "..", "sql");
    const found: string[] = [];
    const dropped = droppedTables();
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql"))) {
      const sql = fs.readFileSync(path.join(dir, f), "utf8");
      for (const m of sql.matchAll(/CREATE TABLE IF NOT EXISTS (app_\w+)\s*\(([\s\S]*?)\)\s*ENGINE/g))
        // pay_num 하나가 기본 키이거나, 기본 키가 pay_num 으로 시작하는 표(페이먼트에 묶은 견적 줄처럼 한 페이먼트에 여러 줄)
        if (/\bpay_num\b[^,\n]*PRIMARY KEY/.test(m[2]) || /PRIMARY KEY\s*\(\s*pay_num\b/.test(m[2])) found.push(m[1]);
    }
    expect(found.length).toBeGreaterThan(0);
    expect(PAYMENT_TABLES.map((x) => x.table).sort()).toEqual([...new Set(found)].filter((t) => !dropped.includes(t)).sort());
  });
  it("뒤 sql 에서 지운 표는 목록에 없고, 앱 코드 어디에서도 쓰지 않는다", () => {
    const listed = PAYMENT_TABLES.map((x) => x.table);
    const hits: string[] = [];
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? walk(path.join(d, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(d, e.name)] : []);
    const files = [...walk(path.join(__dirname, "..", "src")), ...walk(path.join(__dirname, "..", "scripts"))].filter((f) => !f.endsWith(path.join("lib", "paymentTables.ts")));
    const dropped = droppedTables();
    // 표 바꾸기를 이어 주는 schema.ts 만, 020 이 옮기는 동안 쓰는 임시 이름을 안다(끊긴 모습을 알아보고 되돌린다. 5차 검토 61)
    const ALLOW = ["src/lib/schema.ts: app_partner_account_keep_old"];
    expect(dropped).toContain("app_payment_sign");
    for (const t of dropped) {
      expect(listed).not.toContain(t);
      for (const f of files) if (fs.readFileSync(f, "utf8").includes(t)) hits.push(`${path.relative(path.join(__dirname, ".."), f)}: ${t}`);
    }
    expect(hits).toEqual(ALLOW);
  });
  it("전환 때 비우는 목록에 모두 들어 있다", () => {
    const wipe = CUTOVER_WIPE.map((x) => x.table);
    for (const { table } of PAYMENT_TABLES) expect(wipe).toContain(table);
  });
});
