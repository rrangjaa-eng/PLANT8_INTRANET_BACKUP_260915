/**
 * 예전 인트라넷 자료 가져오기·전환과 새 표(업체 사업자등록번호·사용 중지, 「내 행사 아님」 표시, 나눈 계좌, 카드 사용 중지) (2026-12-28 검토 out5).
 * 앞쪽은 바뀐 것만 가져오기(syncMerge.mergeAws), 뒤쪽은 전환 한 회차를 가짜 버킷·Cloud SQL(fakeGcp)로 끝까지 돌린다.
 * 시험용 DB 를 새로 만들어 쓰고 끝에 지운다. DB 에 닿지 않으면 건너뛴다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import mysql from "mysql2/promise";
import { dbUp } from "./dbUp";
import { legacyDump, startFakeGcp, type FakeGcp } from "./fakeGcp";

const SRC = process.env.DB_NAME || "PLANT8_INTRANET";
const LIVE = "__t_s1228";
const ORIGIN = "__t_s1228_src"; // 예전 인트라넷 쪽 DB(덤프를 뜨는 곳)
process.env.DB_NAME = LIVE;

// 전환은 내용 지문이 정해진 cafe24 파일이 있어야 시작한다. 그 파일은 저장소에 없으므로 이 단계만 「넣었음」으로 둔다
vi.mock("../scripts/cafe24", async (real) => ({
  ...(await real<typeof import("../scripts/cafe24")>()),
  checkCafe24: () => undefined,
  cafe24Recorded: async () => true,
  applyCafe24: async () => ({ state: "ok", mismatch: null }),
}));
// 업체 계좌를 되살린 뒤의 단계에서 전환이 멈추는 경우를 만든다
const stop = vi.hoisted(() => ({ report: false }));
vi.mock("@/lib/afterCutover", async (real) => {
  const m = await real<typeof import("@/lib/afterCutover")>();
  return { ...m, cutoverReport: async (...a: Parameters<typeof m.cutoverReport>) => {
    if (stop.report) throw new Error("시험: 대조표에서 멈춤");
    return m.cutoverReport(...a);
  } };
});

import { connectionOptions, pool } from "@/lib/db";
import { syncDbs } from "@/lib/afterCutover";
import { ensureCutoverConstraints } from "@/lib/constraints";
import { isLegacyTable } from "@/lib/legacyTables";
import { getCutover } from "@/lib/cutover";
import { applyAppTables } from "../scripts/dbSetup";
import { mergeAws } from "../scripts/syncMerge";

let job: typeof import("../scripts/sync-job");
let fake: FakeGcp;
let admin: mysql.Connection | undefined;
let up = false;
const names = syncDbs(LIVE);
const ALL = [names.live, names.base, names.stage, names.snapshot, names.oldInput, ORIGIN];
const ENV = { PROJECT_ID: "p", BUCKET: "b", INSTANCE: "i", PITR_DAYS: "7", GCP_TOKEN: "t", POLL_MS: "1" };
const run = (sql: string, p: unknown[] = []) => admin!.query(sql, p);
const all = async <T = Record<string, unknown>>(sql: string, p: unknown[] = []) => (await run(sql, p))[0] as unknown as T[];
const T = (d: string, x: string) => `\`${d}\`.\`${x}\``;

/** 옛 표를 dbs 에 같은 모양·같은 자료로 새로 만든다. 새 표(app_)는 live 에만 있고, 이 시험이 쓰는 것은 비운다 */
async function reset(dbs: string[]) {
  const tables = (await all<{ n: string }>("SELECT TABLE_NAME n FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'", [SRC])).map((x) => x.n).filter(isLegacyTable);
  for (const d of ALL) await run(`DROP DATABASE IF EXISTS \`${d}\``);
  for (const d of [...new Set([names.live, ...dbs])]) {
    await run(`CREATE DATABASE \`${d}\` DEFAULT CHARACTER SET utf8mb4`);
    for (const n of tables) {
      await run(`CREATE TABLE ${T(d, n)} LIKE ${T(SRC, n)}`);
      await run(`INSERT INTO ${T(d, n)} SELECT * FROM ${T(SRC, n)}`);
    }
  }
  await applyAppTables(() => undefined);
  await run(`INSERT IGNORE INTO ${T(LIVE, "app_sync_state")} (id) VALUES (1)`);
}
const each = async (dbs: string[], sql: (d: string) => string) => { for (const d of dbs) await run(sql(d)); };
const merge = async (lastDump?: string) => {
  const c = await pool().getConnection();
  try {
    return await mergeAws(c, names, { originKnown: true, lastDump });
  } finally {
    c.release();
  }
};

beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  Object.assign(process.env, ENV);
  fake = await startFakeGcp();
  process.env.STORAGE_BASE = process.env.SQLADMIN_BASE = process.env.METADATA_BASE = fake.url;
  job = await import("../scripts/sync-job");
  admin = await mysql.createConnection(connectionOptions({ database: undefined }));
  await admin.query("SET SESSION sql_mode = ''");
}, 60_000);
afterAll(async () => {
  if (up) for (const d of ALL) await run(`DROP DATABASE IF EXISTS \`${d}\``);
  for (const k of [...Object.keys(ENV), "STORAGE_BASE", "SQLADMIN_BASE", "METADATA_BASE"]) delete process.env[k];
  await admin?.end();
  await fake?.close();
  await pool().end();
});

const THREE = [names.live, names.base, names.stage];
const N0 = 900_000; // 예전 인트라넷 번호 범위(1,000,000 미만) 안에서 로컬 자료와 겹치지 않는 번호

describe("바뀐 것만 가져오기", () => {
  it("법인카드 사용과 그 견적 항목은 한쪽만 바뀌지 않는다: 새 인트라넷에서 떼거나 옮기거나 지운 카드는 항목까지 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    await reset(THREE);
    const [A, B] = [N0 + 1, N0 + 2];
    // 카드 1 떼었다 B 에 다시 붙임(항목은 새 번호), 2 B 로 옮김(항목 번호 그대로), 3 떼어 둠, 4 지움, 5 손대지 않음, 6 메모만 고침
    for (const d of THREE) {
      await run(`INSERT INTO ${T(d, "fone_project")} (pro_num, project_name) VALUES (?, 'A행사'), (?, 'B행사')`, [A, B]);
      for (let i = 1; i <= 6; i++) {
        await run(`INSERT INTO ${T(d, "CARD_USED")} (num, card_gbn, gubun, event_num, event_tit, event_date, used_money, used_remark) VALUES (?, '7564', '', ?, 'A행사', '2026.12.01', 100, '')`, [N0 + i, A]);
        await run(`INSERT INTO ${T(d, "QUOTATION_LINE")} (num, pro_num, card_num, quo_execute, quo_benefit) VALUES (?, ?, ?, 100, -100)`, [N0 + i, A, N0 + i]);
      }
    }
    const card = T(LIVE, "CARD_USED"), line = T(LIVE, "QUOTATION_LINE");
    await run(`UPDATE ${card} SET event_num = ?, event_tit = 'B행사' WHERE num IN (?, ?)`, [B, N0 + 1, N0 + 2]);
    await run(`DELETE FROM ${line} WHERE num IN (?, ?, ?)`, [N0 + 1, N0 + 3, N0 + 4]);
    await run(`INSERT INTO ${line} (num, pro_num, card_num, quo_execute, quo_benefit) VALUES (1000001, ?, ?, 100, -100)`, [B, N0 + 1]);
    await run(`UPDATE ${line} SET pro_num = ? WHERE num = ?`, [B, N0 + 2]);
    await run(`UPDATE ${card} SET event_num = NULL WHERE num = ?`, [N0 + 3]);
    await run(`INSERT INTO ${T(LIVE, "app_card_return")} VALUES (?, ?, NOW(), '김')`, [N0 + 3, A]);
    await run(`DELETE FROM ${card} WHERE num = ?`, [N0 + 4]);
    await run(`UPDATE ${card} SET used_remark = '메모' WHERE num = ?`, [N0 + 6]);
    // 예전 인트라넷: 1~5 의 금액을 200 으로, 행사 이름도 바꿈, 3·4 의 항목은 지우고 새로 만듦, 6 은 카드와 항목을 지움
    const s = names.stage;
    await run(`UPDATE ${T(s, "CARD_USED")} SET used_money = 200, event_tit = 'A행사 변경' WHERE num BETWEEN ? AND ?`, [N0 + 1, N0 + 5]);
    await run(`UPDATE ${T(s, "QUOTATION_LINE")} SET quo_execute = 200, quo_benefit = -200 WHERE num BETWEEN ? AND ?`, [N0 + 1, N0 + 5]);
    for (const i of [3, 4]) await run(`UPDATE ${T(s, "QUOTATION_LINE")} SET num = num + 10 WHERE num = ?`, [N0 + i]);
    for (const x of ["CARD_USED", "QUOTATION_LINE"]) await run(`DELETE FROM ${T(s, x)} WHERE num = ?`, [N0 + 6]);

    const r = await merge();
    expect(await all(`SELECT num - ${N0} n, event_num - ${N0} e, event_tit t, used_money m FROM ${card} WHERE num BETWEEN ? AND ? ORDER BY num`, [N0 + 1, N0 + 6])).toEqual([
      { n: 1, e: 2, t: "B행사", m: 100 }, { n: 2, e: 2, t: "B행사", m: 100 }, { n: 3, e: null, t: "A행사", m: 100 },
      { n: 5, e: 1, t: "A행사 변경", m: 200 }, { n: 6, e: 1, t: "A행사", m: 100 },
    ]);
    expect(await all(`SELECT card_num - ${N0} n, pro_num - ${N0} p, CAST(quo_execute AS SIGNED) x FROM ${line} WHERE card_num BETWEEN ? AND ? ORDER BY card_num`, [N0 + 1, N0 + 6])).toEqual([
      { n: 1, p: 2, x: 100 }, { n: 2, p: 2, x: 100 }, { n: 5, p: 1, x: 200 }, { n: 6, p: 1, x: 100 },
    ]);
    // 떼어 둔 표시는 그대로이고, 받지 않은 것은 모두 기록에 남는다
    expect(await all(`SELECT card_use_num - ${N0} n FROM ${T(LIVE, "app_card_return")}`)).toEqual([{ n: 3 }]);
    const log = await all<{ k: string; n: number }>(`SELECT DISTINCT CONCAT(kind, ':', tbl) k, pk - ${N0} n FROM ${T(LIVE, "app_sync_log")} WHERE pk + 0 BETWEEN ? AND ? ORDER BY k, n`, [N0, N0 + 99]);
    expect(log.filter((x) => x.k === "추가안함:QUOTATION_LINE").map((x) => x.n)).toEqual([13, 14]);
    expect(log.filter((x) => x.k === "양쪽수정:QUOTATION_LINE").map((x) => x.n)).toEqual([2]);
    expect(log.filter((x) => x.k === "양쪽수정:CARD_USED").map((x) => x.n)).toEqual([1, 2, 3]);
    expect(log.filter((x) => x.k.startsWith("삭제안함")).map((x) => [x.k, x.n])).toEqual([["삭제안함:CARD_USED", 6], ["삭제안함:QUOTATION_LINE", 6]]);
    expect(r.conflicts).toBeGreaterThan(0);
  }, 120_000);

  it("예전 인트라넷이 번호를 다른 건에 다시 쓰면 앞 건의 사업자등록번호·사용 중지·계좌·떼어 낸 표시가 따라붙지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await reset(THREE);
    const n = N0 + 1;
    // 앞 회차에 「예전 인트라넷에서 지웠지만 새 인트라넷에서 고쳐 남긴」 건들. 기준에는 없고, 이번 덤프에 같은 번호의 다른 건이 온다
    const put = async (d: string, who: string) => {
      await run(`INSERT INTO ${T(d, "fone_partners")} (num, company, account_number) VALUES (?, ?, '국민 12345678 홍')`, [n, who]);
      await run(`INSERT INTO ${T(d, "fone_card")} (num, card_num, card_name) VALUES (?, ?, ?)`, [n, d === LIVE ? "9001" : "9002", who]);
      await run(`INSERT INTO ${T(d, "CARD_USED")} (num, card_gbn, used_money) VALUES (?, '9001', ?)`, [n, d === LIVE ? 1 : 2]);
    };
    await put(LIVE, "앞 업체");
    await put(names.stage, "새 업체");
    // 같은 표의 다른 건(n+1)은 손대지 않는다
    await each(THREE, (d) => `INSERT INTO ${T(d, "fone_partners")} (num, company) VALUES (${n + 1}, '그대로')`);
    await run(`INSERT INTO ${T(LIVE, "app_partner_info")} (partner_num, biz_no, off_at, updated_at) VALUES (?, '1234567891', NOW(), NOW()), (?, '2208162517', NULL, NOW())`, [n, n + 1]);
    await run(`INSERT INTO ${T(LIVE, "app_partner_account")} VALUES (?, '국민', '12345678', '앞사람', '국민 12345678 홍', 1, '', NOW())`, [n]);
    await run(`INSERT INTO ${T(LIVE, "app_card_off")} VALUES (?, NOW(), '김')`, [n]);
    await run(`INSERT INTO ${T(LIVE, "app_card_return")} VALUES (?, 1, NOW(), '김')`, [n]);
    await merge();
    expect(await all(`SELECT company FROM ${T(LIVE, "fone_partners")} WHERE num = ?`, [n])).toEqual([{ company: "새 업체" }]);
    expect(await all(`SELECT partner_num - ${N0} n FROM ${T(LIVE, "app_partner_info")}`)).toEqual([{ n: 2 }]);
    for (const x of ["app_partner_account", "app_card_off", "app_card_return"]) expect([x, await all(`SELECT * FROM ${T(LIVE, x)}`)]).toEqual([x, []]);
  }, 120_000);

  it("없어진 카드의 사용 중지는 치우고, 한 사업자등록번호에 업체명이 갈라지면 한 번만 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    await reset(THREE);
    // 새 인트라넷에서 이름을 「가나」로 맞춘 두 등록. 예전 인트라넷이 하나의 이름만 바꾼다
    await each(THREE, (d) => `INSERT INTO ${T(d, "fone_partners")} (num, company) VALUES (${N0 + 1}, '가나'), (${N0 + 2}, '가나')`);
    await each(THREE, (d) => `INSERT INTO ${T(d, "fone_card")} (num, card_num) VALUES (${N0 + 1}, '9001')`);
    await run(`INSERT INTO ${T(LIVE, "app_partner_info")} (partner_num, biz_no, updated_at) VALUES (?, '1234567891', NOW()), (?, '1234567891', NOW())`, [N0 + 1, N0 + 2]);
    await run(`INSERT INTO ${T(LIVE, "app_card_off")} VALUES (?, NOW(), '김')`, [N0 + 1]);
    await run(`UPDATE ${T(names.stage, "fone_partners")} SET company = '다라' WHERE num = ?`, [N0 + 2]);
    await run(`DELETE FROM ${T(names.stage, "fone_card")} WHERE num = ?`, [N0 + 1]);
    await merge();
    await merge();
    expect(await all(`SELECT * FROM ${T(LIVE, "app_card_off")}`)).toEqual([]);
    const log = await all<{ pk: string; detail: string }>(`SELECT pk, detail FROM ${T(LIVE, "app_sync_log")} WHERE kind = '업체명다름'`);
    expect(log).toHaveLength(1);
    expect(log[0].detail).toContain("123-45-67891에 업체명이 여럿(「가나」·「다라」)");
  }, 120_000);

  it("예전 인트라넷이 페이먼트 계좌의 뒤를 지우면 나눠 둔 옛 계좌를 치우고, 45자에서 잘린 칸은 그대로 둔다", async (ctx) => {
    if (!up) return ctx.skip();
    await reset(THREE);
    const long = "국민은행 123456-78-901234 아주 긴 이름의 주식회사 홍길동과 친구들 서울 본점 영업부";
    await each(THREE, (d) => `INSERT INTO ${T(d, "QUOTATION_PAYMENT")} (num, pro_num, pay_account) VALUES (${N0 + 1}, 1, '국민 12345678 ABC Trading'), (${N0 + 2}, 1, '${long.slice(0, 45)}'), (${N0 + 3}, 1, '국민 12345678 ABC')`);
    await run(`INSERT INTO ${T(LIVE, "app_payment_account")} (pay_num, bank, account_no, holder, updated_at) VALUES
      (${N0 + 1}, '국민', '12345678', 'ABC Trading', NOW()), (${N0 + 2}, '국민은행', '123456-78-901234', '${long.slice(22)}', NOW()), (${N0 + 3}, '국민', '12345678', 'ABC', NOW())`);
    await run(`UPDATE ${T(names.stage, "QUOTATION_PAYMENT")} SET pay_account = '국민 12345678 ABC' WHERE num = ?`, [N0 + 1]);
    await merge();
    expect(await all(`SELECT pay_num - ${N0} n FROM ${T(LIVE, "app_payment_account")} ORDER BY pay_num`)).toEqual([{ n: 2 }, { n: 3 }]);
  }, 120_000);

  it("예전 인트라넷에서 승인이 난 페이먼트는, 지난 덤프 뒤에 첨부한 증빙만 「승인 뒤 추가」로 표시한다", async (ctx) => {
    if (!up) return ctx.skip();
    await reset(THREE);
    await each(THREE, (d) => `INSERT INTO ${T(d, "QUOTATION_PAYMENT")} (num, pro_num, PAY_STATUS, REQ_MANAGER, REQ_ADMIN, REQ_CEO) VALUES (${N0 + 1}, 1, 'Y', 'N', 'N', 'N'), (${N0 + 2}, 1, 'Y', 'N', 'N', 'N')`);
    const at = { 1: "2026-12-29 09:00:00", 2: "2026-12-29 11:00:00", 3: "2026-12-29 11:00:00" };
    for (const [id, when] of Object.entries(at))
      await run(`INSERT INTO ${T(LIVE, "app_file")} (id, obj_key, name, mime, bytes, crc32, kind, by_no, by_id, by_name, uploaded_at) VALUES (?, ?, 'a.pdf', 'application/pdf', 1, 1, '기타', 1, 't', 't', ?)`, [N0 + Number(id), `t/${id}`, when]);
    await run(`INSERT INTO ${T(LIVE, "app_payment_file")} (pay_num, file_id, late) VALUES (${N0 + 1}, ${N0 + 1}, 0), (${N0 + 1}, ${N0 + 2}, 0), (${N0 + 2}, ${N0 + 3}, 0)`);
    await run(`UPDATE ${T(names.stage, "QUOTATION_PAYMENT")} SET REQ_MANAGER = 'Y' WHERE num = ?`, [N0 + 1]);
    await merge("2026-12-29 10:00:00");
    expect(await all(`SELECT file_id - ${N0} n, late FROM ${T(LIVE, "app_payment_file")} ORDER BY file_id`)).toEqual([{ n: 1, late: 0 }, { n: 2, late: 1 }, { n: 3, late: 0 }]);
  }, 120_000);
});

