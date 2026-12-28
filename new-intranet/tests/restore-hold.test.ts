/**
 * DB 되살리기 동안 저장 막기(src/lib/restoreHold.ts).
 *  - 표시 DB 이름 규칙이 restore-db.sh 가 쓰는 deploy/common.sh HOLD_DB 와 같다.
 *  - 표시 DB 가 있으면 웹 저장 검사(savesBlocked)가 안내를 돌려주고 가져오기 작업은 그 회차를 건너뛴다. 없으면 막지 않는다.
 *  - 표시를 운영 DB 밖에 둔다(되살리기가 운영 DB 를 지우고 다시 만들어도 남게).
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, one, pool } from "@/lib/db";
import { savesBlocked } from "@/lib/cutover";
import { HOLD_SUFFIX, LOADED_SUFFIX, RESTORE_HOLD_MSG, restoreHeld, restoreLoading } from "@/lib/restoreHold";

const read = (p: string) => fs.readFileSync(path.join(process.cwd(), p), "utf8");

describe("되살리기 표시 이름 규칙", () => {
  it("common.sh HOLD_DB 와 같은 이름을 본다", () => {
    expect(read("deploy/common.sh")).toContain(`HOLD_DB="\${DB}${HOLD_SUFFIX}"`);
    expect(read("deploy/restore-db.sh")).toContain(`LOADED_DB="\${HOLD_DB}${LOADED_SUFFIX.slice(HOLD_SUFFIX.length)}"`);
  });
  it("restore-db.sh 는 표시를 만든 뒤 운영 DB 를 지운다", () => {
    const sh = read("deploy/restore-db.sh");
    const create = sh.indexOf('databases create "$HOLD_DB"'), drop = sh.indexOf('databases delete "$DB"');
    expect(create).toBeGreaterThan(0);
    expect(drop).toBeGreaterThan(create);
    // 가져오기 작업이 표시를 보면 그 회차에 운영 DB 에 아무것도 하지 않는지는 tests/sync-job-flow.test.ts 가 실제로 돌려 본다
  });
});

describe("되살리는 동안 저장 막기 (로컬 DB)", () => {
  let up = false, hold = "";
  beforeAll(async () => {
    up = await dbUp();
    if (up) hold = `${(await one<{ d: string }>("SELECT DATABASE() d"))!.d}${HOLD_SUFFIX}`;
  });
  afterAll(async () => {
    if (up) await exec(`DROP DATABASE IF EXISTS \`${hold}\``);
    await pool().end();
  });

  it("표시 DB 가 있으면 저장마다 안내가 나오고, 지우면 풀린다", async (ctx) => {
    if (!up) return ctx.skip();
    await exec(`DROP DATABASE IF EXISTS \`${hold}\``);
    const before = await savesBlocked();
    expect(before).not.toBe(RESTORE_HOLD_MSG);
    expect(await restoreHeld()).toBe(false);

    await exec(`CREATE DATABASE \`${hold}\``);
    expect(await savesBlocked()).toBe(RESTORE_HOLD_MSG);
    expect(await restoreHeld()).toBe(true);
    expect(await restoreHeld(hold.slice(0, -HOLD_SUFFIX.length))).toBe(true);
    expect(await restoreHeld("다른_DB")).toBe(false);

    // 들여옴 표시가 생기기 전에는 새로 켜진 서버가 표를 건드리지 않고, 생기면 맞춘다
    const loaded = hold.slice(0, -HOLD_SUFFIX.length) + LOADED_SUFFIX;
    expect(await restoreLoading()).toBe(true);
    await exec(`CREATE DATABASE \`${loaded}\``);
    expect(await restoreLoading()).toBe(false);
    await exec(`DROP DATABASE \`${loaded}\``);

    await exec(`DROP DATABASE \`${hold}\``);
    expect(await restoreLoading()).toBe(false);
    expect(await savesBlocked()).toBe(before);
    expect(await restoreHeld()).toBe(false);
  });
});
