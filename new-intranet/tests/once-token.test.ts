/**
 * 두 번 눌림 방지 표.
 * - 새 표를 맡길 때마다 이틀 지난 표를 지운다(가져오기 작업이 멈춘 전환 뒤에도 쌓이지 않게).
 * - 표는 만드는 저장과 같은 트랜잭션에 적힌다: 저장이 실패하면 표도 되돌아가 같은 표로 다시 저장할 수 있고,
 *   같은 표가 동시에 두 번 와도 한 번만 저장된다. 만든 화면 주소를 적어 두었다가 다시 오면 그 화면으로 보낸다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-p8-path": "/form" }) }));
import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { claimRow, dbMessage, firstTime, noteRow, newOnce, reply, run, usedRow } from "@/lib/action";
import { isOnceToken as isToken, newOnceToken as newToken } from "@/lib/onceToken";
import { FormError } from "@/lib/form";
import { DuplicateSubmit, holdToken, keepResult } from "@/lib/once";
import { movedAway } from "@/components/FormKeeper";
import { sendDone, sendToken, sentValues } from "@/components/sendOnce";
import { exec, nowKst, one, pool, PoolBusy, rows, tx } from "@/lib/db";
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

describe("저장을 마쳤다는 DB 의 답이 끊겼을 때", () => {
  /** really: 끊기기 전에 저장이 끝났는가. held: 표가 있는 저장인가 */
  const cut = (t: string, really: boolean, held = true, before?: () => Promise<unknown>) =>
    reply([], async () => {
      if (held && !(await firstTime(form(t)))) return { ok: true, msg: "이미" };
      await tx(async (c) => {
        await exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c);
        const real = c.commit.bind(c);
        c.commit = async () => {
          c.commit = real;
          await (really ? real() : c.rollback());
          await before?.();
          throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", fatal: true });
        };
      });
      return { ok: true, msg: "등록" };
    });
  it("저장이 끝났으면 저장됐다고 답한다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    expect(await cut(t, true)).toMatchObject({ ok: true, msg: "등록" });
    expect(await hits(t)).toBe(1);
  });
  it("저장되지 않았으면 그렇게 알리고, 같은 표로 다시 저장할 수 있다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    const r = await cut(t, false);
    expect(r.ok).toBe(false);
    // 저장되지 않은 것을 확인했다: 「확인하지 못했다」고 알리지 않고, 표가 쓰인 것으로도 답하지 않는다
    expect(r.msg).toMatch(/서버 연결이 잠깐 끊겼습니다/);
    expect(r.settled).toBeUndefined();
    expect(await addRow(t)).toMatchObject({ ok: true, msg: "등록" });
    expect(await hits(t)).toBe(1);
  });
  /** 저장됐는지 확인하는 연결이 한 번 실패하게 */
  const blind = async () => void vi.spyOn(pool(), "getConnection").mockRejectedValueOnce(Object.assign(new Error("끊김"), { code: "ECONNREFUSED" }));
  it.each([["저장됨", true], ["되돌려짐", false]])("확인하는 질의까지 실패하면 모른다고 알리고, 같은 표로 다시 보내면 한 번만 저장된다(%s)", async (_n, really) => {
    if (!up) return expect(up).toBe(false);
    const t = fresh();
    const r = await cut(t, really, true, blind);
    expect(r).toMatchObject({ ok: false, msg: expect.stringContaining("확인하지 못했습니다") });
    expect(r.settled).toBeUndefined();
    expect(await addRow(t)).toMatchObject({ ok: true, settled: true });
    expect(await hits(t)).toBe(1);
  });
  it("되돌려진 사이 같은 표의 다른 전송이 저장했으면, 되돌려진 제 결과가 아니라 저장된 쪽의 결과로 답한다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    const other = () => reply([], async () => {
      await firstTime(form(t));
      const msg = await tx(async (c) => {
        await exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c);
        return keepResult("다른 전송이 저장", undefined, 42);
      });
      return { ok: true, msg, num: 42 };
    });
    const r = await cut(t, false, true, other);
    expect(r).toMatchObject({ ok: true, settled: true, num: 42, msg: expect.stringContaining("첫 저장 결과: 다른 전송이 저장") });
    // 저장된 쪽이 적은 결과를 되돌려진 쪽이 덮지 않는다
    expect(await one("SELECT made_msg, made_ref FROM app_submit_token WHERE token = ?", [t])).toEqual({ made_msg: "다른 전송이 저장", made_ref: "42" });
    expect(await hits(t)).toBe(1);
  });
  it("확인할 표가 없는 저장은 저장 안 됐다고 단정하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const r = await cut(fresh(), true, false);
    expect(r.ok).toBe(false);
    expect(r.settled).toBeUndefined();
    expect(r.msg).toMatch(/저장됐는지 확인하지 못했습니다/);
  });
});

