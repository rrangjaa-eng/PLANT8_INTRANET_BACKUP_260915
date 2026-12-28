/**
 * 근무 시간 배포 미루기(2026-12-28 사용자 결정): 규칙 한 곳(src/lib/deployWindow.ts)과
 * 그 값을 쓰는 셸(deploy/common.sh deploy_window)·설정(deploy/config.env)·워크플로(정해진 배포 시각·관문)가 서로 같은지.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { URGENT_LABEL, WORK_FROM, WORK_TO, deployDueAt, inWorkHours } from "@/lib/deployWindow";

const read = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");
const workflow = read("../.github/workflows/deploy-intranet.yml");
const cfg = (k: string) => read("deploy/config.env").match(new RegExp(`^${k}=(\\S+)$`, "m"))?.[1];

function shellWindow(ev: string, t: Date, labels = "") {
  const r = spawnSync("bash", ["-c", `. deploy/common.sh; deploy_window "$1" "$2" "$3"`, "_", ev, String(Math.floor(t.getTime() / 1000)), labels], {
    env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8",
  });
  const [go, why] = r.stdout.split("\n");
  return { go, why, err: r.stderr };
}

describe("근무 시간 판정", () => {
  it("평일 9시~19시 전(한국)만 근무 시간, 주말은 아님", () => {
    expect(inWorkHours(new Date("2026-12-24T00:00:00Z"))).toBe(true); // 목 09:00
    expect(inWorkHours(new Date("2026-12-23T23:59:00Z"))).toBe(false); // 목 08:59
    expect(inWorkHours(new Date("2026-12-24T09:59:00Z"))).toBe(true); // 목 18:59
    expect(inWorkHours(new Date("2026-12-24T10:00:00Z"))).toBe(false); // 목 19:00
    expect(inWorkHours(new Date("2026-12-26T03:00:00Z"))).toBe(false); // 토 12:00
    expect(inWorkHours(new Date("2026-12-25T03:00:00Z"))).toBe(true); // 성탄절(금)도 평일처럼(공휴일 목록 없음, 사용자 결정)
  });
  it("근무 시간에 합친 것은 그날 19시(한국)에, 아니면 곧바로 배포되기로 한다", () => {
    expect(deployDueAt(new Date("2026-12-24T01:30:00Z")).toISOString()).toBe("2026-12-24T10:00:00.000Z");
    expect(deployDueAt(new Date("2026-12-24T12:00:00Z")).toISOString()).toBe("2026-12-24T12:00:00.000Z");
  });
});

describe("셸·설정·워크플로가 같은 규칙", () => {
  it("config.env 값이 규칙 한 곳과 같다", () => {
    expect(cfg("WORK_HOURS")).toBe(`${String(WORK_FROM).padStart(2, "0")}-${WORK_TO}`);
    expect(cfg("URGENT_LABEL")).toBe(URGENT_LABEL);
  });
  it("정해진 배포는 평일 WORK_TO 시(한국) = UTC 9시간 앞", () => {
    expect(workflow).toMatch(new RegExp(`cron: "0 ${WORK_TO - 9} \\* \\* 1-5"`));
  });
  it("셸 판정이 한 주 내내(30분마다) TS 판정과 같다", () => {
    const start = Date.parse("2026-12-20T15:00:00Z"); // 월 00:00(한국)
    const times = Array.from({ length: 7 * 48 }, (_, i) => new Date(start + i * 30 * 60_000));
    const r = spawnSync("bash", ["-c", `. deploy/common.sh; for t in "$@"; do deploy_window push "$t" "" | head -1; done`, "_",
      ...times.map((t) => String(t.getTime() / 1000))], { env: { ...process.env, PROJECT_ID: "" }, encoding: "utf8" });
    const got = r.stdout.trim().split("\n");
    expect(got.length).toBe(times.length);
    expect(times.filter((t, i) => got[i] !== (inWorkHours(t) ? "wait" : "go")).map((t) => t.toISOString())).toEqual([]);
  });
  it("「급함」 표시·손으로 돌림·정해진 배포는 근무 시간에도 곧바로", () => {
    const work = new Date("2026-12-24T03:00:00Z");
    expect(shellWindow("push", work).why).toContain("Run workflow");
    expect(shellWindow("push", work, `문서\n${URGENT_LABEL}`).go).toBe("go");
    expect(shellWindow("push", work, `${URGENT_LABEL}아님`).go).toBe("wait");
    expect(shellWindow("workflow_dispatch", work).go).toBe("go");
    expect(shellWindow("schedule", work).go).toBe("go");
  });
  it("미루면 검사·배포를 건너뛰고, PR 은 늘 검사한다", () => {
    expect(workflow).toMatch(/gate:[\s\S]*?pull-requests: read[\s\S]*?deploy_window/);
    expect(workflow).toMatch(/check:[\s\S]*?needs: gate\n\s*if: \$\{\{ !cancelled\(\) && \(github\.event_name == 'pull_request' \|\| needs\.gate\.outputs\.go == 'true'\) \}\}/);
    expect(workflow).toMatch(/deploy:[\s\S]*?needs: \[gate, check\][\s\S]*?if: [^\n]*needs\.gate\.outputs\.go == 'true'/);
  });
  it("정해진 배포는 운영 버전에 이미 다 들어 있으면 건너뛴다(배포 대상 경로는 워크플로 paths 와 같음)", () => {
    expect(workflow).toMatch(/serving_commit\)[\s\S]*?git diff --quiet "\$RUN" "\$GITHUB_SHA" -- new-intranet \.github\/workflows\/deploy-intranet\.yml/);
  });
});

describe("지금 직원 접속을 받는 운영 커밋", () => {
  function serving(svc: unknown, rev: unknown) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "serving-"));
    fs.writeFileSync(path.join(dir, "svc"), JSON.stringify(svc));
    fs.writeFileSync(path.join(dir, "rev"), JSON.stringify(rev));
    fs.writeFileSync(path.join(dir, "gcloud"), `#!/usr/bin/env bash
case "$*" in
  "run services describe"*) cat "${dir}/svc" ;;
  "run revisions describe r-old"*) cat "${dir}/rev" ;;
  *) echo "NOT_FOUND" >&2; exit 1 ;;
esac
`, { mode: 0o755 });
    return spawnSync("bash", ["-c", ". deploy/common.sh; serving_commit"], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "" }, encoding: "utf8" });
  }
  const rev = { spec: { containers: [{ env: [{ name: "APP_COMMIT", value: "abc123" }] }] } };
  it("접속을 받는 판의 커밋을 읽는다(시험 주소만 붙은 새 판은 보지 않음)", () => {
    const svc = { status: { traffic: [{ revisionName: "r-new", tag: "candidate", percent: 0 }, { revisionName: "r-old", percent: 100 }] } };
    expect(serving(svc, rev).stdout.trim()).toBe("abc123");
  });
  it("못 읽으면 빈 값(그때는 배포한다)", () => {
    const r = serving({ status: { traffic: [{ revisionName: "r-x", percent: 100 }] } }, rev);
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe("");
  });
});
