/**
 * 표 맞추기가 끝났는지 묻는 주소(/api/ready): 서버가 표 맞추기를 끝냈고 지금 DB 에 안 돈 sql 파일이 없을 때만 200 과 이번 표시를 준다.
 * 되살리기 스크립트가 이 답을 보고 저장 막기를 풀므로, 덜 끝났는데 200 이 나가면 옛 표에 저장이 들어간다.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
import { pool } from "@/lib/db";
import { applySchemaOnStart } from "@/instrumentation-node";
import { GET } from "@/app/api/ready/route";

let up = false;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sql-ready-"));
beforeAll(async () => {
  up = await dbUp();
  fs.cpSync("sql", dir, { recursive: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  globalThis.__plant8SchemaReady = undefined;
});
afterAll(async () => {
  fs.rmSync(dir, { recursive: true });
  await pool().end();
});
const ask = async () => {
  const r = await GET();
  expect(r.headers.get("cache-control")).toBe("no-store");
  return [r.status, await r.text()];
};

describe("표 맞추기가 끝났는지 답하기", () => {
  it("표 맞추기가 끝나기 전에는 503", async () => {
    vi.stubEnv("SCHEMA_REFRESHED_AT", "t-1");
    expect(await ask()).toEqual([503, "not ready"]);
  });
  it("끝나면 이번 표시를 주고, 안 돈 파일이 있으면 다시 503 (로컬 DB)", async (ctx) => {
    if (!up) return ctx.skip();
    vi.stubEnv("SCHEMA_REFRESHED_AT", "t-1");
    await applySchemaOnStart();
    expect(await ask()).toEqual([200, "t-1"]);
    fs.writeFileSync(path.join(dir, "999_t_ready.sql"), "SELECT 1;");
    vi.stubEnv("SQL_DIR", dir);
    expect(await ask()).toEqual([503, "not ready"]);
  });
  it("표 맞추기가 실패하면 준비됐다고 적지 않는다", async () => {
    vi.stubEnv("SQL_DIR", path.join(dir, "none"));
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    vi.spyOn(process, "exit").mockImplementation(() => { throw new Error("exit"); });
    await expect(applySchemaOnStart()).rejects.toThrow("exit");
    expect(globalThis.__plant8SchemaReady).toBeUndefined();
  });
});