describe("답이 끊긴 뒤 다시 보내기: 첫 전송이 어떻게 됐든, 다시 보낸 것이 어떻게 끝나든 한 번만 저장된다", () => {
  const KIND = "copy:t";
  const boom = (code: string) => Object.assign(new Error(code), { code });
  type How = { name?: string; stop?: "거절" | "표 보기 전 오류" | "로그인"; gate?: Promise<void>; undo?: boolean };
  const send = (t: string, o: How = {}) => {
    const fd = form(t);
    fd.set("name", o.name ?? "가");
    return reply([], async () => {
      if (o.stop === "로그인") redirect("/login");
      if (o.stop === "표 보기 전 오류") throw boom("POOL_WAIT_TIMEOUT");
      if (!(await firstTime(fd))) return { ok: true, msg: "이미" };
      if (o.stop === "거절") throw new FormError("사유를 입력해 주세요");
      const msg = await tx(async (c) => {
        await exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c);
        await o.gate;
        if (o.undo) throw boom("ECONNRESET");
        return keepResult("복사했습니다.", undefined, 7);
      });
      return { ok: true, msg, num: 7 };
    });
  };
  /** 화면(useAsk·LineCopy)이 하는 일: 표를 받아 보내고, 답이 오면 알린다 */
  const click = async (o: How = {}) => {
    const t = sendToken(KIND, { name: o.name ?? "가" });
    made.push(t);
    let r: Awaited<ReturnType<typeof send>> | null = null;
    try {
      r = await send(t, o);
    } catch (e) {
      if (!movedAway(e)) throw e;
    }
    if (r) sendDone(t, r);
    return { t, r };
  };
  let was: string | undefined;
  const blocked = async (on: boolean) => {
    if (on) was = (await one<{ status: string }>("SELECT status FROM app_cutover WHERE id = 1"))?.status;
    if (on) await exec("INSERT INTO app_cutover (id, status) VALUES (1, 'requested') ON DUPLICATE KEY UPDATE status = 'requested'");
    else if (was) await exec("UPDATE app_cutover SET status = ? WHERE id = 1", [was]);
    else await exec("DELETE FROM app_cutover WHERE id = 1");
  };
  const FIRST = ["저장됨", "되돌려짐", "처리 중"] as const;
  const AGAIN = ["같은 내용", "수정한 내용", "거절", "저장 막힘", "표 보기 전 오류", "로그인"] as const;
  it.each(FIRST.flatMap((f) => AGAIN.map((a) => [f, a] as const)))("첫 전송 %s × 다시 보냄 %s", async (first, again) => {
    if (!up) return expect(up).toBe(false);
    const t = sendToken(KIND, { name: "가" }); // 첫 전송: 답이 오지 않으므로 화면은 아무것도 버리지 않는다
    made.push(t);
    let open = () => {};
    const gate = first === "처리 중" ? new Promise<void>((r) => (open = r)) : undefined;
    const sent = send(t, { gate, undo: first === "되돌려짐" });
    if (gate) await new Promise((r) => setTimeout(r, 100));
    else await sent;

    if (again === "저장 막힘") await blocked(true);
    const second = click(again === "수정한 내용" ? { name: "나" } : again === "같은 내용" || again === "저장 막힘" ? {} : { stop: again });
    if (gate && (again === "같은 내용" || again === "수정한 내용")) {
      await new Promise((r) => setTimeout(r, 100));
      open();
    }
    const { t: t2, r } = await second.finally(() => (again === "저장 막힘" ? blocked(false) : undefined));
    expect(t2).toBe(t);
    const saved = first !== "되돌려짐";
    if (again === "수정한 내용" && saved) expect(r).toMatchObject({ ok: false, settled: true, changed: true, msg: expect.stringContaining("두 번 등록되지 않게") });
    else if (again === "같은 내용" || again === "수정한 내용") expect(r).toMatchObject({ ok: true, settled: true, num: 7 });
    else if (again === "거절" && first === "저장됨") expect(r).toMatchObject({ ok: true, settled: true, num: 7 }); // 이미 저장됐으면 검사보다 먼저 안다
    else {
      if (again === "로그인") expect(r).toBeNull();
      else expect(r!.ok).toBe(false);
      expect(r?.settled).toBeUndefined();
      expect(sentValues(KIND)).toEqual({ name: "가" });
      open();
      await sent;
      // 한 번 더 누른다: 같은 표라 둘이 되지 않는다
      const last = await click();
      expect(last.t).toBe(t);
      expect(last.r).toMatchObject({ ok: true, settled: true, num: 7 });
    }
    await sent;
    expect(await hits(t)).toBe(1);
    expect(sentValues(KIND)).toBeNull();
  });
  it("이미 저장된 표인데 첫 저장의 결과를 읽다 실패하면, 확인됐다고 답하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    await send(t);
    const r = await reply([], async () => {
      vi.spyOn(pool(), "getConnection").mockRejectedValueOnce(Object.assign(boom("ECONNREFUSED")));
      throw new DuplicateSubmit(t);
    });
    expect(r).toMatchObject({ ok: false, msg: expect.stringMatching(/서버 연결이 잠깐 끊겼습니다/) });
    expect(r.settled).toBeUndefined();
    expect(await send(t)).toMatchObject({ ok: true, settled: true, num: 7 });
  });
});

