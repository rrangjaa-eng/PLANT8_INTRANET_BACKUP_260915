/**
 * 두 번 눌림 방지 표.
 * - 새 표를 맡길 때마다 이틀 지난 표를 지운다(가져오기 작업이 멈춘 전환 뒤에도 쌓이지 않게).
 * - 표는 만드는 저장과 같은 트랜잭션에 적힌다: 저장이 실패하면 표도 되돌아가 같은 표로 다시 저장할 수 있고,
 *   같은 표가 동시에 두 번 와도 한 번만 저장된다. 만든 화면 주소를 적어 두었다가 다시 오면 그 화면으로 보낸다.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/form" }) }));
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { firstTime, reply, run } from "@/lib/action";
import { FormError } from "@/lib/form";
import { keepResult } from "@/lib/once";
import { exec, one, pool, rows, tx } from "@/lib/db";
import { applySchema } from "@/lib/schema";

const OLD = "00000000-0000-4000-8000-0000000000aa";
const made: string[] = [OLD];
const HIT = "__t_once_hit";
const form = (t: string) => {
  const fd = new FormData();
  fd.set("_once", t);
  return fd;
};
const fresh = () => {
  const t = randomUUID();
  made.push(t);
  return t;
};
const hits = async (t: string) => Number((await one<{ n: number }>(`SELECT COUNT(*) n FROM ${HIT} WHERE token = ?`, [t]))?.n ?? 0);
/** 줄 「등록」과 같은 모양: 표를 맡기고 트랜잭션 하나로 저장한다. fail 이면 저장 트랜잭션 안에서 멈춘다 */
const addRow = (t: string, fail = false) =>
  reply([], async () => {
    if (!(await firstTime(form(t)))) return { ok: true, msg: "이미" };
    await tx(async (c) => {
      await exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c);
      if (fail) throw new FormError("그사이 승인이 났습니다");
    });
    return { ok: true, msg: "등록" };
  });
const urlOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "";
  } catch (e) {
    return String((e as { digest?: string }).digest ?? "");
  }
};

let up = false;
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await applySchema(pool());
  await exec(`CREATE TABLE IF NOT EXISTS ${HIT} (id INT AUTO_INCREMENT PRIMARY KEY, token VARCHAR(64)) ENGINE=InnoDB`);
});
afterAll(async () => {
  if (!up) return;
  await exec(`DELETE FROM app_submit_token WHERE token IN (${made.map(() => "?").join(",")})`, made);
  await exec(`DROP TABLE IF EXISTS ${HIT}`);
  await pool().end();
});

