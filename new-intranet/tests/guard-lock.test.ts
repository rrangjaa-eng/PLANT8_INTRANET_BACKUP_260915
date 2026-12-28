/** 한 DB 에서 시험 두 벌이 함께 돌지 않는다(guard.ts 의 DB 이름 잠금): 한 줄짜리 표(app_setting 등)를 서로 덮어 엉뚱하게 실패했다. 로컬 DB에 닿지 않으면 건너뛴다. */
import mysql from "mysql2/promise";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { connectionOptions } from "@/lib/db";
import { dbUp } from "./dbUp";
import guard, { holdTestDb } from "./guard";

describe("시험 DB 하나에 시험 한 벌", () => {
  it("이 시험이 도는 동안 같은 DB 로 또 시작하면 까닭을 알리고 멈춘다", async (ctx) => {
    if (!(await dbUp())) return ctx.skip();
    await expect(guard()).rejects.toThrow(/같은 DB.*다른 시험이 돌고 있습니다/);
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
});
