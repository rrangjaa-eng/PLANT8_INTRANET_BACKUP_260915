/** 두 번 눌림 방지 표: 새 표를 적을 때마다 지난 표를 지운다(G7-02, 가져오기 작업이 멈춘 전환 뒤에도 쌓이지 않게) */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
import { randomUUID } from "node:crypto";
import { firstTime } from "@/lib/action";
import { exec, rows } from "@/lib/db";

const OLD = "00000000-0000-4000-8000-0000000000aa";
const made: string[] = [OLD];
const form = (t: string) => {
  const fd = new FormData();
  fd.set("_once", t);
  return fd;
};

let up = false;
beforeAll(async () => {
  up = await dbUp();
});
afterAll(async () => {
  if (!up) return;
  await exec(`DELETE FROM app_submit_token WHERE token IN (${made.map(() => "?").join(",")})`, made);
});

describe("두 번 눌림 방지 표", () => {
  it("새 표를 적으면 이틀 지난 표가 지워지고, 같은 표는 두 번째에 false", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("INSERT INTO app_submit_token (token, created_at) VALUES (?, '2020-01-01 00:00:00')", [OLD]);
    const t = randomUUID();
    made.push(t);
    expect(await firstTime(form(t))).toBe(true);
    expect(await rows("SELECT token FROM app_submit_token WHERE token = ?", [OLD])).toHaveLength(0);
    expect(await rows("SELECT token FROM app_submit_token WHERE token = ?", [t])).toHaveLength(1);
    expect(await firstTime(form(t))).toBe(false);
  });
});
