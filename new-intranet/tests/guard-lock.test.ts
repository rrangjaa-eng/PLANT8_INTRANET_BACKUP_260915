/** 한 DB 에서 시험 두 벌이 함께 돌지 않는다(guard.ts 의 DB 이름 잠금): 한 줄짜리 표(app_setting 등)를 서로 덮어 엉뚱하게 실패했다. 로컬 DB에 닿지 않으면 건너뛴다. */
import mysql from "mysql2/promise";
import { afterEach, describe, expect, inject, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { connectionOptions } from "@/lib/db";
import { dbUp, reach } from "./dbUp";
import guard, { holdTestDb, type TestLock } from "./guard";

describe("시험 DB 하나에 시험 한 벌", () => {
  it("이 시험이 도는 동안 같은 DB 로 또 시작하면 까닭을 알리고 멈춘다", async (ctx) => {
    if (!(await dbUp())) return ctx.skip();
    await expect(guard({ provide: () => {} })).rejects.toThrow(/같은 DB.*다른 시험이 돌고 있습니다/);
  });
  it("다른 이름의 DB 는 함께 돌 수 있고, 연결이 끝나면 풀린다", async (ctx) => {
    if (!(await dbUp())) return ctx.skip();
    const open = () => mysql.createConnection(connectionOptions({ database: undefined }));
    const [a, b] = [await open(), await open()];
    try {
      expect(await holdTestDb(a, "__guard_a")).toBe(true);
      expect(await holdTestDb(b, "__guard_a")).toBe(false);
      expect(await holdTestDb(b, "__guard_b")).toBe(true);
      await a.end();
      await expect.poll(() => holdTestDb(b, "__guard_a")).toBe(true);
    } finally {
      await b.end();
      a.destroy();
    }
  });
  describe("잠금을 쥐지 않은 채 DB 시험을 시작하지 않는다(재-23)", () => {
    afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
    it("시작할 때 닿지 않았으면 나중에 닿아도 DB 시험을 하지 않는다", async () => {
      vi.stubEnv("DB_PORT", "1");
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const got: TestLock[] = [];
      await guard({ provide: (_, v) => { got.push(v as TestLock); } });
      expect(got).toEqual([null]);
      expect(warn.mock.calls.flat().join()).toContain("DB 시험은 모두 건너뜁니다");
      vi.unstubAllEnvs();
      expect(await reach(null)).toBe(false);
    });
    it("쥔 연결이 끊겨 잠금이 풀렸거나 다른 시험이 쥐었으면 건너뛰지 않고 실패한다", async (ctx) => {
      if (!(await dbUp())) return ctx.skip();
      expect(await reach(inject("testLock"))).toBe(true);
      const c = await mysql.createConnection(connectionOptions({ database: undefined }));
      const lock = { id: c.threadId!, db: "__guard_c" };
      try {
        await expect(reach(lock)).rejects.toThrow(/잠금이 도중에 풀렸습니다/);
        await holdTestDb(c, lock.db);
        expect(await reach(lock)).toBe(true);
        await expect(reach({ ...lock, id: lock.id + 1 })).rejects.toThrow(/잠금이 도중에 풀렸습니다/);
      } finally {
        await c.end();
      }
      await expect.poll(() => reach(lock).catch((e: Error) => e.message)).toMatch(/잠금이 도중에 풀렸습니다/);
    });
  });
});
