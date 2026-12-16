/**
 * 전환 때 업체 계좌(scripts/sync-job.ts keepPartnerAccounts·carryPartnerAccounts, 점검 C-01).
 * 시험용 DB 두 개(지금 DB·지난 가져오기 기준)를 만들어 돌리고 끝에 지운다. DB에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
if (fs.existsSync(".env.local")) process.loadEnvFile(".env.local");
const LIVE = "__t_cut_live";
const BASE = "__t_cut_base";
process.env.DB_NAME = LIVE;

import type { PoolConnection } from "mysql2/promise";
import { pool } from "@/lib/db";
import { carryPartnerAccounts, keepPartnerAccounts } from "../scripts/sync-job";

let c: PoolConnection | undefined;
let up = false;
const run = (sql: string, p: unknown[] = []) => c!.query(sql, p);

beforeAll(async () => {
  try {
    const admin = await (await import("mysql2/promise")).createConnection({
      host: process.env.DB_HOST || "127.0.0.1",
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
    });
    for (const d of [LIVE, BASE]) {
      await admin.query(`DROP DATABASE IF EXISTS \`${d}\``);
      await admin.query(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
    }
    await admin.end();
    c = await pool().getConnection();
    up = true;
  } catch {
    up = false;
  }
});
afterAll(async () => {
  if (up) for (const d of [LIVE, BASE]) await run(`DROP DATABASE IF EXISTS \`${d}\``);
  c?.release();
  await pool().end();
});

describe("전환 때 업체 계좌", () => {
  it("이 시스템에서 고친 계좌만 남기고, 고치지 않은 계좌는 예전 인트라넷의 새 값을 따른다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const d of [LIVE, BASE]) await run(`CREATE TABLE \`${d}\`.fone_partners (num INT PRIMARY KEY, account_number VARCHAR(100))`);
    await run(`CREATE TABLE \`${LIVE}\`.app_partner_account (
      partner_num INT NOT NULL PRIMARY KEY, bank VARCHAR(30) NOT NULL DEFAULT '', account_no VARCHAR(40) NOT NULL DEFAULT '',
      holder VARCHAR(100) NOT NULL DEFAULT '', raw VARCHAR(100) NULL, sure TINYINT NOT NULL DEFAULT 0,
      note VARCHAR(100) NOT NULL DEFAULT '', updated_at DATETIME NOT NULL)`);
    // 지난 가져오기 기준(예전 인트라넷): 1·2·3
    await run(`INSERT INTO \`${BASE}\`.fone_partners VALUES (1,'국민 111 가'),(2,'신한 222 나'),(3,'우리 333 다'),(4,'부산 444 마')`);
    // 지금 DB: 1은 이 시스템에서 고침, 2·3은 자동으로 나눈 값 그대로, 1000001은 이 시스템에서 만든 업체
    // 4는 예전 인트라넷에서 444(옛 값 A)→444(새 값 B)로 바뀌어 가져왔는데 나눈 값은 옛 값 그대로 (검토 12-16)
    await run(`INSERT INTO \`${LIVE}\`.fone_partners VALUES (1,'농협 999 가'),(2,'신한 222 나'),(3,'우리 333 다'),(4,'부산 444 마'),(1000001,'하나 555 라')`);
    await run(`INSERT INTO \`${LIVE}\`.app_partner_account VALUES
      (1,'농협','999','가','농협 999 가',1,'',NOW()),(2,'신한','222','나','신한 222 나',1,'',NOW()),
      (3,'우리','333','다','우리 333 다',0,'',NOW()),(4,'경남','888','마','경남 888 마',1,'',NOW()),(1000001,'하나','555','라','하나 555 라',1,'',NOW())`);

    await keepPartnerAccounts(LIVE, BASE);
    // 통째로 바꾸기: 예전 인트라넷에서 그 뒤 2의 계좌가 바뀌었고, 1000001은 cafe24 자료로 다시 들어온다
    await run(`DELETE FROM \`${LIVE}\`.fone_partners`);
    await run(`INSERT INTO \`${LIVE}\`.fone_partners VALUES (1,'국민 111 가'),(2,'기업 777 나'),(3,'우리 333 다'),(4,'부산 444 마'),(1000001,'하나 555 라')`);
    await carryPartnerAccounts(LIVE);

    const [p] = await run(`SELECT num, account_number a FROM \`${LIVE}\`.fone_partners ORDER BY num`);
    expect(p).toEqual([
      { num: 1, a: "농협 999 가" }, // 이 시스템에서 고친 값을 가져감(사용자 결정)
      { num: 2, a: "기업 777 나" }, // 예전 인트라넷의 새 값(옛 값으로 되돌리지 않음)
      { num: 3, a: "우리 333 다" },
      { num: 4, a: "부산 444 마" }, // 나눈 값이 낡은 것이라 옛 값으로 되돌리지 않음
      { num: 1000001, a: "하나 555 라" },
    ]);
    const [kept] = await run(`SELECT partner_num n, raw FROM \`${LIVE}\`.app_partner_account ORDER BY partner_num`);
    // 2는 나눈 값이 옛 것으로 남아 있어 화면이 열릴 때 새 값으로 다시 나눈다(raw 가 달라 syncPartnerAccounts 대상)
    expect(kept).toContainEqual({ n: 1, raw: "농협 999 가" });
    expect(kept).toContainEqual({ n: 2, raw: "신한 222 나" });
    const [t] = await run(`SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'app_partner_account_keep'`, [LIVE]);
    expect((t as { n: number }[])[0].n).toBe(0);
  });
});

describe("전환 예약 뒤 기다리기 (점검 C-06)", () => {
  it("예약 뒤에 올라온 덤프가 없으면 30분까지 기다리고, 있거나 30분이 지나면 시작한다", async () => {
    const { cutoverWait } = await import("../scripts/sync-job");
    const req = "2026-12-16 13:00:00"; // 한국 시간 = 04:00Z
    const at = (kst: string) => new Date(kst.replace(" ", "T") + "+09:00").getTime();
    expect(cutoverWait(req, "sync/20261216T035000Z.fp.txt", at("2026-12-16 13:05:00"))).toBeTruthy();
    expect(cutoverWait(req, "sync/20261216T040500Z.fp.txt", at("2026-12-16 13:05:00"))).toBeNull();
    expect(cutoverWait(req, "sync/20261216T035000Z.fp.txt", at("2026-12-16 13:31:00"))).toBeNull();
  });
});
