/** 비밀 판 고정과 비밀 바꾸기(deploy/rotate-secret.sh)를 가짜 gcloud 로 돌림 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SECRETS_OK } from "@/lib/settings";
import { describe, expect, it } from "vitest";
import { DB, HOLD, LOCK, type Web, common, read, ref, rotate, secretVer } from "./opsFakes";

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
    fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash\necho "$*" >> "${dir}/log"\ncase "$*" in "run services describe"*) echo UNAVAILABLE >&2; exit 1;; "sql databases describe"*) echo NOT_FOUND >&2; exit 1;; esac\necho 9\n`, { mode: 0o755 });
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
    const again = rotate("session", { env: stop.now.env, secrets: stop.now.secrets });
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
  it("db: 어느 단계에서 멈춰도 웹·가져오기가 쓰는 비밀번호가 DB 에서 계속 통하고, 다시 돌리면 같은 새 비밀번호로 끝낸다", () => {
    const alive = (n: { env: Record<string, string>; job: string; db: string[] }) => { expect(n.db).toContain(`pw${n.env.DB_PASSWORD}`); expect(n.db).toContain(`pw${n.job}`); };
    for (const failOn of ["--update-labels", "--retain-password", "services update ", `jobs update`, "executions list", "--discard-dual-password", "--remove-labels"]) {
      const stop = rotate("db", base(), { failOn });
      expect(stop.status, failOn).not.toBe(0);
      alive(stop.now);
      // 이어서 하다 같은 곳에서 한 번 더 멈춰도 마찬가지
      const twice = rotate("db", stop.now, { failOn });
      alive(twice.now);
      const again = rotate("db", twice.now);
      expect(again.status, `${failOn}: ${again.stdout}${again.stderr}`).toBe(0);
      alive(again.now);
      expect(again.now.db).toHaveLength(1);
      expect(again.now.label).toBe("");
      expect(again.now.job).toBe(again.now.env.DB_PASSWORD);
      if (!/labels|jobs/.test(failOn)) expect(again.calls).not.toContain("versions add");
    }
  });
  it("db: 웹은 옮겼고 가져오기는 아직이면 새로 바꾸지 않고 이어서 한다. 적어 둔 것과 웹의 판이 맞지 않으면 멈춘다", () => {
    const half = { ...base({ env: { SESSION_SECRET: "3", DB_PASSWORD: "6" }, secrets: { [S]: 3, [D]: 6 } }), label: "5-6", job: "5", db: ["pw6", "pw5"] };
    const r = rotate("db", half);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.calls).not.toContain("versions add");
    expect(r.now).toMatchObject({ job: "6", db: ["pw6"], label: "" });
    const odd = rotate("db", { ...half, label: "1-2" });
    expect(odd.status).toBe(1);
    expect(odd.calls).not.toMatch(/set-password|versions add|jobs update/);
  });
  it("db: 예전 비밀번호를 막은 뒤 마무리 기록만 실패했으면, 다시 돌려도 예전 비밀번호를 되살리지 않고 막기만 이어서 한다", () => {
    const stop = rotate("db", base(), { failOn: "--remove-labels" });
    expect(stop.now).toMatchObject({ db: ["pw6"], label: "5-6-close" });
    const again = rotate("db", stop.now);
    expect(again.status, again.stdout + again.stderr).toBe(0);
    expect(again.calls).not.toMatch(/--retain-password|versions add|services update /);
    expect(again.now).toMatchObject({ db: ["pw6"], label: "" });
    // 그 사이 웹이나 가져오기가 예전 판으로 돌아가 있으면 막지 않고 멈춘다
    const odd = rotate("db", { ...stop.now, db: ["pw6", "pw5"], job: "5" });
    expect(odd.status).toBe(1);
    expect(odd.calls).not.toContain("--discard-dual-password");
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