describe("저장이 실패해 화면으로 돌아갈 때", () => {
  it("비밀번호를 적었던 폼이면 다시 적으라고 알리고, 적지 않았으면 말하지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const fail = async (pass: string) => {
      const fd = new FormData();
      fd.set("neo_pass", pass);
      return decodeURIComponent((await urlOf(run(fd, async () => { throw new FormError("막힘"); }))).replace(/\+/g, " "));
    };
    expect(await fail("abcd1234")).toContain("비밀번호는 다시 채워지지 않으니");
    expect(await fail("")).not.toContain("비밀번호");
  });
});

describe("두 번 눌림 방지 표", () => {
  it("표를 맡기면 90일 지난 표가 지워지고, 저장과 함께 적힌 표는 두 번째에 「이미」", async (ctx) => {
    if (!up) return ctx.skip();
    await exec("INSERT INTO app_submit_token (token, created_at) VALUES (?, '2020-01-01 00:00:00')", [OLD]);
    const t = fresh();
    expect(await addRow(t)).toEqual({ ok: true, msg: "등록", settled: true });
    expect(await rows("SELECT token FROM app_submit_token WHERE token = ?", [OLD])).toHaveLength(0);
    expect(await rows("SELECT token FROM app_submit_token WHERE token = ?", [t])).toHaveLength(1);
    expect(await addRow(t)).toMatchObject({ ok: true, msg: expect.stringMatching(/이미 저장되었습니다.*첫 저장 결과: 등록/) });
    expect(await hits(t)).toBe(1);
  });

  it("저장이 실패하면 표도 되돌아가, 같은 표로 다시 보내면 저장된다(예전엔 「이미 등록」만 뜨고 저장되지 않았다)", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    expect(await addRow(t, true)).toEqual({ ok: false, msg: "그사이 승인이 났습니다" });
    expect(await rows("SELECT token FROM app_submit_token WHERE token = ?", [t])).toHaveLength(0);
    expect(await addRow(t)).toEqual({ ok: true, msg: "등록", settled: true });
    expect(await hits(t)).toBe(1);
  });

  it("전환 때 남는 자료(리저브 장부)를 만드는 저장은 표에 그 표시를 저장과 함께 적는다. 리저브 등록은 모두 그렇게 부른다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const kept of [true, false]) {
      const t = fresh();
      await reply([], async () => {
        await firstTime(form(t), { kept });
        await tx((c) => exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c));
        return { ok: true, msg: "" };
      });
      expect(await one("SELECT kept, made_url FROM app_submit_token WHERE token = ?", [t])).toEqual({ kept: kept ? 1 : 0, made_url: null });
    }
    const src = fs.readFileSync("src/app/(app)/reserve/actions.ts", "utf8");
    expect(src.match(/firstTime\(fd, \{ kept: true \}\)/g)?.length).toBe(src.match(/firstTime\(/g)?.length);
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
    // 저장은 끝났으므로 「저장하지 못했습니다」로 답하지 않는다: 그 말을 믿고 새로 등록하면 둘이 된다
    expect(await send(t, "뒤")).toMatchObject({ ok: true, settled: true, msg: expect.stringMatching(/^저장했습니다\. 다만 .*저장 결과: 번호 \[32001\]/), href: "/things/3?msg=x" });
    expect(await one("SELECT made_url, made_msg FROM app_submit_token WHERE token = ?", [t])).toEqual({ made_url: "/things/3", made_msg: "번호 [32001]" });
    const again = await send(t);
    expect(again).toMatchObject({ ok: true, msg: expect.stringContaining("첫 저장 결과: 번호 [32001]"), href: expect.stringContaining("/things/3?msg=") });
    expect(await hits(t)).toBe(1);
    const both = fresh();
    const out = await Promise.all([send(both), send(both), send(both)]);
    expect(out.every((r) => r.ok && r.msg.includes("번호 [32001]"))).toBe(true);
    expect(await hits(both)).toBe(1);
  });

  it("답이 끊긴 뒤 고쳐서 같은 표로 다시 보내면, 저장된 것처럼 알리지 않는다(5차 검토 51)", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    const save = (name: string) => {
      const fd = form(t);
      fd.set("name", name);
      return run(fd, async () => {
        if (!(await firstTime(fd))) redirect("/form?msg=x");
        await tx((c) => exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c));
        redirect("/things/8?msg=ok");
      });
    };
    await urlOf(save("가"));
    const changed = decodeURIComponent(await urlOf(save("나")));
    // 처음 것의 화면이 아니라 고친 내용이 있는 폼으로 돌아가, 따로 하나 더 등록할지 묻는다(again)
    expect(changed).toMatch(/;\/form\?error=.*첫 저장 결과: ok.*&again=1;/);
    expect(changed).toContain("처음 것과 달라, 두 번 등록되지 않게 저장하지 않았습니다");
    expect(decodeURIComponent(await urlOf(save("가")))).toContain("/things/8?msg=이미 저장되었습니다");
    expect(await hits(t)).toBe(1);
  });

  it("거절하며 돌려보낼 때 이 표로 저장된 것이 없음을 확인했으면 주소로 알린다(free). 표를 보기 전이거나 저장됐는지 모르면 알리지 않는다(삼-03)", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    const stop = (e: Error, look = true) => urlOf(run(form(t), async () => { if (look) await firstTime(form(t)); throw e; }));
    const err = (code: string) => Object.assign(new Error(code), { code });
    for (const e of [new FormError("사유를 입력해 주세요"), err("ER_DATA_TOO_LONG")]) expect(await stop(e), e.message).toMatch(/error=.*&free=1;/);
    for (const e of [err("COMMIT_UNKNOWN"), err("ECONNRESET")]) expect(await stop(e), e.message).toMatch(/error=(?!.*free=)/);
    expect(await stop(new FormError("막힘"), false)).not.toContain("free=1");
    // 이미 저장된 표는 거절이 아니라 첫 저장의 결과로 답한다. 처음 보낸 날짜 그대로면 묻지 않고, 사람이 날짜를 고쳤으면 묻는다
    const save = (date: string) => {
      const fd = form(t);
      fd.set("issue_date", date);
      return urlOf(run(fd, async () => {
        if (!(await firstTime(fd))) redirect("/form?msg=x");
        await tx((c) => exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c));
        redirect("/things/8?msg=ok");
      }));
    };
    await save("2026-12-28");
    expect(decodeURIComponent(await save("2026-12-28"))).toContain("/things/8?msg=이미 저장되었습니다");
    expect(await save("2026-12-29")).toMatch(/&again=1;/);
    expect(await hits(t)).toBe(1);
  });

  it("저장된 것이 없음을 읽어 확인하지 못했거나 앞 전송이 아직 저장하는 중이면 free 를 알리지 않는다(사-04)", async (ctx) => {
    if (!up) return ctx.skip();
    const stop = (t: string, e: Error = new FormError("거절")) => urlOf(run(form(t), async () => { await firstTime(form(t)); throw e; }));
    // 저장된 표인지 읽는 순간 연결을 기다리다 한도를 넘겼다: 표는 맡긴 채이고, 실은 저장돼 있다
    const saved = fresh();
    await exec("INSERT INTO app_submit_token (token, created_at) VALUES (?, '2099-01-01 00:00:00')", [saved]);
    const busy = await urlOf(run(form(saved), async () => { holdToken(saved, "s"); throw new PoolBusy(); }));
    expect(busy).toMatch(/error=(?!.*free=)/);
    // 글도 같은 판단이다: 저장돼 있는데 「저장되지 않았으니」라고 하지 않는다. 표를 맡기기 전(관문)에 멈춘 것도, 줄의 「등록」도 같다(오-02)
    const row = await reply([], async () => { await usedRow(saved, "s"); throw new PoolBusy(); }, saved);
    const before = await urlOf(run(form(saved), async () => { throw new PoolBusy(); }));
    for (const said of [busy, before].map(decodeURIComponent).concat(row.msg)) {
      expect(said).toContain("요청이 많아");
      expect(said).toMatch(/저장됐는지 확인하지 못했으니.*두 번 저장되지는 않습니다/);
      expect(said).not.toMatch(/저장되지 않았으니|저장하지 못했습니다/);
    }
    // 어떤 DB 오류든 같다. 이번에 적은 값을 DB가 거부한 글(1406 등)만 이번 것을 말한다(육-02)
    for (const e of [{ code: "ER_QUERY_INTERRUPTED", errno: 1317 }, { errno: 1049 }, { errno: 1205 }, { errno: 1213 }, { code: "ECONNREFUSED" }, { code: "SAVE_EXPIRED" }, {}]) {
      const gate = await urlOf(run(form(saved), async () => { throw Object.assign(new Error("x"), e); }));
      const line = await reply([], async () => { throw Object.assign(new Error("x"), e); }, saved);
      for (const said of [decodeURIComponent(gate), line.msg]) {
        expect(said, JSON.stringify(e)).toMatch(/저장됐는지 확인하지 못했/);
        expect(said, JSON.stringify(e)).not.toMatch(/저장되지 않았으니|저장하지 못했습니다/);
      }
    }
    // 없음을 확인했거나 등록이 아니면 저장되지 않았다고 분명히 알린다
    const none = await stop(fresh(), new PoolBusy());
    expect(none).toContain("free=1");
    for (const said of [none, await urlOf(run(new FormData(), async () => { throw new PoolBusy(); }))]) expect(decodeURIComponent(said)).toContain("저장되지 않았으니");
    // 같은 표의 앞 전송이 표를 적고 아직 확정하지 않았다
    const t = fresh(), c = await pool().getConnection();
    try {
      await c.beginTransaction();
      await c.query("INSERT INTO app_submit_token (token, created_at) VALUES (?, '2099-01-01 00:00:00')", [t]);
      // 표를 보는 데(firstTime)는 확정 전이라 보이지 않는다
      expect(await stop(t)).toMatch(/error=(?!.*free=)/);
      await c.rollback();
      expect(await stop(t)).toContain("free=1");
    } finally {
      await c.rollback();
      c.release();
    }
    // 앞 전송이 관문만 지나고 아직 표를 적지 않았다. 오래된 표시는 세지 않는다
    const id = fresh();
    try {
      await exec("INSERT INTO app_save_running (id, started_at) VALUES (?, ?)", [id, nowKst()]);
      expect(await stop(t)).toMatch(/error=(?!.*free=)/);
      await exec("UPDATE app_save_running SET started_at = '2020-01-01 00:00:00' WHERE id = ?", [id]);
      expect(await stop(t)).toContain("free=1");
    } finally {
      await exec("DELETE FROM app_save_running WHERE id = ?", [id]);
    }
  });

  it("고쳐서 다시 보낸 것은 묻고 「예」면 새 표로 하나 더 등록된다. 묻지 않고는 몇 번을 눌러도 등록되지 않는다", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh(), other = fresh();
    const save = (token: string, name: string, single = false) => {
      const fd = form(token);
      fd.set("name", name);
      return run(fd, async () => {
        if (!(await firstTime(fd, { single }))) redirect("/form?msg=x");
        await tx((c) => exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [token], c));
        redirect("/things/8?msg=ok");
      });
    };
    await urlOf(save(t, "가"));
    for (let i = 0; i < 2; i++) expect(await urlOf(save(t, "나"))).toContain("again=1");
    expect(await urlOf(save(other, "나"))).toContain(";/things/8?msg=ok;");
    expect([await hits(t), await hits(other)]).toEqual([1, 1]);
    // 하나 더 만들 수 없는 저장(이미 페이먼트로 묶인 항목 등)은 묻지 않고 처음 것의 화면으로 보낸다
    expect(decodeURIComponent(await urlOf(save(t, "나", true)))).toMatch(/;\/things\/8\?error=(?!.*again=)/);
  });

  it("사람이 고치지 않은 것(돌아갈 주소)만 달라졌으면 묻지 않는다. 순서가 다르면 다른 내용이다", async (ctx) => {
    if (!up) return ctx.skip();
    const save = (t: string, v: Record<string, string>) => {
      const fd = form(t);
      for (const [k, x] of Object.entries(v)) fd.set(k, x);
      return run(fd, async () => {
        if (!(await firstTime(fd))) redirect("/form?msg=x");
        await tx((c) => exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c));
        redirect("/things/8?msg=ok");
      });
    };
    const t = fresh();
    await urlOf(save(t, { title: "가", back: "/cards?year=2026", align: "5" }));
    // 되채우기가 보낸 순서(5)를 돌려 놓는다(tests/form-keeper-run). 새 화면의 다음 순서를 따로 보내지 않는다(사-02)
    expect(decodeURIComponent(await urlOf(save(t, { title: "가", back: "/cards", align: "5" })))).toContain("/things/8?msg=이미 저장되었습니다");
    for (const v of [{ align: "9" }, { align: "" }, { title: "나" }]) expect(await urlOf(save(t, { title: "가", align: "5", ...v })), JSON.stringify(v)).toContain("again=1");
    expect(await hits(t)).toBe(1);
  });

  it("표를 맡기고 트랜잭션 없이 저장하면 시험에서 멈춘다(표가 적히지 않아 두 번 저장을 못 막는 실수)", async (ctx) => {
    if (!up) return ctx.skip();
    const t = fresh();
    const r = await reply([], async () => {
      await firstTime(form(t));
      await exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t]);
      return { ok: true, msg: "등록" };
    }).catch((e: Error) => ({ ok: false, msg: e.message }));
    expect(r.msg).toMatch(/db\.tx 를 사용하지 않아/);
  });
});

