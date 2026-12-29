/**
 * 서버 오류 기록에서 실제 값 빼기. DB 오류의 저장 문장·값은 기록에 남지 않고,
 * 서버 코드·가져오기 작업은 console.error 대신 src/lib/log.ts 하나로만 기록한다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inspect } from "node:util";
import { errorSummary, logError, logRequestError, logSlow, logWarn, scrubDbError } from "../src/lib/log";

/** mysql2 가 실제로 던지는 오류 모양: 메시지·sqlMessage 에 값, sql 에 값을 채운 문장 */
function dbError() {
  const e = new Error("Duplicate entry '110-123-456789' for key 'app_partner_account.uq_acct'") as Error & Record<string, unknown>;
  Object.assign(e, {
    code: "ER_DUP_ENTRY", errno: 1062, sqlState: "23000",
    sqlMessage: "Duplicate entry '110-123-456789' for key 'app_partner_account.uq_acct'",
    sql: "INSERT INTO app_partner_account (account_number, holder) VALUES ('110-123-456789', '홍길동')",
  });
  return e;
}
const SECRETS = ["110-123-456789", "홍길동", "INSERT INTO"];

describe("오류 기록에서 실제 값 빼기", () => {
  afterEach(() => vi.restoreAllMocks());
  it("DB 오류 요약은 오류 이름·번호와 키 이름만", () => {
    expect(errorSummary(dbError())).toBe("DB 오류 ER_DUP_ENTRY(1062) app_partner_account.uq_acct");
    const long = Object.assign(new Error("Data too long for column 'holder' at row 1"), { code: "ER_DATA_TOO_LONG", errno: 1406, sqlState: "22001", sqlMessage: "Data too long for column 'holder' at row 1", sql: "UPDATE x SET holder='홍길동'" });
    expect(errorSummary(long)).toBe("DB 오류 ER_DATA_TOO_LONG(1406) holder");
  });
  it("기록 한 줄에 값·문장이 없다(호출 위치는 남는다)", () => {
    const out: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((s) => (out.push(String(s)), true));
    logError("action", "저장 실패", dbError(), { path: "/partners/12" });
    expect(out).toHaveLength(1);
    for (const v of SECRETS) expect(out[0]).not.toContain(v);
    const j = JSON.parse(out[0]);
    expect(j).toMatchObject({ severity: "ERROR", path: "/partners/12" });
    expect(j.message).toBe("[action] 저장 실패: DB 오류 ER_DUP_ENTRY(1062) app_partner_account.uq_acct");
    expect(j.stack).toMatch(/log-error\.test/);
  });
  it("화면 주소의 ? 뒤(검색어·안내 글)는 어느 기록에도 남지 않는다", () => {
    const out: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((s) => (out.push(String(s)), true));
    const path = "/partners?q=홍길동&msg=110-123-456789#a";
    logError("action", "저장 실패", dbError(), { path });
    logWarn("action", "경고", { path });
    logSlow("action", "느린 저장", { path });
    logRequestError(new Error("x"), path, "/partners");
    expect(out.map((x) => JSON.parse(x).path)).toEqual(Array(4).fill("/partners"));
    for (const x of out) for (const v of SECRETS) expect(x).not.toContain(v);
  });
  it("DB 를 부르는 곳이 던지는 오류에는 값이 없다: 오류 객체를 통째로 찍어도(Next) 문장·값이 나오지 않고, 칸 이름 안내는 그대로", () => {
    const e = scrubDbError(dbError());
    for (const v of SECRETS) {
      expect(inspect(e)).not.toContain(v);
      expect(e.message + e.stack).not.toContain(v);
    }
    expect(e).toMatchObject({ code: "ER_DUP_ENTRY", errno: 1062 });
    expect(errorSummary(e)).toBe("DB 오류 ER_DUP_ENTRY(1062) app_partner_account.uq_acct");
    expect(e.stack).toMatch(/log-error\.test/);
    const db = fs.readFileSync(path.resolve(__dirname, "../src/lib/db.ts"), "utf8");
    expect(db.match(/throw scrubDbError\(e\)/g)?.length).toBe(2);
    const plain = new Error("행사명을 입력해 주세요.");
    expect(scrubDbError(plain).message).toBe("행사명을 입력해 주세요.");
  });
  it("경고는 WARNING 한 줄로, 경보가 찾는 「[tag] 경고:」 글자로 남긴다", () => {
    const out: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((s) => (out.push(String(s)), true));
    logWarn("sync", "예전 서버 자료가 하루 넘게 안 옴");
    const j = JSON.parse(out[0]);
    expect(j.severity).toBe("WARNING");
    const filter: string = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../deploy/alerts/sync-warning.json"), "utf8")).conditions[0].conditionMatchedLog.filter;
    const needle = /jsonPayload\.message:"([^"]+)"/.exec(filter)![1];
    expect(j.message.startsWith(needle)).toBe(true);
  });
  it("화면 오류는 오류 화면에 보이는 번호(digest)와 함께 한 줄로 남고, 값·검색어는 없다(불편-54)", async () => {
    const out: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((s) => (out.push(String(s)), true));
    logRequestError(Object.assign(dbError(), { digest: "1234567890" }), "/partners?q=홍길동", "/(app)/partners");
    expect(out).toHaveLength(1);
    for (const v of SECRETS) expect(out[0]).not.toContain(v);
    expect(JSON.parse(out[0])).toMatchObject({ severity: "ERROR", digest: "1234567890", path: "/partners" });
    // Next 가 부르는 자리(instrumentation)와 두 오류 화면이 같은 번호를 쓴다
    const src = (f: string) => fs.readFileSync(path.resolve(__dirname, "../src", f), "utf8");
    expect(src("instrumentation.ts")).toMatch(/export const onRequestError[\s\S]*logRequestError\(e, req\.path/);
    for (const f of ["app/error.tsx", "app/global-error.tsx"]) expect(src(f)).toContain("<OopsBody error={error} />");
    expect(src("components/OopsBody.tsx")).toContain("<ErrorRef digest={error.digest} />");
  });
  it("화면 주소는 「?」 앞까지만 남긴다(뒤에는 검색한 이름이 들어 있다)", () => {
    const out: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((s) => (out.push(String(s)), true));
    logError("action", "저장 실패", undefined, { path: "/partners?q=홍길동" });
    expect(JSON.parse(out[0]).path).toBe("/partners");
  });
  it("코드가 만든 오류는 문구를 그대로 남긴다", () => {
    expect(errorSummary(new Error("자료 파일이 없습니다"))).toBe("자료 파일이 없습니다");
    expect(errorSummary(new TypeError("x is not a function"))).toBe("TypeError: x is not a function");
  });

  // 웹·가져오기 작업(Cloud Run)에서 도는 코드. 터미널에서 사람이 돌리는 도구만 뺀다(그 출력은 기록에 남지 않는다)
  const ROOT = path.resolve(__dirname, "..");
  const CLI = new Set(["scripts/migrate.ts", "scripts/recover-admin.ts", "scripts/verify-totals.ts", "scripts/guard-dump.ts"]);
  const files = (d: string): string[] =>
    fs.readdirSync(path.join(ROOT, d)).flatMap((n) => {
      const p = `${d}/${n}`;
      return fs.statSync(path.join(ROOT, p)).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : [];
    });
  it("서버 코드는 console.error·console.warn 대신 logError·logWarn 만 쓴다", () => {
    const hits = [...files("src"), ...files("scripts")]
      .filter((f) => f !== "src/lib/log.ts" && !CLI.has(f))
      .filter((f) => /\bconsole\.(error|warn)\s*\(/.test(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")));
    expect(hits).toEqual([]);
  });
});
