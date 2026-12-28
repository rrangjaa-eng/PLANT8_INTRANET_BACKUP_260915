/**
 * DB 되살리기 끝의 안내(deploy/restore-db.sh 5단계): 사라진 입력을 한 사람과 건수, 되돌아간 직원 로그인·비밀번호·권한.
 * 가짜 gcloud 로 스크립트를 끝까지 돌린다(실제 Google Cloud 에 닿지 않는다). 목록을 뽑는 SQL 은 tests/restore-hold.test.ts 가 로컬 DB 로 본다.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeReady, READY_URL_CASE } from "./fakeReady";
import { fakeState } from "./fakeState";

const PROJECT = /^PROJECT_ID=(.+)$/m.exec(fs.readFileSync("deploy/config.env", "utf8"))![1].trim();

function restore(list: string | null, when = "2026-12-20 00:30") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "relist-"));
  const log = path.join(dir, "log");
  if (list !== null) fs.writeFileSync(path.join(dir, "list"), list);
  fakeReady(dir, log); // 가짜 curl·sleep: 새로 켠 웹이 표를 맞췄다고 바로 답한다
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${log}"
${fakeState(dir)}[ "$1 $2 $3" != "storage cp -" ] || cat >/dev/null
case "$*" in
  "sql databases describe"*_restoring*) [ -e "${dir}/hold" ] && exit 0; echo NOT_FOUND >&2; exit 1;;
  "sql databases create"*_restoring*) touch "${dir}/hold";;
  "sql databases delete"*_restoring*) rm -f "${dir}/hold";;
  "storage cat "*-lost-list.csv) cat "${dir}/list"; exit;;
  ${READY_URL_CASE}
  *"executions list"*) exit 0;;
  *"value(state)"*) echo ENABLED; exit 0;;
esac
echo op-1
`, { mode: 0o755 });
  const r = spawnSync("bash", ["deploy/restore-db.sh", PROJECT, when], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, input: "되살리기\n", encoding: "utf8" });
  return { ...r, calls: fs.readFileSync(log, "utf8") };
}

describe("되살리기 끝의 안내", () => {
  it("사람별 건수와 직원 권한 목록을 시각 순으로 보이고, 관리팀이 다시 맞추게 한다", () => {
    const r = restore('"W홍길동 (hong): 3건"\n"A2026-12-20 09:10 관리 → 을 (b): 비밀번호 바꿈"\n"A2026-12-20 09:05 관리 → 갑 (a): 로그인 차단"\n"Z"\n');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("  홍길동 (hong): 3건\n");
    expect(r.stdout.indexOf("갑 (a): 로그인 차단")).toBeGreaterThan(0);
    expect(r.stdout.indexOf("을 (b): 비밀번호 바꿈")).toBeGreaterThan(r.stdout.indexOf("갑 (a): 로그인 차단"));
    expect(r.stdout).toContain("할 일: 직원 로그인 차단·비밀번호·권한을 다시 맞추세요");
  });
  it("목록은 받은 기록을 들여온 뒤, 다시 넣기(임시 표를 지움) 전에 뽑는다", () => {
    const c = restore('"Z"\n').calls;
    const list = c.indexOf("-lost-list.csv --database");
    expect(list).toBeGreaterThan(c.indexOf("--table=app_audit_restore_tmp"));
    expect(c.lastIndexOf("-lost.sql --database")).toBeGreaterThan(list);
  });
  it("바뀐 직원 권한이 없으면 할 일로 적지 않고, 목록을 못 받으면 없다고 하지 않는다", () => {
    const none = restore('"Z"\n').stdout;
    expect(none).toContain("바꾼 기록은 없습니다");
    expect(none).not.toContain("할 일: 직원 로그인");
    const lost = restore(null);
    expect(lost.status, lost.stderr).toBe(0);
    expect(lost.stdout).not.toContain("바꾼 기록은 없습니다");
    expect(lost.stdout).toContain("할 일: 직원 로그인");
    expect(lost.stdout).toContain("사람별 건수는 보이지 못했습니다");
  });
  it("변경 기록을 볼 기간은 받은 기록의 첫날부터(자정 바로 뒤로 되살리면 앞날)", () => {
    expect(restore('"Z"\n').stdout).toContain("기간을 2026-12-19부터로");
  });
});