describe("전환", () => {
  const ref = (s: string) => `sync/${s}.fp.txt`;
  const upload = async (stamp: string) => {
    fake.objects.set(`sync/${stamp}.sql.gz`, await legacyDump(ORIGIN, LIVE));
    fake.objects.set(`sync/${stamp}.fp.txt`, Buffer.from(await job.fingerprint(ORIGIN)));
  };
  const work = () => job.work(ENV.PROJECT_ID, ENV.BUCKET, ENV.INSTANCE, LIVE);
  const book = (stamp: string, again: 0 | 1) =>
    run(`INSERT INTO ${T(LIVE, "app_cutover")} (id, status, from_broken, dump_ref) VALUES (1, 'requested', ?, ?) ON DUPLICATE KEY UPDATE status = 'requested', from_broken = VALUES(from_broken), dump_ref = VALUES(dump_ref)`, [again, ref(stamp)]);
  const partner = async (n: number) => (await all<{ c: string; a: string }>(`SELECT company c, account_number a FROM ${T(LIVE, "fone_partners")} WHERE num = ?`, [N0 + n]))[0];
  const info = async () => (await all<{ n: number }>(`SELECT partner_num - ${N0} n FROM ${T(LIVE, "app_partner_info")} WHERE partner_num > ${N0} ORDER BY partner_num`)).map((x) => x.n);

  it("멈춘 전환을 더 새 자료로 다시 해도 예전 계좌를 되살리지 않고, 번호만 같은 다른 업체에 앞 업체의 기록이 붙지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await reset([names.base, ORIGIN]);
    fake.objects.clear();
    fake.objects.set("cafe24/import.sql.keep", Buffer.from("x"));
    const legacy = [ORIGIN, names.base, LIVE];
    // 1 예전 인트라넷에서 계좌가 바뀜, 2 새 인트라넷에서 계좌를 고침, 3 새 인트라넷에서 이름만 고침, 4 다른 업체가 번호와 계좌 글자를 이어 씀, 5 업체 없이 남은 기록
    await each(legacy, (d) => `INSERT INTO ${T(d, "fone_partners")} (num, company, account_number) VALUES
      (${N0 + 1}, '하나', '국민 11111111 하나'), (${N0 + 2}, '두울', '국민 22222222 두울'), (${N0 + 3}, '세엣', '국민 33333333 세엣'), (${N0 + 4}, '네엣', '국민 44444444 네엣')`);
    await run(`UPDATE ${T(LIVE, "fone_partners")} SET account_number = '신한 22220000 두울' WHERE num = ?`, [N0 + 2]);
    await run(`UPDATE ${T(LIVE, "fone_partners")} SET company = '세엣 새이름' WHERE num = ?`, [N0 + 3]);
    await run(`INSERT INTO ${T(LIVE, "app_partner_account")} VALUES (${N0 + 1}, '국민', '11111111', '하나', '국민 11111111 하나', 1, '', NOW()), (${N0 + 2}, '신한', '22220000', '두울', '신한 22220000 두울', 1, '', NOW()),
      (${N0 + 3}, '국민', '33333333', '세엣', '국민 33333333 세엣', 1, '', NOW()), (${N0 + 4}, '국민', '44444444', '사람이 고친 예금주', '국민 44444444 네엣', 1, '', NOW()), (${N0 + 5}, '국민', '55555555', '없음', '국민 55555555 없음', 1, '', NOW())`);
    await run(`INSERT INTO ${T(LIVE, "app_partner_info")} (partner_num, biz_no, updated_at) VALUES ${[1, 2, 3, 4, 5].map((i) => `(${N0 + i}, '123456789${i}', NOW())`).join(", ")}`);
    await run(`INSERT INTO ${T(LIVE, "app_partner_info")} (partner_num, biz_no, updated_at) SELECT MIN(num), '', NOW() FROM ${T(LIVE, "fone_partners")}`);
    const A = "20261225T010000Z", B = "20261226T010000Z", C = "20261227T010000Z";
    await upload(A);
    await run(`UPDATE ${T(LIVE, "app_sync_state")} SET imported_ref = ?`, [ref(A)]);
    // DB 를 되살린 뒤처럼 기준이 없다: 전환이 지난번 덤프로 다시 만들어 견준다
    await run(`DROP DATABASE \`${names.base}\``);
    const O = T(ORIGIN, "fone_partners");
    await run(`UPDATE ${O} SET account_number = '국민 11112222 하나' WHERE num = ?`, [N0 + 1]);
    await run(`UPDATE ${O} SET company = '남의 업체' WHERE num = ?`, [N0 + 4]);
    await run(`INSERT INTO ${O} (num, company, account_number) VALUES (${N0 + 5}, '새로 생긴 업체', '국민 55555555 없음')`);
    await upload(B);
    await book(B, 0);
    stop.report = true;
    await expect(work()).rejects.toThrow("대조표에서 멈춤");
    stop.report = false;
    expect((await getCutover())?.status).toBe("broken");
    expect(await partner(1)).toEqual({ c: "하나", a: "국민 11112222 하나" });

    // 멈춘 사이 예전 인트라넷이 1의 계좌를 또 바꾸고, 그 자료로 다시 한다
    await run(`UPDATE ${O} SET account_number = '국민 11113333 하나' WHERE num = ?`, [N0 + 1]);
    await upload(C);
    await book(C, 1);
    await work();
    expect((await getCutover())?.status).toBe("done");
    expect(await partner(1)).toEqual({ c: "하나", a: "국민 11113333 하나" });
    expect(await partner(2)).toEqual({ c: "두울", a: "신한 22220000 두울" });
    expect(await info()).toEqual([1, 2, 3]); // 이름만 고친 3은 남고, 다른 업체가 된 4·5는 치운다
    expect((await all<{ n: number }>(`SELECT partner_num - ${N0} n FROM ${T(LIVE, "app_partner_account")} WHERE partner_num > ${N0} ORDER BY 1`)).map((x) => x.n)).toEqual([1, 2, 3]);
    // 끝나면 떠 둔 것은 비운다
    expect(await all(`SELECT * FROM ${T(LIVE, "app_partner_account_keep")}`)).toEqual([]);
    expect(await all(`SELECT 1 FROM ${T(LIVE, "app_partner_info")} WHERE com_name IS NOT NULL OR has_base = 1`)).toEqual([]);
  }, 180_000);

  it("기준이 다른 덤프의 것이면(되살린 뒤) 건수가 같아도 지난번 덤프로 다시 만들어 그 뒤 글자 수정을 가져온다", async (ctx) => {
    if (!up) return ctx.skip();
    await reset([ORIGIN]);
    fake.objects.clear();
    const [A, B] = ["20261225T010000Z", "20261226T010000Z"];
    const name = async () => (await all<{ c: string }>(`SELECT company c FROM ${T(LIVE, "fone_partners")} ORDER BY num LIMIT 1`))[0].c;
    const was = await name();
    await upload(A);
    await run(`UPDATE ${T(LIVE, "app_sync_state")} SET imported_ref = ?`, [ref(A)]);
    await run(`UPDATE ${T(ORIGIN, "fone_partners")} SET company = CONCAT(company, ' 고침') ORDER BY num LIMIT 1`);
    await upload(B);
    await work();
    expect(await name()).toBe(`${was} 고침`);
    // 운영 DB 만 A 를 반영한 때로 되살린다. 기준은 B 그대로 남아 있다
    await run(`UPDATE ${T(LIVE, "fone_partners")} SET company = ? ORDER BY num LIMIT 1`, [was]);
    await run(`UPDATE ${T(LIVE, "app_sync_state")} SET imported_ref = ?`, [ref(A)]);
    await work();
    expect(await name()).toBe(`${was} 고침`);
  }, 180_000);
});

