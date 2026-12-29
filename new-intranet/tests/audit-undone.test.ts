/** 변경 기록을 적다 교착(1213)이 나면 삼키지 않는다: DB 가 본 저장까지 되돌렸으므로, 첫 기록이든 대신 남기는 「기록 실패」 줄이든 위로 던져 tx 가 다시 하게 한다 */
import { describe, expect, it, vi } from "vitest";
import type { PoolConnection } from "mysql2/promise";
import { audit } from "@/lib/audit";

vi.mock("@/lib/log", async (orig) => ({ ...(await orig<typeof import("@/lib/log")>()), logError: () => undefined }));

/** 변경 기록 INSERT 가 부를 때마다 차례로 그 번호의 오류를 내는 가짜 트랜잭션 연결 */
function conn(...errnos: number[]) {
  const run = async (o: string | { sql: string }) => {
    if (!/INSERT INTO app_audit_log/.test(typeof o === "string" ? o : o.sql)) return [[], []];
    const errno = errnos.shift();
    if (errno) throw Object.assign(new Error("x"), { errno, code: "X" });
    return [{ affectedRows: 1, insertId: 1 }, []];
  };
  return { query: run, execute: run } as unknown as PoolConnection;
}
const save = (c: PoolConnection) => audit({ neo_id: "__t", neo_name: "시험" }, { kind: "setting", action: "수정", title: "시험", detail: { note: "x" } } as never, c);

describe("변경 기록의 교착", () => {
  it("첫 기록·대신 남기는 기록 어느 쪽의 교착도 던지고, 다른 오류는 삼켜 저장을 살린다", async () => {
    await expect(save(conn(1213))).rejects.toMatchObject({ errno: 1213 });
    await expect(save(conn(1406, 1213))).rejects.toMatchObject({ errno: 1213 });
    await expect(save(conn(1406, 1406))).resolves.toBe(false);
    await expect(save(conn(1406))).resolves.toBe(false);
    await expect(save(conn())).resolves.toBe(true);
  });
});