describe("새로 등록하는 저장은 겹침·사용 중지 검사보다 먼저 두 번째 전송인지 본다", () => {
  // 순서가 거꾸로면, 저장된 뒤 같은 전송이 다시 왔을 때 방금 내가 등록한 것과 겹친다는 오류가 뜬다
  const APP = path.resolve(__dirname, "../src/app/(app)");
  for (const f of ["partners", "clients", "cards", "cards/master", "settings/categories", "ledger", "members"])
    it(f, () => {
      const fns = fs.readFileSync(path.join(APP, f, "actions.ts"), "utf8").split(/^export async function /m).filter((x) => x.includes("firstTime(fd"));
      expect(fns.length).toBeGreaterThan(0);
      for (const x of fns) {
        const before = x.slice(0, x.indexOf("firstTime(fd"));
        expect([x.slice(0, 20), before.match(/await (\w+Taken|stoppedCardNote|cateChoiceNote|stoppedPartnerNote|getMemberById)\(/)?.[1]]).toEqual([x.slice(0, 20), undefined]);
      }
    });
});

/**
 * 저장됐는지는 표가 아니라 업무 내용을 적은 트랜잭션이 커밋됐는지로 안다(once.noteSaved). 고치기·결재에는 표가 없어,
 * 저장한 뒤 안내를 만들다 실패하면 저장하지 못했다고 알렸다(모은 검토 13)
 */
describe("저장한 뒤의 일이 실패했을 때의 답", () => {
  const write = (t: string) => tx((c) => exec(`INSERT INTO ${HIT} (token) VALUES (?)`, [t], c));
  const boom = () => { throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }); };
  /** 화면을 옮기는 저장(run)과 그 자리 저장(reply)의 답을 같은 모양으로 */
  const both = async (fn: () => Promise<unknown>) => {
    const url = decodeURIComponent(await urlOf(run(null, async () => { await fn(); redirect("/things"); }, "/things")));
    const r = await reply([], async () => { await fn(); return { ok: true, msg: "됨" }; });
    return [{ ok: !url.includes("error="), msg: url }, r];
  };
  it("로그인하다 난 오류는 저장을 말하지 않고, 어떤 오류 글도 적던 것을 다시 채웠다고 하지 않는다: 확인 칸·숨은 값만 있는 단추는 채우지 않는다(칠-05, 팔-06)", async () => {
    const at = async (fd: FormData | null, what?: string) => decodeURIComponent(await urlOf(run(fd, async () => boom(), "/form", { what })));
    const login = await at(new FormData(), "로그인");
    expect(login).toContain("로그인하지 못했습니다");
    expect(login).not.toMatch(/저장|다시 채/);
    for (const fd of [null, new FormData()]) expect(await at(fd)).not.toMatch(/다시 채/);
    for (const e of [{ errno: 1205 }, { errno: 1213 }, { errno: 1049 }, { code: "ECONNREFUSED" }, { code: "ECONNRESET" }, {}])
      for (const unread of [false, true]) expect(dbMessage(e, unread)).not.toMatch(/다시 채/);
  });
  it("표 없는 저장(고치기·결재)도 저장된 것은 저장됐다고 답한다", async (ctx) => {
    if (!up) return ctx.skip();
    for (const r of await both(async () => { await write(fresh()); boom(); })) {
      expect(r.ok).toBe(true);
      expect(r.msg).toMatch(/저장했습니다\. 다만 저장한 뒤 처리에서 오류가 났습니다\. 화면을 새로 불러와/);
      expect(r.msg).not.toMatch(/다시 등록하지/);
    }
    // 저장한 뒤 까닭이 있는 거절(FormError)이 나도 저장되지 않은 것처럼 알리지 않는다
    for (const r of await both(async () => { await write(fresh()); throw new FormError("볼 수 없는 자료입니다."); })) expect(r.msg).toMatch(/저장했습니다\. 다만 .*볼 수 없는 자료입니다/);
  });
  it("아무것도 저장하지 않은 트랜잭션 뒤의 오류는 저장됐다고 하지 않는다: 읽기만, 바뀐 것 없음, 잠그기만, 되돌려짐", async (ctx) => {
    if (!up) return ctx.skip();
    const { holdTeams, keepTeams } = await import("@/lib/repo/teamGate");
    const undone: string[] = [];
    const nothing: (() => Promise<unknown>)[] = [
      async () => undefined,
      () => tx((c) => one(`SELECT COUNT(*) n FROM ${HIT}`, [], c)),
      () => tx((c) => exec(`DELETE FROM ${HIT} WHERE token = 'none'`, [], c)),
      () => tx(holdTeams),
      () => tx(keepTeams),
      () => tx(async (c) => { await exec(`INSERT INTO ${HIT} (token) VALUES ('back')`, [], c); throw new Error("되돌림"); }).catch((e: Error) => { undone.push(e.message); }),
    ];
    for (const [i, no] of nothing.entries())
      for (const r of await both(async () => { await no(); boom(); })) {
        expect(r.ok, `${i}`).toBe(false);
        expect(r.msg, `${i}`).not.toMatch(/저장했습니다|일부만/);
      }
    expect(undone).toEqual(["되돌림", "되돌림"]);
  });
  it("앞의 것만 저장되고 뒤의 저장이 되돌려졌으면 저장했다고도 저장되지 않았다고도 하지 않고, 일부만 저장됐을 수 있다고 알린다", async (ctx) => {
    if (!up) return ctx.skip();
    const later: (() => Promise<unknown>)[] = [
      () => tx(async (c) => { await exec(`INSERT INTO ${HIT} (token) VALUES ('뒤')`, [], c); boom(); }),
      () => tx(async () => { throw new FormError("그사이 승인이 났습니다."); }),
      () => tx(async () => undefined, { name: "x", busy: () => new FormError("바쁨") }).then(() => tx(async () => boom())),
    ];
    for (const more of later)
      for (const r of await both(async () => { await write(fresh()); await more(); })) {
        expect(r.ok).toBe(false);
        expect(r.msg).toMatch(/일부만 저장되었을 수 있습니다/);
        expect(r.msg).not.toMatch(/저장했습니다|저장되지 않았으니/);
      }
    // 표가 있는 저장도 같다
    const t = fresh();
    expect(await reply([], async () => { await firstTime(form(t)); await write(t); await tx(async () => boom()); return { ok: true, msg: "됨" }; }))
      .toMatchObject({ ok: false, msg: expect.stringMatching(/일부만/) });
  });
});

