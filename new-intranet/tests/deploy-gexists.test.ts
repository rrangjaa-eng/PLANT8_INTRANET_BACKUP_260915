/**
 * 배포 스크립트의 「있는가」 묻기(deploy/common.sh gexists).
 * 조회가 실패했을 때 「없음」으로 보고 새로 만들면 업로드 토큰이 바뀌거나 운영 DB를 덮는다. 정말 없을 때만 없음으로 본다.
 * 가짜 gcloud 를 PATH 앞에 두고 돌린다(실제 Google Cloud 에 닿지 않는다).
 */
import { describe, expect, it } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const common = path.resolve("deploy/common.sh");
function withFakeGcloud(body: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gexists-"));
  fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash\n${body}\n`, { mode: 0o755 });
  return dir;
}
const script = `. "${common}"; if gexists gcloud secrets describe x; then echo YES; else echo NO; fi`;
const runWith = (fake: string) => spawnSync("bash", ["-c", script], { env: { ...process.env, PATH: `${fake}:${process.env.PATH}`, PROJECT_ID: "" }, encoding: "utf8" });

describe("gexists", () => {
  it("있으면 YES, 정말 없으면 NO", () => {
    expect(runWith(withFakeGcloud("exit 0")).stdout.trim()).toBe("YES");
    expect(runWith(withFakeGcloud('echo "ERROR: (gcloud.secrets.describe) NOT_FOUND: Secret [x] not found" >&2; exit 1')).stdout.trim()).toBe("NO");
  });
  it("권한·네트워크 오류는 없음으로 넘겨짚지 않고 멈춘다", () => {
    const r = runWith(withFakeGcloud('echo "ERROR: PERMISSION_DENIED" >&2; exit 1'));
    expect(r.status).toBe(1);
    expect(r.stdout).not.toContain("NO");
    expect(r.stderr).toContain("확인하지 못했습니다");
    // 권한 오류가 「없거나 권한이 없음」처럼 없음 문구를 함께 담아도 멈춘다(코덱스 검토 12-17)
    const r2 = runWith(withFakeGcloud('echo "ERROR: PERMISSION_DENIED: The resource does not exist or you do not have permission." >&2; exit 1'));
    expect(r2.status).toBe(1);
    expect(r2.stdout).not.toContain("NO");
  });
  it("「없음」을 오류 글로 가리는 곳은 공통 판정(common.sh gtry) 하나뿐이다", () => {
    const out = execFileSync("bash", ["-c", "grep -niE 'grep .*(not.?found|no objects|does not exist|404)' deploy/*.sh ../.github/workflows/*.yml || true"], { encoding: "utf8" });
    expect(out.trim().split("\n").map((l) => l.replace(/:\d+:.*/, ""))).toEqual(["deploy/common.sh"]);
  });
  it("배포 스크립트는 describe 결과를 2>&1 로 버려 없음으로 넘겨짚지 않는다", () => {
    const out = execFileSync("bash", ["-c", "grep -nE 'gcloud [a-z -]+ describe [^|]*>/dev/null 2>&1' deploy/*.sh || true"], { encoding: "utf8" });
    expect(out).toBe("");
  });
});

/** 운영 DB·되살리기 표시·처음 설치 표시처럼 「그 이름의 DB 가 있나」는 목록에서 이름을 찾는다. 없는 DB 를 물었을 때의 오류 글(HTTPError 404 등)은 gcloud 판마다 달라 기댈 수 없다 */
describe("DB 가 있나 (db_has·db_exists·db_delete)", () => {
  const ask = (gcloud: string, cmd: string) => spawnSync("bash", ["-c", `. "${common}"; lock_mine() { :; }; ${cmd}`], { env: { ...process.env, PATH: `${withFakeGcloud(gcloud)}:${process.env.PATH}`, PROJECT_ID: "" }, encoding: "utf8" });
  const LIST = 'case "$*" in "sql databases list"*) printf "%s\\n" mysql a_restoring_x a.b;; *) echo "HTTPError 404: Not Found" >&2; exit 1;; esac';
  it("이름이 똑같을 때만 있음(0), 없으면 2, 목록을 못 읽으면 1", () => {
    for (const [name, code] of [["a.b", 0], ["a_restoring", 2], ["axb", 2], ["", 2]] as const) expect(ask(LIST, `db_has "${name}"`).status, name).toBe(code);
    expect(ask("echo 'HTTPError 404: Not Found' >&2; exit 1", "db_has a").status).toBe(1);
    expect(ask(LIST, "if db_exists a.b; then echo YES; fi; if db_exists a; then :; else echo NO; fi").stdout).toBe("YES\nNO\n");
    const r = ask("echo not found: 404 >&2; exit 1", "if db_exists a; then echo YES; else echo NO; fi");
    expect([r.status, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toContain("확인하지 못했습니다");
  });
  it("지우기: 이미 없으면 지우지 않고 2, 지운 답만 끊겼으면 다시 보고 0, 남아 있으면 1", () => {
    expect(ask(LIST, "db_delete a").status).toBe(2);
    const cut = (left: string) => `f="$(dirname "$0")/gone"; case "$*" in "sql databases list"*) [ -e "$f" ] && echo ${left} || echo a;; *delete*) touch "$f"; exit 1;; esac`;
    expect(ask(cut("mysql"), "db_delete a").status).toBe(0);
    expect(ask(cut("a"), "db_delete a").status).toBe(1);
  });
  it("배포 스크립트는 DB 하나를 describe 로 묻지 않고, 목록은 한 곳에서만 읽는다", () => {
    const grep = (re: string) => execFileSync("bash", ["-c", `grep -rnE '${re}' deploy/*.sh ../.github/workflows || true`], { encoding: "utf8" }).trim();
    expect(grep("gcloud sql databases describe")).toBe("");
    expect(grep("gcloud sql databases list").split("\n")).toHaveLength(1);
  });
});
