/**
 * 시험 DB 판은 운영과 같아야 한다(tests/guard.ts). 판은 deploy/config.env DB_VERSION 한 곳에 있고,
 * GitHub 시험 DB 그림(워크플로 services.mysql.image)과 처음 설치(deploy/setup-gcp.sh)가 같은 판을 쓰는지 본다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cutoverLeft, dbVersionProblem, expectedDbVersion } from "./guard";

const ROOT = path.resolve(__dirname, "..");
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8");

describe("시험 DB 판 = 운영 DB 판", () => {
  it("판 읽기와 막을 판", () => {
    expect(expectedDbVersion("DB=X\nDB_VERSION=MYSQL_8_0\n")).toBe("8.0");
    expect(dbVersionProblem("8.0.46-0ubuntu0.24.04.6", "8.0")).toBeNull();
    expect(dbVersionProblem("8.0.41-google", "8.0")).toBeNull();
    expect(dbVersionProblem("10.11.6-MariaDB-0+deb12u1", "8.0")).toMatch(/MariaDB/);
    expect(dbVersionProblem("8.4.3", "8.0")).toMatch(/다릅니다/);
    expect(dbVersionProblem("5.7.44", "8.0")).toMatch(/다릅니다/);
  });

  it("전환 상태가 남은 DB 에서는 시작하지 않는다. 표가 없거나 전환하지 않은 상태면 시작한다", async () => {
    const conn = (table: boolean, status?: string) => ({ query: async (sql: string) => [/information_schema/.test(sql) ? (table ? [{}] : []) : status && !/canceled|failed/.test(status) ? [{ status }] : []] }) as never;
    expect(await cutoverLeft(conn(false), "x")).toBeNull();
    expect(await cutoverLeft(conn(true), "x")).toBeNull();
    expect(await cutoverLeft(conn(true, "canceled"), "x")).toBeNull();
    expect(await cutoverLeft(conn(true, "done"), "x")).toBe("done");
  });

  it("GitHub 시험 DB 그림이 config.env 의 판과 같다", () => {
    const wf = fs.readFileSync(path.join(ROOT, "..", ".github", "workflows", "deploy-intranet.yml"), "utf8");
    const images = [...wf.matchAll(/image:\s*mysql:([\d.]+)/g)].map((m) => m[1]);
    expect(images).toEqual([expectedDbVersion()]);
  });

  it("처음 설치는 config.env 의 판으로 DB 를 만든다(판 글자를 따로 적지 않는다)", () => {
    expect(read("deploy/setup-gcp.sh")).toContain('--database-version="$DB_VERSION"');
    expect(read("deploy/setup-gcp.sh")).not.toMatch(/MYSQL_\d+_\d+/);
  });
});
