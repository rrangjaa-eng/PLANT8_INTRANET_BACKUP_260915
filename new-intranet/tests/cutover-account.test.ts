/**
 * 전환 때 업체 계좌(scripts/sync-job.ts keepPartnerAccounts·carryPartnerAccounts).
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
import { createTableSql } from "@/lib/schema";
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
    for (const d of [LIVE, BASE]) await run(`CREATE TABLE \`${d}\`.fone_partners (num INT PRIMARY KEY, company VARCHAR(100), account_number VARCHAR(100))`);
    for (const x of ["app_partner_account", "app_partner_account_keep"]) await run(createTableSql(x, LIVE));
    // 지난 가져오기 기준(예전 인트라넷): 1·2·3·4·5
    await run(`INSERT INTO \`${BASE}\`.fone_partners VALUES (1,'가','국민 111 가'),(2,'나','신한 222 나'),(3,'다','우리 333 다'),(4,'마','부산 444 마'),(5,'바','제일 666 바'),(6,'아','국민 600 아')`);
    // 지금 DB: 1·5·6은 이 시스템에서 고침(6은 업체 이름도), 2·3은 자동으로 나눈 값 그대로, 1000001은 이 시스템에서 만든 업체
    // 4는 예전 인트라넷에서 444(옛 값 A)→444(새 값 B)로 바뀌어 가져왔는데 나눈 값은 옛 값 그대로
    await run(`INSERT INTO \`${LIVE}\`.fone_partners VALUES (1,'가','농협 999 가'),(2,'나','신한 222 나'),(3,'다','우리 333 다'),(4,'마','부산 444 마'),(5,'바','씨티 123 바'),(6,'아 새이름','농협 601 아'),(1000001,'라','하나 555 라')`);
    await run(`INSERT INTO \`${LIVE}\`.app_partner_account VALUES
      (1,'농협','999','가','농협 999 가',1,'',NOW()),(2,'신한','222','나','신한 222 나',1,'',NOW()),
      (3,'우리','333','다','우리 333 다',0,'',NOW()),(4,'경남','888','마','경남 888 마',1,'',NOW()),(5,'씨티','123','바','씨티 123 바',1,'',NOW()),(6,'농협','601','아','농협 601 아',1,'',NOW()),
      (1000001,'하나','555','라','하나 555 라',1,'',NOW())`);

    await keepPartnerAccounts(BASE);
    // 앞선 전환이 끝나지 못해 다시 하더라도 처음 떠 둔 값을 쓴다(그 사이 화면이 덤프 값으로 다시 나눴어도)
    await run(`UPDATE \`${LIVE}\`.app_partner_account SET bank='덤프', raw='덤프 0 가' WHERE partner_num = 1`);
    await keepPartnerAccounts(BASE);
    // 통째로 바꾸기: 예전 인트라넷에서 그 뒤 2의 계좌가 바뀌었고, 5번은 지워졌다가 다른 업체가 같은 번호를 받았고, 1000001은 cafe24 자료로 다시 들어온다
    await run(`DELETE FROM \`${LIVE}\`.fone_partners`);
    await run(`INSERT INTO \`${LIVE}\`.fone_partners VALUES (1,'가','국민 111 가'),(2,'나','기업 777 나'),(3,'다','우리 333 다'),(4,'마','부산 444 마'),(5,'다른 업체','수협 321 사'),(6,'아','국민 600 아'),(1000001,'라','하나 555 라')`);
    await carryPartnerAccounts();

    const [p] = await run(`SELECT num, account_number a FROM \`${LIVE}\`.fone_partners ORDER BY num`);
    expect(p).toEqual([
      { num: 1, a: "농협 999 가" }, // 이 시스템에서 고친 값을 가져감
      { num: 2, a: "기업 777 나" }, // 예전 인트라넷의 새 값(옛 값으로 되돌리지 않음)
      { num: 3, a: "우리 333 다" },
      { num: 4, a: "부산 444 마" }, // 나눈 값이 낡은 것이라 옛 값으로 되돌리지 않음
      { num: 5, a: "수협 321 사" }, // 번호만 같고 다른 업체: 고친 계좌를 붙이지 않음
      { num: 6, a: "농협 601 아" }, // 이 시스템에서 이름도 고쳤지만 덤프 이름이 지난 기준 이름과 같아 같은 업체로 본다
      { num: 1000001, a: "하나 555 라" },
    ]);
    const [kept] = await run(`SELECT partner_num n, raw FROM \`${LIVE}\`.app_partner_account ORDER BY partner_num`);
    // 2는 나눈 값이 옛 것으로 남아 있어 새 값으로 다시 나눈다(raw 가 달라 syncPartnerAccounts 대상)
    expect(kept).toContainEqual({ n: 1, raw: "농협 999 가" });
    expect(kept).toContainEqual({ n: 2, raw: "신한 222 나" });
    // 5는 다른 업체의 나눈 값이 남지 않는다(덤프 값으로 다시 나눔)
    expect((kept as { n: number }[]).some((x) => x.n === 5)).toBe(false);
    const [k] = await run(`SELECT COUNT(*) n FROM \`${LIVE}\`.app_partner_account_keep`);
    expect((k as { n: number }[])[0].n).toBe(0);
  });
});

describe("전환은 예전 서버의 「확인함」 표시를 보고 시작한다 (G5-02)", () => {
  const req = "2026-12-16 13:00:00"; // 한국 시간 = 04:00Z
  const at = (kst: string) => new Date(kst.replace(" ", "T") + "+09:00").getTime();
  const dump = (s: string) => [`sync/${s}.sql.gz`, `sync/${s}.fp.txt`];
  it("예약 뒤 표시가 없으면 기다리고(시간이 지나도 시작하지 않음), 60분이 지나면 아무것도 바꾸지 않고 실패", async () => {
    const { cutoverGate } = await import("../scripts/sync-job");
    const names = [...dump("20261216T034500Z"), "sync/20261216T034500Z_20261216T034500Z.ok.txt"]; // 예약 전 표시
    const latest = "sync/20261216T034500Z.fp.txt";
    expect(cutoverGate(req, names, latest, at("2026-12-16 13:31:00"))).toMatchObject({ go: false, fail: false });
    expect(cutoverGate(req, names, latest, at("2026-12-16 14:00:00"))).toMatchObject({ go: false, fail: true });
  });
  it("예약 뒤 표시가 있고 그 덤프가 버킷에 있으면 시작한다(바뀐 것이 없어 예약 전 덤프를 가리켜도)", async () => {
    const { cutoverGate } = await import("../scripts/sync-job");
    const names = [...dump("20261216T034500Z"), "sync/20261216T040100Z_20261216T034500Z.ok.txt"];
    expect(cutoverGate(req, names, "sync/20261216T034500Z.fp.txt", at("2026-12-16 13:05:00"))).toEqual({ go: true, latest: "sync/20261216T034500Z.fp.txt" });
    // 표시 뒤에 더 새 덤프가 올라와 있으면 그것을 쓴다
    const more = [...names, ...dump("20261216T041500Z")];
    expect(cutoverGate(req, more, "sync/20261216T041500Z.fp.txt", at("2026-12-16 13:20:00"))).toEqual({ go: true, latest: "sync/20261216T041500Z.fp.txt" });
  });
  it("표시가 가리키는 덤프가 버킷에 없으면(지워짐) 시작하지 않고 실패", async () => {
    const { cutoverGate } = await import("../scripts/sync-job");
    const names = [...dump("20261210T000000Z"), "sync/20261216T040100Z_20261216T034500Z.ok.txt"];
    expect(cutoverGate(req, names, "sync/20261210T000000Z.fp.txt", at("2026-12-16 13:05:00"))).toMatchObject({ go: false, fail: true });
  });
  it("화면 기록에 예전 서버 마지막 확인 시각을 붙인다", async () => {
    const { markNote } = await import("../scripts/sync-job");
    expect(markNote(["sync/20261216T040100Z_20261216T034500Z.ok.txt"])).toContain("12.16 13:01");
    expect(markNote([])).toContain("표시 없음");
  });
});