describe("두 번 눌림 방지 표를 받는 동작", () => {
  // 서버만 표를 받게 바꾸고 화면에 넣지 않으면 그 단추는 늘 「저장 확인 표시가 빠져」로 막힌다(법인카드 목록의 「내 행사 아님」이 그랬다)
  // 저장 뒤 따로 적으면(action.noteMade) 그 사이 끊기거나 동시에 온 같은 전송이 첫 저장의 안내(풀린 승인·빈 계좌 등)를 듣지 못한다. 행동은 tests/first-result.test.ts
  it("표를 받는 저장은 모두 첫 결과를 저장과 같은 트랜잭션에 남긴다(keepResult)", () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const acts = walk(path.resolve(__dirname, "../src/app")).filter((f) => f.endsWith(".ts")).flatMap((f) =>
      fs.readFileSync(f, "utf8").split(/^export async function /m).slice(1).filter((x) => x.includes("firstTime(")));
    expect(acts.length).toBeGreaterThan(10);
    expect(acts.filter((x) => !x.includes("keepResult(")).map((x) => x.match(/^\w+/)![0])).toEqual([]);
  });
  it("그 동작을 부르는 화면은 모두 표를 함께 보낸다: 폼은 <Once />, 물음 창은 useAsk, 단추는 once 값", () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const files = walk(path.resolve(__dirname, "../src"));
    const need = files.filter((f) => /ctions\.ts$/.test(f)).flatMap((f) =>
      fs.readFileSync(f, "utf8").split(/^export async function /m).slice(1).filter((x) => /firstTime\(fd[,)]/.test(x)).map((x) => x.match(/^\w+/)![0]));
    expect(need).toEqual(expect.arrayContaining(["returnCard", "saveLinesBulk", "copyLine"]));
    // 물음 창으로 부르는 동작의 표는 useAsk 가 붙인다
    expect(fs.readFileSync(path.resolve(__dirname, "../src/components/useAsk.ts"), "utf8")).toContain('fd.set("_once", once);');
    // 만들기와 고치기를 함께 하는 동작을 고치기로만 부르는 폼(고칠 번호를 보낸다)
    const editOnly = ["saveReserve reserve/[id]/page.tsx"];
    const used = new Set<string>(), missing: string[] = [];
    for (const f of files.filter((x) => x.endsWith(".tsx"))) {
      const src = fs.readFileSync(f, "utf8");
      for (const m of src.matchAll(/action=\{([^}]*)\}/g)) {
        const name = need.find((k) => new RegExp(`\\b${k}\\b`).test(m[1]));
        if (!name) continue;
        used.add(name);
        const body = src.slice(m.index).split(/<\/(?:ActionForm|form)>/)[0];
        const at = `${name} ${path.relative(path.join(__dirname, "../src/app/(app)"), f)}`;
        if (!body.includes("<Once />") && !(editOnly.includes(at) && body.includes('name="id"'))) missing.push(at);
      }
      for (const name of need) {
        if (new RegExp(`useAsk\\([^\\n]*, ${name}, `).test(src)) used.add(name);
        // 단추가 폼 없이 직접 부르는 동작: 보내는 값에 표(once)가 있어야 한다
        for (const m of src.matchAll(new RegExp(`\\b${name}\\((\\{[^}]*\\})\\)`, "g"))) {
          used.add(name);
          if (!/\bonce\b/.test(m[1])) missing.push(`${name} ${path.basename(f)}`);
        }
      }
    }
    expect(missing).toEqual([]);
    expect(need.filter((k) => !used.has(k))).toEqual([]);
  });
});