describe("전환 뒤 중복 막기", () => {
  it("탭·빈칸이나 번호 모양(07·7)만 다른 겹침도 알리고 장치를 걸지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    await reset([]);
    await run(`DELETE FROM ${T(LIVE, "fone_client")}`);
    await run(`DELETE FROM ${T(LIVE, "fone_card")}`);
    await run(`DELETE FROM ${T(LIVE, "REPORT_CATEGORY2")}`);
    await run(`INSERT INTO ${T(LIVE, "fone_client")} (partner_name, partner_id) VALUES ('가', 'C01'), ('나', _utf8mb4'\tC01')`);
    await run(`INSERT INTO ${T(LIVE, "fone_card")} (card_num) VALUES ('7564'), (_utf8mb4'7564\t')`);
    await run(`INSERT INTO ${T(LIVE, "REPORT_CATEGORY2")} (NUM, CATE_NUM, SUBCATE_TIT) VALUES (1, '7', '무대'), (2, '07', '무대'), (3, '8', '무대')`);
    const r = await ensureCutoverConstraints(pool());
    const p = r.problems.join("\n");
    expect(p).toContain("「C01」 2건");
    expect(p).toContain("「7564」 2건");
    expect(p).toContain("「7 / 무대」 2건");
    for (const x of ["fone_client.uq_client_code", "fone_card.uq_card_num", "REPORT_CATEGORY2.uq_cate2_title"]) expect(r.added).not.toContain(x);
  }, 120_000);
});
