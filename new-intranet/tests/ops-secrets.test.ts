/** 비밀 판 고정과 비밀 바꾸기(deploy/rotate-secret.sh)를 가짜 gcloud 로 돌림 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SECRETS_OK } from "@/lib/settings";
import { describe, expect, it } from "vitest";
import { DB, HOLD, LOCK, type Web, common, deployFn, read, ref, rotate, secretVer } from "./opsFakes";

describe("비밀 판 고정", () => {
  it("배포 명령에 :latest 가 없다(웹·가져오기 모두 secret_ver 로 판을 정한다)", () => {
    const sh = read("deploy/common.sh");
    for (const name of ["deploy_service", "deploy_job"]) {
      const fn = sh.match(new RegExp(`${name}\\(\\) \\{[\\s\\S]*?\\n\\}`))![0];
      expect(fn).not.toMatch(/:latest/);
      expect(fn).toMatch(/d="\$\(secret_ver DB_PASSWORD "\$SECRET_DB_PASS"\)"/);
      expect(fn).toContain("DB_PASSWORD=${SECRET_DB_PASS}:${d}");
    }
  });
  it("운영 웹이 쓰는 판을 그대로 이어 쓴다", () => {
    const r = secretVer([ref("DB_PASSWORD", "2"), ref("SESSION_SECRET", "7")], "9");
    expect(r.stdout).toBe("7");
  });
  it("운영 웹이 latest 면 지금 최신 판 번호로 고정한다", () => {
    expect(secretVer([ref("SESSION_SECRET", "latest")], "9").stdout).toBe("9");
    expect(secretVer(null, "4").stdout).toBe("4");
  });
  it("번호를 읽을 권한이 없으면 latest 로 두고 알린다(배포는 멈추지 않음)", () => {
    const r = secretVer([ref("SESSION_SECRET", "latest")], null);
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("latest");
    expect(r.stderr).toContain("rotate-secret.sh");
  });
  it("운영 웹이 있는데 상태를 읽지 못하면 최신 판으로 넘겨짚지 않고 배포를 멈춘다", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "secver-"));
    fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash\necho "$*" >> "${dir}/log"\ncase "$*" in "run services describe"*) echo UNAVAILABLE >&2; exit 1;; "sql databases list"*) echo mysql; exit 0;; esac\necho 9\n`, { mode: 0o755 });
    const r = spawnSync("bash", ["-c", `. "${common}"; lock_mine() { :; }; deploy_service --image=x`], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "" }, encoding: "utf8" });
    expect(r.status).not.toBe(0);
    expect(fs.readFileSync(path.join(dir, "log"), "utf8")).not.toContain("run deploy");
  });
});

describe("비밀 바꾸기 스크립트(rotate-secret.sh)를 가짜 gcloud 로 돌림", () => {
  const S = /^SECRET_SESSION=(.+)$/m.exec(read("deploy/config.env"))![1], D = /^SECRET_DB_PASS=(.+)$/m.exec(read("deploy/config.env"))![1];
  const base = (over: Partial<Web> = {}): Web => ({ env: { SESSION_SECRET: "3", DB_PASSWORD: "5" }, secrets: { [S]: 3, [D]: 5 }, ...over });

  it("session: 새 키와 예전 키를 함께 넣고, 서버의 확인 글을 본 뒤 예전 키를 뺀다", () => {
    const r = rotate("session", base());
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.now.env).toEqual({ SESSION_SECRET: "4", DB_PASSWORD: "5" });
    const c = r.calls;
    expect(c.indexOf(`SESSION_SECRET=${S}:4,SESSION_SECRET_PREV=${S}:3`)).toBeGreaterThan(0);
    expect(c.indexOf("logging read")).toBeLessThan(c.indexOf("--remove-secrets=SESSION_SECRET_PREV"));
    expect(c).toContain("revision_name=r-2");
    expect(read("deploy/rotate-secret.sh")).toContain(`SECRETS_OK="${SECRETS_OK}"`);
    expect(read("src/lib/secretBox.ts")).toContain("SESSION_SECRET_PREV");
  });
  it("session: 확인 글이 없으면 예전 키를 남기고 멈추고, 다시 돌리면 새 키를 또 만들지 않고 이어서 한다", () => {
    const stop = rotate("session", base(), { noLog: true });
    expect(stop.status).toBe(1);
    expect(stop.now.env).toEqual({ SESSION_SECRET: "4", DB_PASSWORD: "5", SESSION_SECRET_PREV: "3" });
    expect(stop.now.marks).toEqual({ "p8-session": "3-4-move" });
    const again = rotate("session", { ...stop.now, marks: stop.now.marks! });
    expect(again.status, again.stdout + again.stderr).toBe(0);
    expect(again.calls).not.toContain("versions add");
    expect(again.now.env).toEqual({ SESSION_SECRET: "4", DB_PASSWORD: "5" });
  });
  it("접속이 가장 새 버전으로 가고 있지 않으면(배포 실패·되돌림) 아무것도 바꾸지 않는다", () => {
    for (const what of ["session", "db", "pin"]) {
      const r = rotate(what, base({ pinned: true }));
      expect(r.status).toBe(1);
      expect(r.calls).not.toMatch(/versions add|set-password|services update|jobs update/);
    }
  });
  it("db: 예전 비밀번호도 함께 통하게 넣고, 웹과 가져오기를 옮긴 뒤 막는다", () => {
    const r = rotate("db", base());
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.now.env.DB_PASSWORD).toBe("6");
    const at = (re: RegExp) => r.calls.split("\n").findIndex((l) => re.test(l));
    const to6 = `DB_PASSWORD=[^ ,]*:6`;
    const order = [/--retain-password/, new RegExp(`services update .*${to6}`), new RegExp(`jobs update .*${to6}`), /executions list/, /--discard-dual-password/].map(at);
    expect(order[0], r.calls).toBeGreaterThan(-1);
    expect(order, r.calls).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });
  type Now = ReturnType<typeof rotate>["now"];
  const on = (n: Now): Web => ({ ...n, marks: n.marks ?? undefined });
  const alive = (n: Now) => { expect(n.db).toContain(`pw${n.env.DB_PASSWORD}`); expect(n.db).toContain(`pw${n.job}`); };
  // 기록을 적는 명령도 하나씩 끊어 본다
  const marks = ["-add", "-set", "-move", "-close", "--remove-labels"];
  it("db: 어느 단계에서 멈춰도(하기 전·한 뒤 답만 끊김) 웹·가져오기가 쓰는 비밀번호가 계속 통하고, 몇 번을 이어서 해도 새 판은 하나만 만든다", () => {
    const steps = [...marks, "versions add", "--retain-password", "services update ", "jobs update", "executions list", "--discard-dual-password"];
    const cross = ["--retain-password", "services update ", "jobs update", "--discard-dual-password"];
    for (const how of ["failOn", "failAfter"] as const)
      for (const first of steps)
        for (const second of how === "failOn" && cross.includes(first) ? cross : [first]) {
          const at = `${how}: ${first} → ${second}`;
          const stop = rotate("db", base(), { [how]: first });
          alive(stop.now);
          // 끝났다고 적은 답만 끊긴 것은 다시 읽어 끝난 것으로 안다. 다시 돌리라고 하면 비밀을 한 번 더 바꾼다
          if (how === "failAfter" && first === "--remove-labels") {
            expect(stop.status, stop.stdout).toBe(0);
            expect(stop.now).toMatchObject({ marks: {}, db: ["pw6"], lock: "" });
            continue;
          }
          expect(stop.status, at).not.toBe(0);
          const twice = rotate("db", on(stop.now), { [how]: second });
          alive(twice.now);
          // 그 단계를 다시 하지 않아 두 번째에 끝났으면 그 결과를, 아니면 한 번 더 이어서 한 결과를 본다
          const again = twice.status === 0 ? twice : rotate("db", on(twice.now));
          expect(again.status, `${at}: ${again.stdout}${again.stderr}`).toBe(0);
          expect(again.now, at).toMatchObject({ marks: {}, lock: "" });
          alive(again.now);
          expect(again.now.db, at).toHaveLength(1);
          expect(again.now.job).toBe(again.now.env.DB_PASSWORD);
          expect(again.now.secrets[D], at).toBe(6);
        }
  }, 300_000);
  it("명령이 실패로 답해도 안 바뀌었다고 단정하지 않는다: 웹·가져오기는 실제로 쓰는 판을 다시 읽어 알리고, 볼 수 없는 것은 이미 됐을 수 있다고 한다", () => {
    const cases: ["session" | "db", string, done: RegExp, not: RegExp, from?: Web][] = [
      ["session", "SESSION_SECRET_PREV=", /웹은 이미 새 판\(4판\)을 씁니다/, /웹은 아직 예전 판\(3판\)을 씁니다/],
      ["db", "services update ", /웹은 이미 새 판\(6판\)을 씁니다/, /웹은 아직 예전 판\(5판\)을 씁니다/],
      ["db", "--update-secrets", /자동 가져오기는 이미 새 판\(6판\)을 씁니다/, /자동 가져오기는 아직 예전 판\(5판\)을 씁니다/,
        base({ env: { SESSION_SECRET: "3", DB_PASSWORD: "6" }, secrets: { [S]: 3, [D]: 6 }, job: "5", db: ["pw6", "pw5"], marks: { "p8-db": "5-6-move" } })], // 웹까지 옮긴 뒤
      ["db", "--retain-password", /이미 들어갔을 수 있습니다/, /이미 들어갔을 수 있습니다/],
      ["db", "--discard-dual-password", /이미 막혔을 수 있습니다/, /이미 막혔을 수 있습니다/],
      ["db", "versions add", /이미 만들어졌으면/, /이미 만들어졌으면/],
    ];
    // 지금 판으로 고정돼 있어 준비 단계는 바꿀 것이 없다
    for (const [what, step, done, not, from] of cases)
      for (const [how, re] of [["failAfter", done], ["failOn", not]] as const) {
        const r = rotate(what, from ?? base(), { [how]: step });
        expect(r.status, `${how} ${step}`).toBe(1);
        expect(r.stdout, `${how} ${step}`).toMatch(re);
        expect(r.stdout).toContain("같은 명령을 다시 돌리");
        expect(r.stdout, `${how} ${step}`).not.toMatch(/바꾸지 못했습니다|옮기지 못했습니다|막지 못했습니다|넣지 못했습니다|만들지 못했습니다/);
      }
  }, 120_000);
  it("session: 어느 단계에서 멈춰도 새 키는 하나만 만들고, 끝까지 확인한 뒤에만 기록을 지운다", () => {
    for (const how of ["failOn", "failAfter"] as const)
      for (const step of ["-add", "-move", "--remove-labels", "versions add", "SESSION_SECRET_PREV=", "--remove-secrets", "logging read"]) {
        const stop = rotate("session", base(), { [how]: step });
        if (how === "failAfter" && step === "--remove-labels") expect(stop.status, stop.stdout).toBe(0);
        if (stop.status === 0) { expect(stop.now).toMatchObject({ marks: {}, env: { SESSION_SECRET: "4", DB_PASSWORD: "5" }, secrets: { [S]: 4 } }); continue; }
        const again = rotate("session", on(stop.now));
        expect(again.status, `${how} ${step}: ${again.stdout}${again.stderr}`).toBe(0);
        expect(again.now.marks).toEqual({});
        expect(again.now.env, `${how} ${step}`).toEqual({ SESSION_SECRET: "4", DB_PASSWORD: "5" });
        expect(again.now.secrets[S]).toBe(4);
      }
  }, 60_000);
  it("session: 예전 키를 뺀 뒤 멈췄으면 두 키를 함께 넣고 처음부터 다시 확인한다", () => {
    const r = rotate("session", base({ env: { SESSION_SECRET: "4", DB_PASSWORD: "5" }, secrets: { [S]: 4, [D]: 5 }, marks: { "p8-session": "3-4-move" } }));
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.calls).not.toContain("versions add");
    expect(r.calls.indexOf(`SESSION_SECRET_PREV=${S}:3`)).toBeGreaterThan(0);
    expect(r.calls.indexOf(`SESSION_SECRET_PREV=${S}:3`)).toBeLessThan(r.calls.indexOf("--remove-secrets"));
  });
  it("db: 새 판으로 옮기기 시작한 뒤에는 비밀번호를 다시 넣지 않는다. 막던 중이었으면 웹·가져오기를 새 판으로 맞춘 뒤 막는다", () => {
    for (const stage of ["move", "close"])
      for (const web of ["5", "6"]) {
        const r = rotate("db", { ...base({ env: { SESSION_SECRET: "3", DB_PASSWORD: web }, secrets: { [S]: 3, [D]: 6 } }), marks: { "p8-db": `5-6-${stage}` }, job: "5", db: ["pw6", "pw5"] });
        expect(r.status, r.stdout + r.stderr).toBe(0);
        expect(r.calls).not.toMatch(/versions add|--retain-password/);
        expect(r.calls.indexOf("executions list")).toBeLessThan(r.calls.indexOf("--discard-dual-password"));
        expect(r.now).toMatchObject({ job: "6", db: ["pw6"], marks: {}, env: { DB_PASSWORD: "6" } });
      }
  });
  it("db: 회차를 기다리는 사이 웹이 예전 판으로 돌아가 있으면 예전 비밀번호를 막지 않는다", () => {
    const r = rotate("db", base(), { onRuns: { DB_PASSWORD: "5" } });
    expect(r.status).toBe(1);
    expect(r.calls).not.toContain("--discard-dual-password");
    alive(r.now);
  });
  it("기록과 웹의 판이 맞지 않거나, 다른 비밀을 바꾸던 중이면 아무것도 바꾸지 않는다", () => {
    for (const [what, marks] of [["db", { "p8-db": "1-2-move" }], ["session", { "p8-session": "1-2-add" }], ["db", { "p8-session": "3-4-move" }], ["session", { "p8-db": "5-6-set" }], ["pin", { "p8-db": "5-6-close" }]] as const) {
      const r = rotate(what, base({ marks }));
      expect(r.status).toBe(1);
      expect(r.calls).not.toMatch(/set-password|versions add|jobs update|services update/);
      expect(r.now.marks).toEqual(marks);
    }
  });
  it("비밀을 바꾸는 중의 배포는 기록을 보고 판을 고른다: 로그인 키는 두 판을 함께, 막던 중인 DB 비밀번호는 새 판. 기록을 읽지 못하면 멈춘다", () => {
    const dep = (marks?: Record<string, string>) => /--update-secrets=(\S+)/.exec(deployFn("LOCK_ID=; lock_take deploy && deploy_service --image=x", { marks }).calls)?.[1];
    expect(dep()).toBe(`SESSION_SECRET=${S}:3,DB_PASSWORD=${D}:5`);
    expect(dep({})).toBe(`SESSION_SECRET=${S}:3,DB_PASSWORD=${D}:5`);
    expect(dep({ "p8-session": "3-4-add" })).toBe(`SESSION_SECRET=${S}:3,DB_PASSWORD=${D}:5`);
    expect(dep({ "p8-session": "3-4-move" })).toBe(`SESSION_SECRET=${S}:4,DB_PASSWORD=${D}:5,SESSION_SECRET_PREV=${S}:3`);
    for (const st of ["add", "set", "move"]) expect(dep({ "p8-db": `5-6-${st}` })).toBe(`SESSION_SECRET=${S}:3,DB_PASSWORD=${D}:5`);
    expect(dep({ "p8-db": "5-6-close" })).toBe(`SESSION_SECRET=${S}:3,DB_PASSWORD=${D}:6`);
    const lost = deployFn("_rotation_json() { return 1; }; lock_take deploy && deploy_service --image=x");
    expect(lost.status).not.toBe(0);
    expect(lost.calls).not.toContain("run deploy");
  });
  it("비밀을 바꾸기 전 버전으로는 접속을 되돌리지 못한다. 옮기는 중인 DB 비밀번호는 둘 다 통한다", () => {
    const ok = (rev: [string, string], marks?: Record<string, string>) => deployFn("rev_secrets_ok r-0", { marks, revs: { "r-0": rev } }).status === 0;
    expect(ok(["3", "5"])).toBe(true);
    expect(ok(["3", "latest"])).toBe(true);
    expect(ok(["2", "5"])).toBe(false);
    expect(ok(["3", "4"])).toBe(false);
    expect(ok(["3", "5"], { "p8-db": "5-6-move" })).toBe(true);
    expect(ok(["3", "6"], { "p8-db": "5-6-move" })).toBe(true);
    expect(ok(["3", "5"], { "p8-db": "5-6-close" })).toBe(false);
    expect(ok(["3", "5"], { "p8-session": "3-4-move" })).toBe(false);
  });
  it("되돌릴 버전이 함께 쥔 예전 로그인 키도 지금과 같아야 한다: 다 바꾼 뒤에는 뺀 키가 다시 들어오지 못하고, 바꾸는 중에는 예전 키가 없는 버전으로 가지 못한다", () => {
    type R = [string, string, string?];
    const none = undefined, mv = { "p8-session": "3-4-move" };
    const table: [now: R, to: R, marks: Record<string, string> | undefined, ok: boolean][] = [
      [["4", "5"], ["4", "5"], none, true],
      [["4", "5"], ["4", "5", "3"], none, false], // 다 바꿨는데 바꾸던 중의 버전
      [["4", "5"], ["4", "5", "3"], {}, false],
      [["4", "5"], ["4", "5", "4"], none, true], // 두 키가 같으면 서버는 없는 것으로 본다
      [["4", "5", "3"], ["4", "5"], none, false], // 기록이 생기기 전 스크립트가 바꾸던 중
      [["4", "5", "3"], ["4", "5", "3"], none, true],
      [["4", "5", "3"], ["4", "5", "2"], none, false],
      [["4", "5", "3"], ["4", "5", "3"], mv, true],
      [["4", "5"], ["4", "5", "3"], mv, true], // 예전 키를 뺀 것을 확인하지 못하고 멈춤
      [["4", "5"], ["4", "5"], mv, false],
      [["3", "5"], ["4", "5", "3"], mv, true],
      [["3", "5"], ["4", "5", "2"], mv, false],
      [["3", "5"], ["3", "5"], { "p8-session": "3-3-add" }, true],
    ];
    for (const [now, to, marks, want] of table) {
      const r = deployFn("rev_secrets_ok r-0", { marks, revs: { "r-1": now, "r-0": to } });
      expect(r.status === 0, `${JSON.stringify([now, to, marks])} ${r.stderr}`).toBe(want);
      if (!want) expect(r.stderr).toContain("접속을 넘기지 않습니다");
    }
  });
  it("끝났다고 적은 답이 끊기고 기록도 읽히지 않으면, 비밀은 다 바뀌었다고 알리고 다시 돌렸을 때 새로 바꾸지 않는 법을 적는다", () => {
    for (const what of ["session", "db"]) {
      const r = rotate(what, base(), { blind: true });
      expect(r.status).toBe(1);
      expect(r.stdout).toContain("다 바꿨습니다");
      expect(r.stdout).toContain("「새로 만듭니다」가 나오면 이미 끝난 것");
      const again = rotate(what, on(r.now), { input: "\n" });
      expect(again.stdout).toContain("새로 만듭니다");
      expect(again.now.secrets).toEqual(r.now.secrets);
    }
  });
  describe("비밀 바꾸기 기록이 생기기 전의 스크립트가 하다 멈춘 상태", () => {
    const web = (env: Record<string, string>, s: number, d: number, o: Partial<Web> = {}) => base({ env: { SESSION_SECRET: "3", DB_PASSWORD: "5", ...env }, secrets: { [S]: s, [D]: d }, ...o });
    it("session: 두 키를 함께 넣고 멈췄으면 그 예전 키를 쥔 채 이어서 끝낸다. 새 키를 또 만들지 않는다", () => {
      for (const start of [web({ SESSION_SECRET: "4", SESSION_SECRET_PREV: "3" }, 4, 5), web({ SESSION_SECRET: "4", SESSION_SECRET_PREV: "3" }, 5, 5), web({ SESSION_SECRET: "3", SESSION_SECRET_PREV: "3" }, 4, 5)]) {
        // 확인 글을 못 봐도 예전 키는 남고, 그때부터는 새 기록을 따른다
        const stop = rotate("session", start, { noLog: true });
        expect(stop.status).toBe(1);
        expect(stop.now.env).toMatchObject({ SESSION_SECRET: "4", SESSION_SECRET_PREV: "3" });
        expect(stop.now.marks).toEqual({ "p8-session": "3-4-move" });
        const r = rotate("session", start);
        expect(r.status, r.stdout + r.stderr).toBe(0);
        expect(r.calls).not.toContain("versions add");
        expect(r.now).toMatchObject({ env: { SESSION_SECRET: "4", DB_PASSWORD: "5" }, marks: {} });
        expect(r.now.env).not.toHaveProperty("SESSION_SECRET_PREV");
        // 기록을 옮기지 못했으면 웹은 그대로다
        const no = rotate("session", start, { failOn: "p8-session=3-4-move" });
        expect(no.status).toBe(1);
        expect(no.now.env).toEqual(start.env);
      }
    });
    it("session: 새 판만 만들고 멈췄으면 지금 키를 예전 키로 함께 두고 처음부터 한다", () => {
      const r = rotate("session", web({}, 4, 5), { noLog: true });
      expect(r.now.env).toEqual({ SESSION_SECRET: "5", SESSION_SECRET_PREV: "3", DB_PASSWORD: "5" });
    });
    // [웹 판, 마지막 판, 가져오기 판, 꼬리표, DB 에 통하는 비밀번호, 끝난 뒤 판]
    const dbs: [string, number, string, string, string[], string][] = [
      ["5", 6, "5", "", ["pw5"], "7"], // 새 판만 만듦(꼬리표를 적기 전)
      ["5", 6, "5", "", ["pw6", "pw5"], "7"], // DB 에 넣고 멈춤
      ["5", 6, "5", "", ["pw6"], "7"], // 첫 판 스크립트: 예전 것을 남기지 않고 바꿔 웹이 끊긴 상태
      ["6", 6, "5", "", ["pw6", "pw5"], "6"], // 웹만 옮김
      ["5", 6, "5", "5-6", ["pw5"], "6"],
      ["5", 6, "5", "5-6", ["pw5", "pw6"], "6"],
      ["5", 6, "5", "5-6", ["pw6", "pw5"], "6"],
      ["6", 6, "5", "5-6", ["pw6", "pw5"], "6"],
      ["5", 6, "6", "5-6", ["pw6", "pw5"], "6"], // 웹이 되돌아감
      ["6", 6, "6", "5-6", ["pw6", "pw5"], "6"],
      ["6", 6, "6", "5-6", ["pw6"], "6"], // 막고 꼬리표만 못 지움
      ["6", 6, "6", "5-6-close", ["pw6", "pw5"], "6"],
      ["6", 6, "6", "5-6-close", ["pw6"], "6"],
      ["5", 6, "5", "5-6-close", ["pw6"], "6"],
    ];
    it("db: 어느 상태든 이어받거나 안전하게 처음부터 하고, 도중에 또 멈춰도 쓰는 비밀번호가 끊기지 않는다", () => {
      const cuts = [["failAfter", "services update "], ["failAfter", "--discard-dual-password"], ["failOn", "--remove-labels=db-rotate"], ["failAfter", "--remove-labels=db-rotate"], ["failAfter", "-move"]] as const;
      for (const [i, [w, last, job, oldMark, db, end]] of dbs.entries()) {
        const at = JSON.stringify([w, last, job, oldMark, db]);
        const start = web({ DB_PASSWORD: w }, 3, last, { job, oldMark, db });
        const done = (r: ReturnType<typeof rotate>, why: string) => {
          expect(r.status, `${at} ${why} ${r.stdout}${r.stderr}`).toBe(0);
          expect(r.now, `${at} ${why}`).toMatchObject({ job: end, db: [`pw${end}`], marks: {}, oldMark: "", env: { DB_PASSWORD: end }, secrets: { [D]: Number(end) } });
        };
        const r = rotate("db", start);
        done(r, "한 번에");
        // 쓰는 곳이 있는 새 비밀번호 위에 예전 것을 다시 넣지 않는다
        if (oldMark && (w === "6" || job === "6")) expect(r.calls, at).not.toContain("--retain-password");
        // 다 해 보면 오래 걸려, 끊는 곳은 상태마다 둘씩 돌려 가며 본다(끊는 곳 전부는 위 「어느 단계에서 멈춰도」 시험)
        for (const [how, step] of [cuts[i % cuts.length], cuts[(i + 2) % cuts.length]]) {
          const stop = rotate("db", start, { [how]: step });
          if (db.includes(`pw${w}`) && db.includes(`pw${job}`)) alive(stop.now);
          done(stop.status === 0 ? stop : rotate("db", on(stop.now)), `${how} ${step}`);
        }
      }
    }, 300_000);
    it("뜻을 모르는 상태거나 꼬리표를 읽지 못하거나, 다른 비밀을 바꾸던 중이면 바꾸기 전에 멈춘다", () => {
      const bad: [string, Web, string?][] = [
        ["db", web({}, 3, 6, { oldMark: "이상함" })],
        ["db", web({ DB_PASSWORD: "7" }, 3, 7, { oldMark: "5-6" })],
        ["db", base(), "secrets describe"],
        ["session", web({}, 3, 6, { oldMark: "5-6" })],
        ["pin", web({}, 3, 6, { oldMark: "5-6-close" })],
        ["db", web({ SESSION_SECRET: "4", SESSION_SECRET_PREV: "3" }, 4, 5)],
        ["pin", web({ SESSION_SECRET: "4", SESSION_SECRET_PREV: "3" }, 4, 5)],
        ["session", web({ SESSION_SECRET: "3", SESSION_SECRET_PREV: "4" }, 4, 5)],
        ["session", web({ SESSION_SECRET: "4", SESSION_SECRET_PREV: "latest" }, 4, 5)],
      ];
      for (const [what, start, failOn] of bad) {
        const r = rotate(what, start, { failOn });
        expect(r.status, JSON.stringify([what, start])).toBe(1);
        expect(r.calls).not.toMatch(/versions add|set-password|services update|jobs update|secrets update|jobs create \S+-rotate/);
        expect(r.stdout + r.stderr).toMatch(/바뀐 것은 없습니다|아무것도 바꾸지 않고/);
        expect(r.now.env).toEqual(start.env);
      }
    });
  });
  it("바꾸는 동안 운영 잠금을 쥐고(웹 상태를 읽기 전에) 끝나거나 멈추면 푼다. 접속이 이전 버전에 묶여 있으면 바꾸지 않는다", () => {
    for (const what of ["pin", "session", "db"]) {
      const r = rotate(what, base());
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.calls.indexOf(`run jobs create ${LOCK}`)).toBeGreaterThan(-1);
      expect(r.calls.indexOf(`run jobs create ${LOCK}`)).toBeLessThan(r.calls.search(/run services describe [^\n]*--format=json/));
      expect(r.now.lock).toBe("");
      const busy = rotate(what, base({ pinned: true }));
      expect(busy.status).toBe(1);
      expect(busy.stdout).toContain("바뀐 것은 없습니다");
      expect(busy.calls).not.toMatch(/versions add|services update |jobs update/);
      expect(busy.now.lock).toBe("");
    }
  });
  it("다른 일이 잠금을 쥐고 있거나 되살리는 중이면 하지 않는다", () => {
    for (const lock of ["github-1-1", "restore-1-1", "rotate-1-1"]) {
      const r = rotate("db", base({ lock }));
      expect(r.status).toBe(1);
      expect(r.calls).not.toMatch(/versions add|set-password|services update/);
      expect(r.now.lock).toBe(lock);
    }
    const held = rotate("db", base({ dbs: [HOLD] }));
    expect(held.status).toBe(1);
    expect(held.calls).not.toContain("versions add");
    expect(held.now.lock).toBe("");
  });
  it("db: 막기 바로 앞에 가져오기가 예전 판으로 돌아가 있으면 예전 비밀번호를 막지 않는다", () => {
    const r = rotate("db", base(), { jobBack: "5" });
    expect(r.status).toBe(1);
    expect(r.calls).not.toContain("--discard-dual-password");
    expect(r.now.db).toContain("pw5");
  });
  it("session: 두 키가 같은 판으로 남아 있으면 하던 것으로 보지 않고 새 키를 만든다", () => {
    const r = rotate("session", base({ env: { SESSION_SECRET: "3", DB_PASSWORD: "5", SESSION_SECRET_PREV: "3" } }));
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.now.env).toEqual({ SESSION_SECRET: "4", DB_PASSWORD: "5" });
  });
  it("latest 로 돌던 중이면 새 판을 만들기 전에 웹·가져오기를 지금 판 번호로 고정한다. 고정하지 못하면 새 판을 만들지 않는다", () => {
    const loose = () => base({ env: { SESSION_SECRET: "latest", DB_PASSWORD: "latest" }, job: "latest" });
    for (const what of ["session", "db"]) {
      const stop = rotate(what, loose(), { failOn: "services update " });
      expect(stop.status).toBe(1);
      expect(stop.calls).not.toContain("versions add");
      const r = rotate(what, loose());
      expect(r.status, r.stdout + r.stderr).toBe(0);
      const pin = r.calls.indexOf(`SESSION_SECRET=${S}:3,DB_PASSWORD=${D}:5`);
      expect(pin).toBeGreaterThan(0);
      expect(pin).toBeLessThan(r.calls.indexOf("versions add"));
      expect(r.calls.indexOf(`DB_PASSWORD=${D}:5`, pin + 60)).toBeLessThan(r.calls.indexOf("versions add"));
    }
  });
  it("시험 주소(태그)를 새 판을 만들기 전에 없앤다. 없애지 못하면 바꾸지 않는다", () => {
    for (const what of ["session", "db"]) {
      const r = rotate(what, base({ tag: true }));
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.now.tag).toBe(false);
      expect(r.calls.indexOf("--clear-tags")).toBeLessThan(r.calls.indexOf("versions add"));
      const no = rotate(what, base({ tag: true }), { failOn: "--clear-tags" });
      expect(no.status).toBe(1);
      expect(no.calls).not.toContain("versions add");
    }
  });
  it("pin: 이미 번호면 더 새 판이 있어도 그대로, latest 면 지금 최신 번호, 못 읽으면 멈춘다", () => {
    const kept = rotate("pin", base({ secrets: { [S]: 9, [D]: 9 } }));
    expect(kept.status, kept.stderr).toBe(0);
    expect(kept.now.env).toEqual({ SESSION_SECRET: "3", DB_PASSWORD: "5" });
    expect(kept.calls).toMatch(new RegExp(`jobs update .*${D}:5`));
    expect(rotate("pin", base({ env: { SESSION_SECRET: "latest", DB_PASSWORD: "5" } })).now.env).toEqual({ SESSION_SECRET: "3", DB_PASSWORD: "5" });
    const none = rotate("pin", base({ env: { SESSION_SECRET: "3" } }));
    expect(none.status).not.toBe(0);
    expect(none.calls).not.toMatch(/services update|jobs update/);
  });
});