describe("표의 모양", () => {
  it("화면과 서버가 만드는 표는 받는 쪽이 아는 모양이다", () => {
    for (const t of [newToken(), newOnce(), randomUUID()]) expect(isToken(t), t).toBe(true);
    for (const t of ["", "row-1", "a".repeat(36), `${randomUUID()}x`]) expect(isToken(t), t).toBe(false);
  });
  it("표가 없거나 모르는 모양이면 「처음 온 것」으로 보지 않고 거절한다(예전엔 받아서 두 번 등록됐다)", async (ctx) => {
    await expect(firstTime(new FormData())).rejects.toThrow(/저장 확인 정보/);
    await expect(firstTime(form("row-1"))).rejects.toThrow(/저장 확인 정보/);
    if (!up) return ctx.skip();
    await expect(tx((c) => claimRow("row-1", c, "a"))).rejects.toThrow(/저장 확인 정보/);
    const t = fresh();
    expect(await tx(async (c) => {
      const r = await claimRow(t, c, "a");
      await noteRow(t, 7, "등록했습니다.", c);
      return r;
    })).toMatchObject({ first: true });
    expect(await tx((c) => claimRow(t, c, "a"))).toEqual({ first: false, same: true, ref: "7", made: "등록했습니다." });
    // 고쳐서 다시 보냈다: 받지 않되, 저장된 것처럼 알리지 않게 다르다고 답한다. 처음 내용으로 되돌려 보내면 다시 같다(5차 검토 57)
    expect(await tx((c) => claimRow(t, c, "b"))).toMatchObject({ first: false, same: false });
    expect(await tx((c) => claimRow(t, c, "a"))).toMatchObject({ first: false, same: true });
  });
});
