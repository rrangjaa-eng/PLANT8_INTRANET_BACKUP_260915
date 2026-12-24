/**
 * 예전 서버 업로드 통로(scripts/sync-upload.ts)가 토큰이 틀린 올리기를 거절하면 오류로 남겨 서버 오류 경보가 알린다.
 * 토큰이 어긋나면 예전 인트라넷 자료가 더는 오지 않는데, 예전에는 401 만 돌려주고 아무 기록도 남기지 않았다.
 * 토큰 없이 온 요청(주소를 훑는 낯선 요청)은 경보를 울리지 않는다. 받은 토큰 글자는 기록에 적지 않는다.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handler } from "../scripts/sync-upload";

const TOKEN = "t".repeat(40);
async function post(auth?: string) {
  const errs: string[] = [], logs: string[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((m) => (errs.push(String(m)), true));
  vi.spyOn(console, "log").mockImplementation((m) => void logs.push(String(m)));
  const srv = http.createServer(handler("bucket", TOKEN)).listen(0);
  try {
    const port = (srv.address() as AddressInfo).port;
    const r = await fetch(`http://127.0.0.1:${port}/upload?name=20261224T000000Z.fp.txt`, { method: "POST", body: "x", headers: auth ? { Authorization: auth } : {} });
    return { status: r.status, errs, logs };
  } finally {
    srv.close();
  }
}

describe("업로드 토큰 거절 기록", () => {
  afterEach(() => vi.restoreAllMocks());
  it("틀린 토큰은 ERROR 로 남기고 토큰 글자는 적지 않는다", async () => {
    const r = await post("Bearer wrong-token-value-123");
    expect(r.status).toBe(401);
    expect(r.errs).toHaveLength(1);
    const line = JSON.parse(r.errs[0]);
    expect(line.severity).toBe("ERROR");
    expect(line.message).toMatch(/^\[upload\] 토큰이 맞지 않아 올리기를 거절함/);
    expect(r.errs[0]).not.toContain("wrong-token-value-123");
  });
  it("토큰 없는 요청은 오류로 남기지 않는다", async () => {
    const r = await post();
    expect(r.status).toBe(401);
    expect(r.errs).toEqual([]);
    expect(r.logs).toEqual(["토큰 없는 올리기 요청을 거절함"]);
  });
  it("서버 오류 경보가 업로드 통로의 ERROR 도 본다", () => {
    const j = fs.readFileSync(path.join(process.cwd(), "deploy/alerts/server-errors.json"), "utf8");
    expect(j).toContain('resource.labels.service_name=\\"__UPLOAD_SVC__\\"');
  });
});
