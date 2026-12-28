/**
 * 전환 30일 뒤 정리 스크립트(deploy/stop-sync.sh)를 가짜 gcloud·curl 로 끝까지 돌려 본다(실제 Google Cloud 에 닿지 않는다).
 *  - 자동 실행 → 예전 서버의 올리는 통로 차례로 막고, 막힌 것을 확인한 뒤에만 정리 작업을 돌린다.
 *  - 정리 작업이 멈췄을 때: 지우기 전이면 둘 다 되살리고, 지우다 멈췄거나 모르면 둘 다 멈춘 채 두며 「아무것도 지우지 않았다」고 하지 않는다.
 *  - 되살린 뒤에 운영 잠금을 푼다. 스케줄러를 못 지우면 작업을 지우지 않는다.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fakeLock, fakeLockCurl } from "./opsFakes";

const PROJECT = /^PROJECT_ID=(.+)$/m.exec(fs.readFileSync("deploy/config.env", "utf8"))![1].trim();
const DB = /^DB=(.+)$/m.exec(fs.readFileSync("deploy/config.env", "utf8"))![1].trim();
const NONE = "아무것도 지우지 않았습니다";

type Opt = {
  /** 정리 작업이 돌 때마다의 결과: ok | cut(다 마쳤는데 응답만 끊김) | refuse(지우기 전 거절) | early(정리를 시작도 못 하고 실패. 결과를 안 적음) | half(지우다 멈춤) | unmarked(half 인데 시작 표시는 이미 지워짐) | lost(기다리다 끊김, 작업은 계속 돎) */
  runs: string[];
  answer?: string;
  /** 시작할 때 이미: 지우다 멈춘 표시 / 스케줄러 멈춤 / 올리는 통로 막힘 */
  marked?: boolean; paused?: boolean; blocked?: boolean;
  /** 앞선 정리가 적은 결과(버킷 closed/result.txt) */
  result?: string;
  /** 이 글자가 든 gcloud 명령은 권한 오류 */
  deny?: string;
  /** 공개 권한을 빼도 통로가 안 막힘 */
  stuckOpen?: boolean;
  /** 다른 일이 쥔 운영 잠금 */
  lock?: string;
  /** 가져오기 작업이 이미 없음 / 버킷에 남은 폴더·남은 DB 이름 */
  noJob?: boolean; files?: string; dbs?: string[];
};
function stop(o: Opt) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cleanup-"));
  const f = (n: string) => path.join(dir, n);
  fs.writeFileSync(f("runs"), o.runs.join("\n") + "\n");
  if (o.marked) fs.writeFileSync(f("mark"), "");
  if (o.result) fs.writeFileSync(f("result"), o.result);
  if (o.paused) fs.writeFileSync(f("paused"), "");
  if (!o.blocked) fs.writeFileSync(f("open"), "");
  fs.writeFileSync(f("sleep"), `#!/bin/sh\necho "sleep $*" >> "${f("log")}"\n`, { mode: 0o755 });
  if (o.lock) fs.writeFileSync(f("lock"), o.lock);
  fakeLockCurl(dir); // 운영 잠금을 지우는 주소는 이것이, 올리는 통로 두드리기는 아래가 답한다
  fs.renameSync(f("curl"), f("lockcurl"));
  fs.writeFileSync(f("curl"), `#!/bin/sh\ncase "$*" in *run.googleapis.com/v2/*) exec "${f("lockcurl")}" "$@";; esac\necho "curl $*" >> "${f("log")}"\n[ -e "${f("open")}" ] && printf 401 || printf 403\n`, { mode: 0o755 });
  fs.writeFileSync(f("gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${f("log")}"
${o.deny ? `case "$*" in *"${o.deny}"*) echo "PERMISSION_DENIED: or it may not exist (not found)" >&2; exit 1;; esac` : ""}
${fakeLock(dir)}case "$*" in
  "scheduler jobs describe"*"value(state)"*) [ -e "${f("paused")}" ] && echo PAUSED || echo ENABLED;;
  "scheduler jobs pause"*) [ ! -e "${f("paused")}" ] || { echo "FAILED_PRECONDITION" >&2; exit 1; }; touch "${f("paused")}";;
  "scheduler jobs resume"*) [ ! -e "${f("lock")}" ] || touch "${f("held")}"; rm -f "${f("paused")}";;
  "run services describe"*"status.url"*) echo https://upload.example.invalid;;
  "run services remove-iam-policy-binding"*) [ -e "${f("open")}" ] || { echo "binding not found" >&2; exit 1; }; ${o.stuckOpen ? ":" : `rm -f "${f("open")}"`};;
  "run services add-iam-policy-binding"*) touch "${f("open")}";;
  "storage objects describe"*state/close-started.txt*) [ -e "${f("mark")}" ] || { echo "gs://b/state/close-started.txt not found: 404." >&2; exit 1; };;
  "storage objects describe"*closed/result.txt*) [ -e "${f("result")}" ] || { echo "gs://b/closed/result.txt not found: 404." >&2; exit 1; };;
  "storage cat "*closed/result.txt*) cat "${f("result")}";;
  "run jobs executions list"*) [ -e "${f("running")}" ] && s='{}' || s='{"completionTime":"2026-12-28T01:02:03Z"}'; echo "[{\\"metadata\\":{\\"name\\":\\"exec-1\\"},\\"status\\":$s}]";;
  "run jobs describe"*) ${o.noJob ? `echo "Cannot find job" >&2; exit 1` : ":"};;
  "storage ls"*) ${o.files ? `case "$*" in *"/${o.files}"*) echo gs://b/${o.files}x; exit 0;; esac;` : ""} echo "One or more URLs matched no objects." >&2; exit 1;;
  "sql databases list"*) printf '%s\\n' ${[DB, ...(o.dbs ?? [])].join(" ")};;
  "monitoring policies list"*) echo projects/p/alertPolicies/1;;
  "run jobs execute"*)
    r="$(head -n1 "${f("runs")}")"; sed -i 1d "${f("runs")}"
    id="$*"; id="\${id#*CLOSE_RUN=}"; id="\${id%% *}"; say() { echo "$id $*" > "${f("result")}"; }
    case "$r" in ok) rm -f "${f("mark")}"; say done;; cut) rm -f "${f("mark")}"; say done; exit 1;; refuse) say refused 새 덤프가 있습니다; exit 1;; half) touch "${f("mark")}"; say half DB 오류; exit 1;; unmarked) rm -f "${f("mark")}"; say half DB 오류; exit 1;; lost) touch "${f("running")}"; exit 1;; *) exit 1;; esac;;
