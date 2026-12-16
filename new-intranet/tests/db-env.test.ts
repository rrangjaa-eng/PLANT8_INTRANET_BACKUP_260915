import { describe, expect, it } from "vitest";
import { missingDbEnv } from "@/lib/db";

describe("운영에서 DB 접속 설정이 빠지면 멈춘다 (2026-12-16 점검 A-15)", () => {
  const full = { NODE_ENV: "production", DB_SOCKET: "/cloudsql/x", DB_USER: "intranet", DB_PASSWORD: "p", DB_NAME: "PLANT8_INTRANET" } as NodeJS.ProcessEnv;
  it("운영: 다 있으면 통과, 빠진 값은 이름으로 알린다", () => {
    expect(missingDbEnv(full)).toEqual([]);
    expect(missingDbEnv({ ...full, DB_PASSWORD: "" })).toEqual(["DB_PASSWORD"]);
    expect(missingDbEnv({ ...full, DB_SOCKET: undefined })).toEqual(["DB_SOCKET(또는 DB_HOST)"]);
    expect(missingDbEnv({ ...full, DB_SOCKET: undefined, DB_HOST: "10.0.0.1" })).toEqual([]);
  });
  it("로컬·시험: 기본값을 그대로 쓴다", () => {
    expect(missingDbEnv({ NODE_ENV: "test" } as NodeJS.ProcessEnv)).toEqual([]);
  });
});