describe("두 번 눌림 방지 표", () => {
  it("표를 맡기면 이틀 지난 표가 지워지고, 저장과 함께 적힌 표는 두 번째에 「이미」", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("INSERT INTO app_submit_token (token, created_at) VALUES (?, '2020-01-01 00:00:00')", [OLD]);
    const t = fresh();
    expect(await addRow(t)).toEqual({ ok: true, msg: "등록" });
    expect(await rows("SELECT token FROM app_submit_token WHERE token = ?", [OLD])).toHaveLength(0);
    expect(await rows("SELECT token FROM app_submit_token WHERE token = ?", [t])).toHaveLength(1);
    expect(await addRow(t)).toMatchObject({ ok: true, msg: expect.stringMatching(/^이미 저장되었습니다.*첫 저장 결과: 등록$/) });
    expect(await hits(t)).toBe(1);
  });

  it("저장이 실패하면 표도 되돌아가, 같은 표로 다시 보내면 저장된다(예전엔 「이미 등록」만 뜨고 저장되지 않았다)", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    expect(await addRow(t, true)).toEqual({ ok: false, msg: "그사이 승인이 났습니다" });
    expect(await rows("SELECT token FROM app_submit_token WHERE token = ?", [t])).toHaveLength(0);
    expect(await addRow(t)).toEqual({ ok: true, msg: "등록" });
    expect(await hits(t)).toBe(1);
  });

  it("같은 표가 동시에 두 번 와도 한 번만 저장된다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    const out = await Promise.all([addRow(t), addRow(t), addRow(t)]);
    expect(out.every((r) => r.ok)).toBe(true);
    expect(await hits(t)).toBe(1);
  });

  it("그 자리 저장(reply): 응답이 끊겨 같은 표로 다시 보내면 한 번만 저장하고 첫 전송이 만든 화면의 주소를 돌려준다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    const send = () =>
      reply([], async () => {
        if (!(await firstTime(form(t)))) return { ok: true, msg: "이미" };
        await tx((c) => exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c));
        return { ok: true, msg: "복사했습니다.", href: "/things/9?msg=x" };
      });
    expect((await send()).href).toBe("/things/9?msg=x");
    const again = await send();
    expect(again.ok).toBe(true);
    expect(again.href).toMatch(/^\/things\/9\?msg=/);
    // 첫 저장의 안내(번호·빠진 것)도 다시 알린다: 응답을 못 받은 사람이다
    expect(decodeURIComponent(again.href!)).toContain("첫 저장 결과: 복사했습니다.");
    expect(again.msg).toContain("첫 저장 결과: 복사했습니다.");
    expect(await hits(t)).toBe(1);
  });
  it("폼 저장(run)은 다시 온 같은 표를 첫 전송이 만든 화면으로 보낸다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    const save = () =>
      run(form(t), async () => {
        if (!(await firstTime(form(t)))) redirect("/form?msg=x");
        await tx((c) => exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c));
        redirect("/things/7?msg=" + encodeURIComponent("등록했습니다."));
      });
    expect(await urlOf(save())).toContain("/things/7");
    expect((await one<{ u: string }>("SELECT made_url u FROM app_submit_token WHERE token = ?", [t]))?.u).toBe("/things/7");
    const again = await urlOf(save());
    expect(again).toContain("/things/7?msg=");
    expect(decodeURIComponent(again)).toContain("이미 저장되었습니다");
    expect(decodeURIComponent(again)).toContain("첫 저장 결과: 등록했습니다.");
    expect(await hits(t)).toBe(1);
  });

  it("저장 결과(keepResult)는 저장과 함께 적혀, 커밋 바로 뒤에 끊기거나 같은 전송이 동시에 와도 다시 온 쪽이 안다. 되돌려진 저장의 결과는 남지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    const send = (tok: string, fail?: "안" | "뒤") =>
      reply([], async () => {
        await firstTime(form(tok));
        const msg = await tx(async (c) => {
          await exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [tok], c);
          const m = keepResult(fail === "안" ? "되돌려질 결과" : "번호 [32001]", "/things/3?msg=x");
          if (fail === "안") throw new FormError("멈춤");
          return m;
        });
        if (fail === "뒤") throw new Error("커밋 뒤 서버가 끊김");
        return { ok: true, msg, href: "/things/3" };
      });
    expect(await send(t, "안")).toMatchObject({ ok: false });
    expect(await rows("SELECT token FROM app_submit_token WHERE token = ?", [t])).toHaveLength(0);
    expect(await send(t, "뒤")).toMatchObject({ ok: false });
    expect(await one("SELECT made_url, made_msg FROM app_submit_token WHERE token = ?", [t])).toEqual({ made_url: "/things/3", made_msg: "번호 [32001]" });
    const again = await send(t);
    expect(again).toMatchObject({ ok: true, msg: expect.stringContaining("첫 저장 결과: 번호 [32001]"), href: expect.stringContaining("/things/3?msg=") });
    expect(await hits(t)).toBe(1);
    const both = fresh();
    const out = await Promise.all([send(both), send(both), send(both)]);
    expect(out.every((r) => r.ok && r.msg.includes("번호 [32001]"))).toBe(true);
    expect(await hits(both)).toBe(1);
  });

  it("표를 맡기고 트랜잭션 없이 저장하면 시험에서 멈춘다(표가 적히지 않아 두 번 저장을 못 막는 실수)", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    const r = await reply([], async () => {
      await firstTime(form(t));
      await exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t]);
      return { ok: true, msg: "등록" };
    }).catch((e: Error) => ({ ok: false, msg: e.message }));
    expect(r.msg).toMatch(/db\.tx 를 쓰지 않아/);
  });
});