esac
exit 0
`, { mode: 0o755 });
  const r = spawnSync("bash", ["deploy/stop-sync.sh", PROJECT], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, input: o.answer ?? "", encoding: "utf8" });
  const calls = fs.readFileSync(f("log"), "utf8");
  return { r, out: r.stdout + r.stderr, calls, at: (s: string) => calls.indexOf(s), open: fs.existsSync(f("open")), paused: fs.existsSync(f("paused")), lock: fs.existsSync(f("lock")) ? fs.readFileSync(f("lock"), "utf8").trim() : "", heldAtResume: fs.existsSync(f("held")) };
}

describe("전환 30일 뒤 정리 스크립트", () => {
  it("자동 실행을 멈추고 올리는 통로가 막힌 것을 확인하고 기다린 뒤 정리를 돌리고, 되살리지 않는다", () => {
    const x = stop({ runs: ["ok"] });
    expect(x.r.status, x.out).toBe(0);
    const order = ["scheduler jobs pause", "run services remove-iam-policy-binding", "curl ", "sleep 300", "run jobs execute", "scheduler jobs delete", "run services delete"].map(x.at);
    expect(order.every((n) => n >= 0), x.calls).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(x.calls).toMatch(/remove-iam-policy-binding \S+ .*--member=allUsers --role=roles\/run\.invoker/);
    expect(x.calls).not.toMatch(/scheduler jobs resume|services add-iam-policy-binding/);
    expect(x.lock).toBe("");
  });
  it("지우기 전에 거절되고 그만두면 자동 실행과 통로를 함께 되살리고, 아무것도 지우지 않았다고 알린다", () => {
    const x = stop({ runs: ["refuse"], answer: "아니\n" });
    expect(x.r.status).toBe(1);
    expect([x.open, x.paused]).toEqual([true, false]);
    // 되살린 뒤에 잠금을 푼다
    expect([x.heldAtResume, x.lock]).toEqual([true, ""]);
    expect(x.out).toContain(NONE);
    expect(x.calls).not.toMatch(/ delete /);
  });
  it("배포·되살리기가 운영 잠금을 쥐고 있으면 아무것도 바꾸지 않고, 남의 잠금은 그대로 둔다", () => {
    const x = stop({ runs: ["ok"], lock: "restore-1-1" });
    expect([x.r.status, x.lock, x.open, x.paused]).toEqual([1, "restore-1-1", true, false]);
    expect(x.calls).not.toMatch(/scheduler jobs pause|run jobs execute| delete /);
  });
  it("정리한 뒤 스케줄러를 못 지우면 작업을 지우지 않고 멈춘다. 자료는 이미 지웠으므로 다시 켜지 않고, 잠금은 푼다", () => {
    const x = stop({ runs: ["ok"], deny: "scheduler jobs delete" });
    expect([x.r.status, x.open, x.paused, x.lock], x.out).toEqual([1, false, true, ""]);
    expect(x.calls).not.toMatch(/run jobs delete \S+-sync /);
    expect(x.out).not.toContain(NONE);
    expect(x.out).toContain(`bash deploy/stop-sync.sh ${PROJECT}`);
  });
  it("답 없이 끊겨도(입력 끝) 되살린다", () => {
    const x = stop({ runs: ["refuse"] });
    expect([x.r.status, x.open, x.paused]).toEqual([1, true, false]);
  });
  it("거절된 뒤 「정리」를 적으면 비교 없이 정리하고 끝낸다. 그것도 거절되면 되살린다", () => {
    const ok = stop({ runs: ["refuse", "ok"], answer: "정리\n" });
    expect(ok.r.status, ok.out).toBe(0);
    expect(ok.calls).toContain("CLOSE_ROLLBACK=1,CLOSE_FORCE=1");
    const no = stop({ runs: ["refuse", "refuse"], answer: "정리\n" });
    expect([no.r.status, no.open, no.paused]).toEqual([1, true, false]);
    expect(no.out).toContain(NONE);
  });
  it.each([
    ["지우다 멈춤", { runs: ["half"] }],
    ["시작 표시까지 지웠는데 결과는 「지우다 멈춤」", { runs: ["unmarked"] }],
    ["앞선 정리가 시작 표시 없이 「지우다 멈춤」만 남겼고 이번엔 시작도 못 함", { runs: ["early"], result: "setup-1-1 half DB 오류", paused: true, blocked: true }],
    ["억지로 정리하다 멈춤", { runs: ["refuse", "half"], answer: "정리\n" }],
    ["기다리다 끊겼고 작업은 아직 돎", { runs: ["lost"] }],
    ["앞선 정리가 지우다 멈췄고 이번엔 거절됨(「정리」를 적지 않음)", { runs: ["refuse"], marked: true, paused: true, blocked: true }],
    ["앞선 정리가 지우다 멈췄고 이번에도 지우다 멈춤", { runs: ["half", "ok"], answer: "정리\n", marked: true, paused: true, blocked: true }],
    ["앞선 정리는 끝났고 이번엔 시작도 못 함", { runs: ["early"], result: "setup-1-1 done", paused: true, blocked: true }],
  ] as [string, Opt][])("%s: 둘 다 멈춘 채 두고 다시 실행하게 하며, 안 지웠다고 하지 않는다", (_n, o) => {
    const x = stop(o);
    expect(x.r.status).toBe(1);
    expect([x.open, x.paused]).toEqual([false, true]);
    expect(x.out).not.toContain(NONE);
    expect(x.out).toContain(`bash deploy/stop-sync.sh ${PROJECT}`);
    expect(x.calls).not.toMatch(/ delete /);
  });
  it("지우다 멈춘 정리는 다시 실행하면 이어서 끝낸다(이미 멈추고 막은 것에서 걸리지 않는다)", () => {
    const x = stop({ runs: ["ok"], marked: true, paused: true, blocked: true });
    expect(x.r.status, x.out).toBe(0);
    expect(x.out).toContain("이어서 정리합니다");
    expect(x.calls).toContain("run services delete");
  });
  it("다 지웠는데 기다리던 응답만 끊겼으면 되살리지 않고 이어서 끝낸다", () => {
    for (const o of [{ runs: ["cut"] }, { runs: ["refuse", "cut"], answer: "정리\n" }, { runs: ["cut"], marked: true, paused: true, blocked: true }]) {
      const x = stop(o);
      expect([x.r.status, x.open], x.out).toEqual([0, false]);
      expect(x.calls).not.toMatch(/scheduler jobs resume|services add-iam-policy-binding/);
      expect(x.calls).toContain("run services delete");
      expect(x.out).toContain("정리는 끝까지 됐습니다");
      expect(x.out).not.toContain(NONE);
    }
  });
  it("지우다 멈춘 뒤 거절되면 까닭을 보이고, 「정리」를 적으면 남은 것을 마저 지운다", () => {
    const x = stop({ runs: ["refuse", "ok"], answer: "정리\n", marked: true, paused: true, blocked: true });
    expect(x.r.status, x.out).toBe(0);
    expect(x.out).toContain("까닭: 새 덤프가 있습니다");
    expect(x.calls).toContain("CLOSE_ROLLBACK=1,CLOSE_FORCE=1");
    expect(x.calls).toContain("run services delete");
  });
  it("다른 실행이 적은 「끝남」을 이번 정리가 끝난 것으로 보지 않는다(전환을 다시 한 뒤의 정리)", () => {
    const x = stop({ runs: ["refuse"], result: "setup-1-1 done" });
    expect([x.r.status, x.open, x.paused], x.out).toEqual([1, true, false]);
    expect(x.calls).not.toMatch(/ delete /);
  });
  it("표시 파일을 볼 수 없으면(권한) 시작하지 않는다", () => {
    const x = stop({ runs: ["ok"], deny: "storage objects describe" });
    expect(x.r.status).toBe(1);
    expect(x.calls).not.toMatch(/scheduler jobs pause|run jobs execute/);
  });
  it("통로가 막히지 않으면 정리를 돌리지 않고 되살린다", () => {
    const x = stop({ runs: ["ok"], stuckOpen: true });
    expect([x.r.status, x.open, x.paused]).toEqual([1, true, false]);
    expect(x.calls).not.toContain("run jobs execute");
  });
  it("시작할 때 이미 멈춰 있던 자동 실행은 켜지 않고 알린다", () => {
    const x = stop({ runs: ["refuse"], paused: true });
    expect([x.open, x.paused]).toEqual([true, true]);
    expect(x.out).toContain("이미 멈춰 있어 그대로 두었습니다");
  });
  it("작업이 없으면 남은 것이 없는지 실제로 보고 끝내며, 이번에 지웠다고 하지 않는다", () => {
    const x = stop({ runs: [], noJob: true });
    expect(x.r.status, x.out).toBe(0);
    expect(x.calls).toMatch(/storage ls [^\n]*\/keep\//);
    expect(x.out).not.toContain("0단계에서 지웠습니다");
    expect(x.out).toContain("남아 있지 않은 것을 확인");
  });
  it.each([
    ["덤프가 남음", { files: "keep/" }],
    ["사본 DB가 남음", { dbs: [`${DB}_cutover`] }],
    ["지우다 멈춘 표시가 남음", { files: "state/", marked: true, paused: true }],
    ["버킷을 볼 수 없음", { deny: "storage ls" }],
    ["DB 목록을 볼 수 없음", { deny: "sql databases list" }],
  ] as [string, Partial<Opt>][])("작업이 없는데 %s: 받는 곳·스케줄러를 지우지 않고 실패로 끝낸다", (_n, o) => {
    const x = stop({ runs: [], noJob: true, ...o });
    expect(x.r.status).toBe(1);
    expect(x.calls).not.toMatch(/ delete /);
    expect(x.out).not.toContain("3/3 끝");
  });
  it("권한 오류 글에 「없음」 문구가 함께 있어도 없는 것으로 치지 않는다", () => {
    const x = stop({ runs: ["ok"], deny: "secrets describe" });
    expect([x.r.status, x.out.includes("3/3 끝")], x.out).toEqual([1, false]);
    expect(x.out).toContain("업로드 토큰: 확인 실패");
    // 도는 회차를 볼 수 없으면 정리를 돌리지 않는다
    const y = stop({ runs: ["ok"], deny: "executions list" });
    expect([y.r.status, y.open, y.paused], y.out).toEqual([1, true, false]);
    expect(y.calls).not.toMatch(/run jobs execute | delete /);
  });
  it("이미 지워진 것은 「없음」으로 알고 끝까지 간다", () => {
    const x = stop({ runs: [], noJob: true });
    expect([x.r.status, x.out.includes("동기화 작업: 없음")], x.out).toEqual([0, true]);
  });
  it("경보 목록을 볼 수 없으면 지운 것으로 치지 않는다", () => {
    const x = stop({ runs: ["ok"], deny: "monitoring policies list" });
    expect(x.r.status).toBe(1);
    expect(x.out).toMatch(/경보를 확인하지 못함/);
    expect(stop({ runs: ["ok"] }).calls).toContain("monitoring policies delete projects/p/alertPolicies/1");
  });
});
