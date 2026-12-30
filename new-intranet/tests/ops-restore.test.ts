/** DB 되살리기 스크립트(deploy/restore-db.sh)를 가짜 gcloud 로 돌림 */
import { describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import { CUT_AT, DB, HOLD, LOCK, PROJECT, read, restoreFakes, restoreState, runRestore } from "./opsFakes";

/** 운영 DB 로 들여오기(복제본에 로그인 끊기를 적는 들여오기와 구분) */
const LIVE_IMPORT = "sql import sql plant8-intranet-db gs";

describe("DB 되살리기 스크립트", () => {
  it("한국 시간을 UTC로 바르게 바꿔 복제한다(9시간 앞)", () => {
    const r = runRestore(["--practice", "2026-12-20 15:00"]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("2026-12-20T06:00:00Z");
    expect(r.calls).toMatch(/sql instances clone \S+ \S+-at-12201500-r\d{8}-[0-9a-f]{8} --point-in-time=2026-12-20T06:00:00Z --async/);
  });
  it("같은 때 시작한 두 실행도 복제본 이름이 다르다: 겹치면 만들지 못한 쪽이 끝날 때 다른 쪽 복제본을 지운다", () => {
    const line = read("deploy/restore-db.sh").match(/^CLONE="\$\{INSTANCE\}.*$/m)![0];
    const r = spawnSync("bash", ["-c", `date() { echo 1; }; INSTANCE=db; WHEN_SEC=1; for i in 1 2 3; do ${line}; echo "$CLONE"; done`], { encoding: "utf8" });
    const names = r.stdout.trim().split("\n");
    expect(names, r.stderr).toHaveLength(3);
    expect(new Set(names).size, r.stdout).toBe(3);
  });
  it("연습은 저장을 막지도 가져오기를 멈추지도 않는다", () => {
    const r = runRestore(["--practice", "2026-12-20 15:00"]);
    expect(r.calls).not.toMatch(/databases create|scheduler jobs pause/);
  });
  it("오래 걸리는 작업은 끝까지 기다린다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n");
    expect(r.status, r.stderr).toBe(0);
    const waits = r.calls.split("\n").filter((l) => l.startsWith("sql operations wait")).length;
    expect(waits).toBe(r.calls.split("\n").filter((l) => l.startsWith("sql ") && l.includes("--async")).length);
    expect(waits).toBeGreaterThan(10);
  });
  it("맨 먼저 저장을 막고 가져오기를 멈춘 뒤 도는 회차를 기다리고, 끝나면 둘 다 푼다(사용자 결정 「되살리는 동안 보기만」)", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n");
    const c = r.calls;
    const i = (s: string) => c.indexOf(s);
    expect(i(`sql databases create ${HOLD}`)).toBeGreaterThan(-1);
    expect(i(`sql databases create ${HOLD}`)).toBeLessThan(i("sql instances clone"));
    expect(i("scheduler jobs pause")).toBeLessThan(i("sql instances clone"));
    expect(i("executions list")).toBeLessThan(i("sql instances clone"));
    expect(i(`sql databases delete ${DB} `)).toBeLessThan(i(`sql databases create ${DB} `));
    expect(i(`sql databases create ${DB} `)).toBeLessThan(i(LIVE_IMPORT));
    expect(i("scheduler jobs resume")).toBeGreaterThan(i(LIVE_IMPORT));
    expect(i(`sql databases delete ${HOLD}`)).toBeGreaterThan(i(LIVE_IMPORT));
    expect(r.holdLeft).toBe(false);
    expect(c).toContain("remove-iam-policy-binding");
    expect(r.stdout).not.toContain("직원들에게");
  });
  it("끝날 때 가져오기를 다시 켜지 못해도 저장 막기는 풀고 복제본도 지운 뒤 --release 를 안내한다(정리가 도중에 멈추지 않는다)", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "scheduler jobs resume");
    expect(r.holdLeft).toBe(false);
    expect(r.calls).toContain("sql instances delete");
    expect(r.stdout).toContain("자동 가져오기를 다시 켜지 못했습니다");
    // 남은 일이 있다고 끝나고(2), --release 가 이어서 켤 기록이 남고, 배포를 막는 잠금은 풀린다
    expect([r.status, r.lock], r.stdout + r.stderr).toEqual([2, ""]);
    expect(r.state).toMatch(/^stage=ready$/m);
    expect(r.state).toMatch(/^sched=ENABLED$/m);
    expect(r.stdout).toContain("--release");
  });
  it("켜기 명령이 실패로 답해도 이미 켜져 있으면 켠 것으로 본다. 정말 꺼져 있으면 --release 를 안내한다", () => {
    const on = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { resumeLies: true });
    expect([on.status, on.state], on.stdout + on.stderr).toEqual([0, ""]);
    expect(on.stdout).toContain("자동 가져오기를 다시 켰습니다");
    const off = runRestore(["--release"], "풀기\n", "scheduler jobs resume", { hold: true, lock: "restore-1-1", state: restoreState("ready") });
    expect(off.status).toBe(2);
    expect(off.stdout).toContain("다시 켜지 못했습니다");
  });
  it("도는 가져오기 회차가 있는지 볼 수 없으면 「없음」으로 넘기지 않고 운영 DB 를 바꾸기 전에 멈춘다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "executions list");
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toMatch(/sql instances clone|--filter=NOT/);
    expect([r.holdLeft, r.lock]).toEqual([false, ""]);
  });
  it("둘이 동시에 되살리면 한쪽만 하고, 늦은 쪽은 앞선 쪽의 저장 막기·기록·잠금을 건드리지 않는다", async () => {
    const f = restoreFakes("", {});
    const go = () => new Promise<{ code: number | null; out: string }>((done) => {
      const p = spawn("bash", ["deploy/restore-db.sh", PROJECT, "2026-12-20 15:00"], { env: f.env });
      let out = "";
      for (const s of [p.stdout, p.stderr]) s.on("data", (d) => (out += d));
      p.on("close", (code) => done({ code, out }));
      p.stdin.end("되살리기\n");
    });
    const both = await Promise.all([go(), go()]);
    const x = f.after(), all = both.map((b) => b.out).join("\n----\n");
    expect(both.map((b) => b.code === 0).sort(), all).toEqual([false, true]);
    expect(both.find((b) => b.code !== 0)!.out).toMatch(/아무것도 바꾸지 않/);
    expect(x.calls.match(/^sql instances clone /gm), all).toHaveLength(1);
    expect(x.calls.match(new RegExp(`^sql databases delete ${HOLD} `, "gm"))).toHaveLength(1);
    expect([x.holdLeft, x.lock, x.state]).toEqual([false, "", ""]);
  });
  it("가져오기를 멈추지 못하면 운영 DB를 바꾸지 않고 저장 막기를 푼다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "scheduler jobs pause");
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain("sql instances clone");
    expect(r.calls).not.toContain(`sql databases delete ${DB} `);
    expect(r.holdLeft).toBe(false);
  });
  it("운영 DB를 비운 뒤 실패하면 저장 막기·가져오기 멈춤을 풀지 않고, 되돌리는 명령과 --release 를 안내한다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", LIVE_IMPORT);
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain("scheduler jobs resume");
    expect(r.holdLeft).toBe(true);
    expect(r.state).toMatch(/^stage=wiped\nsched=ENABLED\nstopped=1\n/);
    // 자료가 다 들어오지 않았으면 풀라고 안내하지 않는다: 같은 명령을 다시 하거나 백업으로 되돌린다(둘 다 이 스크립트로)
    expect(r.stdout).toContain(`restore-db.sh ${PROJECT} "2026-12-20 15:00"`);
    expect(r.stdout).toContain(`restore-db.sh ${PROJECT} --backup 777`);
    expect(r.stdout).not.toMatch(/--release|gcloud sql backups restore/);
  });
  it("운영 DB를 바꾸기 전에 실패하면 저장 막기를 풀고 가져오기를 다시 켠다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "sql instances clone");
    expect(r.status).not.toBe(0);
    expect(r.calls).toContain("scheduler jobs resume");
    expect(r.holdLeft).toBe(false);
    expect(r.calls).not.toContain(`sql databases delete ${DB} `);
    expect(r.stdout).toContain("운영 DB는 바꾸지 않았습니다");
  });
  const again = { hold: true, lock: "restore-1-1" };
  it("비운 뒤 멈춘 되살리기는 풀지 않고 같은 명령으로 다시 한다. 백업·사라질 입력 목록은 처음 받아 둔 것을 쓴다(지금 운영 DB 는 반쯤 바뀐 것)", () => {
    for (const noLive of [false, true]) {
      const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { ...again, noLive, state: restoreState("wiped") });
      expect(r.status, r.stdout + r.stderr).toBe(0);
      expect(r.calls).not.toMatch(/backups create|FROM app_audit_log UNION|FROM app_setting WHERE/);
      expect(r.calls).toContain("sql import csv plant8-intranet-db gs://b/restore/first-lost.csv");
      expect([r.holdLeft, r.lock, r.state]).toEqual([false, "", ""]);
    }
    // 다시 하다 비우기 전에 멈춰도 저장 막기를 풀지 않는다
    const bad = runRestore(["2026-12-20 15:00"], "되살리기\n", "sql instances clone", { ...again, state: restoreState("wiped") });
    expect([bad.status, bad.holdLeft]).toEqual([1, true]);
    expect(bad.state).toContain("stage=wiped");
    expect(bad.lock).toMatch(/^restore-/);
  });
  it("비우기 전에 멈춘 것을 다시 하면 백업·변경 기록을 새로 받는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { ...again, state: restoreState("before", { files: "", backup: "" }) });
    expect(r.status, r.stderr).toBe(0);
    expect(r.calls).toMatch(/backups create[\s\S]*FROM app_audit_log UNION/);
    expect(r.holdLeft).toBe(false);
  });
  it("--release 는 자료가 다 들어온 되살리기만 뒷일을 이어서 끝내고 푼다. 반쯤 들어온 DB 는 풀지 않는다", () => {
    const ok = runRestore(["--release"], "풀기\n", "", { ...again, state: restoreState("data-in") });
    expect(ok.status, ok.stdout + ok.stderr).toBe(0);
    expect(ok.calls).toMatch(/migrate\.cjs --after-restore[\s\S]*first-mail\.csv[\s\S]*first-lost\.csv[\s\S]*scheduler jobs resume/);
    expect([ok.holdLeft, ok.lock, ok.state]).toEqual([false, "", ""]);
    const ready = runRestore(["--release"], "풀기\n", "", { ...again, state: restoreState("ready") });
    expect(ready.status).toBe(0);
    expect(ready.calls).not.toContain("sql import");
    expect(ready.holdLeft).toBe(false);
    expect(runRestore(["--release"], "아니\n", "", { ...again, state: restoreState("data-in") }).holdLeft).toBe(true);
    const half = runRestore(["--release"], "풀기\n", "", { ...again, state: restoreState("wiped") });
    expect([half.status, half.holdLeft, half.lock]).toEqual([1, true, "restore-1-1"]);
    expect(half.calls).not.toContain("scheduler jobs resume");
    // 어디까지 했는지 모르면(기록이 없거나 못 읽음) 풀지도 덮지도 않는다
    for (const args of [["--release"], ["2026-12-20 15:00"]])
      for (const bad of [runRestore(args, "풀기\n", "", again), runRestore(args, "풀기\n", "storage cat", { ...again, state: restoreState("data-in") })]) {
        expect([bad.status, bad.holdLeft, bad.lock]).toEqual([1, true, "restore-1-1"]);
        expect(bad.calls).not.toMatch(/databases (create|delete)|clone/);
      }
  });
  it("도는 중인 되살리기는 이어받지 않는다: Cloud SQL 작업이 돌거나, 확인을 묻는 사이 잠금이 바뀌면 그만둔다", () => {
    const busy = runRestore(["--release"], "풀기\n", "", { ...again, state: restoreState("data-in"), sqlBusy: true });
    expect([busy.status, busy.holdLeft, busy.lock]).toEqual([1, true, "restore-1-1"]);
    const moved = runRestore(["--release"], "풀기\n", "", { ...again, state: restoreState("data-in"), steal: "sql operations list" });
    expect([moved.status, moved.holdLeft, moved.lock]).toEqual([1, true, "restore-9-9"]);
    expect(runRestore(["--release"], "아니\n", "", { ...again, state: restoreState("data-in", { stopped: "0" }) }).stdout).toContain("정말 닫혔는지");
  });
  it("다른 창이 이어받으면 앞선 창은 다음 일을 하지 않고, 저장 막기·기록·남의 잠금을 건드리지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { steal: `sql databases create ${DB} ` });
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain(LIVE_IMPORT);
    expect([r.holdLeft, r.lock]).toEqual([true, "restore-9-9"]);
    expect(r.state).toMatch(/^stage=wiped\nsched=ENABLED\nstopped=0/);
  });
  it("원래 꺼져 있던 자동 가져오기는 끝나도, 멈춘 뒤 --release 해도 켜지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { sched: "PAUSED" });
    expect(r.status, r.stderr).toBe(0);
    expect(r.calls).not.toMatch(/scheduler jobs (pause|resume)/);
    const rel = runRestore(["--release"], "풀기\n", "", { ...again, state: restoreState("data-in", { sched: "PAUSED" }) });
    expect(rel.holdLeft).toBe(false);
    expect(rel.calls).not.toContain("scheduler jobs resume");
  });
  it("저장 막기 표시를 지우지 못하면 끝났다고 하지 않고 운영 잠금도 놓지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", `databases delete ${HOLD}`);
    expect(r.status).not.toBe(0);
    expect(r.stdout).not.toContain("완료:");
    expect(r.lock).toMatch(/^restore-/);
    expect(r.state).toContain("stage=ready");
  });
  it("비운다는 기록을 적지 못하면 비우지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", `storage cp - gs://${PROJECT}-intranet-migrate/state`);
    expect(r.stderr).toContain("되살리기 기록을 적지 못했습니다");
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain(`sql databases delete ${DB} `);
    expect(r.holdLeft).toBe(false);
    expect(runRestore(["2026-12-20 15:00"], "되살리기\n").stages).toEqual(["before", "wiped", "data-in", "ready"]);
  });
  it("이미 시작한 저장이 끝난 뒤에 백업하고 변경 기록을 받는다. 끝나지 않으면 되살리지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { saves: ["2", "1", "0"] });
    expect(r.status, r.stderr).toBe(0);
    expect(r.calls.match(/FROM app_save_running/g)).toHaveLength(3);
    expect(r.calls.lastIndexOf("FROM app_save_running")).toBeLessThan(r.calls.indexOf("backups create"));
    expect(r.calls.indexOf(`databases create ${HOLD}`)).toBeLessThan(r.calls.indexOf("FROM app_save_running"));
    const stuck = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { saves: Array(40).fill("1") });
    expect([stuck.status, stuck.holdLeft]).toEqual([1, false]);
    expect(stuck.calls).not.toContain(`sql databases delete ${DB} `);
    expect(runRestore(["2026-12-20 15:00"], "되살리기\n", "FROM app_save_running").stdout).toContain("6분 기다립니다");
  });
  it("백업 번호로도 같은 길을 간다: 운영에 바로 덮지 않고 복제본에 되살려 쓴다", () => {
    const r = runRestore(["--backup", "123"], "되살리기\n");
    expect(r.status, r.stderr).toBe(0);
    expect(r.calls).toMatch(/sql backups restore 123 --restore-instance=\S+-at-12010305-r\d{8}-[0-9a-f]{8} --backup-instance=\S+/);
    expect(r.calls).not.toContain("--point-in-time");
    expect(r.calls).toContain("backups create");
    expect(r.stdout).toContain("8일보다 전 자료");
    expect(runRestore(["--practice", "--backup", "123"]).calls).not.toMatch(/databases create|backups create/);
  });
  it("지금 웹 버전이 표를 맞추지 못하면 아무것도 막거나 지우기 전에 멈춘다. 맞추는 파일이 없으면 성공으로 넘기지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "grep -q after-restore dist/migrate.cjs");
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toMatch(/databases (create|delete)|clone/);
    expect([r.lock, r.state]).toEqual(["", ""]);
    expect(runRestore(["2026-12-20 15:00"], "되살리기\n").calls).toContain("^@^-c@exec node dist/migrate.cjs --after-restore ");
  });
  it("사라진 입력은 실제 가장 이른 날짜부터 찾으라 하고, 직원 계정에 한 일을 먼저 알린다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n");
    expect(r.stdout).toContain("사람과 건수: 홍길동 3건, 김 1건");
    expect(r.stdout).toMatch(/할 일: 먼저 아래 직원 계정[^\n]*2026-12-21 이, 신입: 수정\n할 일: [^\n]*기간 시작을 2026-12-19로/);
  });
  it("할 일은 창이 어디서 닫혀도 --release 가 다시 보인다: 풀기 전, 푼 뒤, 자동 가져오기만 남았을 때", () => {
    const what = ["반려 메일 보내는 곳을", "사라진 입력을 변경 기록에 넣지 못했습니다"];
    const stuck = runRestore(["2026-12-20 15:00"], "되살리기\n", `databases delete ${HOLD}`);
    expect(stuck.state).toMatch(/\ntodo=먼저 아래 직원 계정[^\n]*이, 신입: 수정\ntodo=[^\n]*홍길동 3건/);
    const rel = runRestore(["--release"], "풀기\n", "", { hold: true, lock: stuck.lock, state: stuck.state });
    expect([rel.status, rel.holdLeft, rel.state]).toEqual([0, false, ""]);
    expect(rel.stdout).toMatch(/할 일: 먼저 아래 직원 계정[^\n]*이, 신입: 수정\n할 일: [^\n]*홍길동 3건/);
    const lines = restoreState("ready") + what.map((t) => `todo=${t} (gcloud storage cp a=b .)\n`).join("");
    for (const [hold, sched] of [[true, "ENABLED"], [false, "ENABLED"], [false, "PAUSED"]] as const) {
      const x = runRestore(["--release"], "풀기\n", "", { hold, lock: hold ? "restore-1-1" : undefined, state: lines.replace("sched=ENABLED", `sched=${sched}`) });
      expect([x.status, x.state, x.holdLeft], x.stdout + x.stderr).toEqual([0, "", false]);
      for (const t of what) expect(x.stdout).toContain(`할 일: ${t} (gcloud storage cp a=b .)`);
    }
    // 자동 가져오기를 또 켜지 못하면 기록과 할 일이 남는다
    const again2 = runRestore(["--release"], "풀기\n", "scheduler jobs resume", { state: lines });
    expect(again2.status).toBe(2);
    expect(again2.state).toContain(`todo=${what[1]}`);
  });
  it("비우기 전에 멈춘 뒤 자동 가져오기만 남았으면, 이어서 켠 뒤에도 되살렸다고 하지 않는다", () => {
    const left = runRestore(["--release"], "풀기\n", "", { state: restoreState("ready", { what: "" }) });
    expect([left.status, left.state]).toEqual([0, ""]);
    expect(left.calls).toContain("scheduler jobs resume");
    expect(left.stdout).not.toContain("완료:");
    const stop = runRestore(["--release"], "풀기\n", "scheduler jobs resume", { hold: true, lock: "restore-1-1", state: restoreState("before") });
    expect(stop.state).toMatch(/^stage=ready\n[\s\S]*\nwhat=\n/);
  });
  it("복제본의 로그인을 모두 끊은 뒤 내보낸다. 끊지 못하면 운영 DB 를 비우지 않는다", () => {
    const c = runRestore(["2026-12-20 15:00"], "되살리기\n").calls;
    const cut = c.search(/sql import sql plant8-intranet-db-at-\S+ \S+-cut\.sql/);
    expect(cut).toBeGreaterThan(c.indexOf("sql instances clone"));
    expect(cut).toBeLessThan(c.indexOf("sql export sql"));
    const bad = runRestore(["2026-12-20 15:00"], "되살리기\n", "-cut.sql --database");
    expect([bad.status === 0, bad.holdLeft]).toEqual([false, false]);
    expect(bad.calls).not.toContain(`sql databases delete ${DB} `);
  });
  it("변경 기록 파일을 확인하지 못하면 「사라진 입력 없음」으로 넘기지 않고 운영 DB 를 지우기 전에 멈춘다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", `storage objects describe gs://${PROJECT}-intranet-migrate/restore`);
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain(`sql databases delete ${DB} `);
    expect(r.holdLeft).toBe(false);
    expect(r.stdout).toContain("변경 기록 파일을 확인하지 못해");
  });
  // 뒷일마다 규칙은 하나: 다시 하면 되는 실패는 풀지 않고 멈추고 --release 가 잇는다
  it.each([
    ["변경 기록 넣기", "--table=app_audit_restore_tmp"], ["변경 기록 다시 넣는 SQL", "-lost.sql --database"], ["받아 둔 변경 기록 읽기", "storage cat gs://b/restore/first-lost.csv"],
    ["사람별 건수 내보내기", "FROM app_audit_restore_tmp t WHERE t.lost = 1"], ["사람별 건수 읽기", "-lost-who.csv"],
    ["메일 보내는 곳 넣기", "--table=app_setting_restore_tmp"], ["받아 둔 메일 보내는 곳 읽기", "storage objects describe gs://b/restore/first-mail.csv"],
  ])("뒷일이 실패하면(%s) 풀지 않고 멈추고, --release 가 이어서 끝까지 하며 되돌아간 직원 계정을 알린다", (_, failOn) => {
    const start = { hold: true, lock: "restore-1-1", state: restoreState("data-in") };
    const bad = runRestore(["--release"], "풀기\n", failOn, start);
    expect([bad.status, bad.holdLeft], bad.stdout + bad.stderr).toEqual([1, true]);
    expect(bad.state).toMatch(/^stage=data-in$/m);
    expect(bad.stdout).toMatch(/이어서 끝내려면: \S.* --release/);
    expect(bad.stdout).not.toMatch(/완료:|할 일:/);
    const ok = runRestore(["--release"], "풀기\n", "", { ...start, lock: bad.lock, state: bad.state, objs: bad.objs });
    expect([ok.status, ok.holdLeft, ok.state], ok.stdout + ok.stderr).toEqual([0, false, ""]);
    expect(ok.stdout).toContain("할 일: 먼저 아래 직원 계정");
  });
  it("소스 규칙: 뒷일(put_…)은 모두 실패를 가려 멈추고, 자료가 들어온 뒤 내보내는 파일에는 실행 번호가 붙는다", () => {
    const sh = read("deploy/restore-db.sh"), finish = sh.slice(sh.indexOf("\nfinish() {"), sh.indexOf("\n}", sh.indexOf("\nfinish() {")));
    const puts = [...sh.matchAll(/^(put_\w+)\(\)/gm)].map((m) => m[1]);
    expect(puts.length).toBeGreaterThan(2);
    for (const p of puts) expect(finish, p).toMatch(new RegExp(`^  (rc=0; )?${p}( "\\$kept")? \\|\\| rc=\\$\\?$`, "m"));
    // 멈추는 갈래의 수 = 뒷일 수 + 표 맞추기 + 사람별 건수
    expect(finish.match(/exit 1/g)).toHaveLength(puts.length + 2);
    const late = sh.slice(sh.indexOf("\nput_keep() {"), sh.indexOf("\nlast_words() {"));
    for (const m of late.matchAll(/export_csv "([^"]+)"/g)) expect(m[1]).toContain("$S_files-$S_run-");
  });
  it("확인용 파일을 내보낸 뒤 읽기만 실패해도 --release 가 이어진다(같은 이름의 파일이 있으면 내보내기는 실패한다)", () => {
    for (const [failOn, closed] of [["-lost-who.csv", undefined], ["-closed-now.csv", "2027-02-01 10:00:00"]] as const) {
      const start = { hold: true, lock: "restore-1-1", state: restoreState("data-in"), closed };
      // 읽기(storage cat·describe)만 막는다
      const bad = runRestore(["--release"], "풀기\n", `storage cat"*"${failOn}`, start);
      expect([bad.status, bad.holdLeft], bad.stdout + bad.stderr).toEqual([1, true]);
      const ok = runRestore(["--release"], "풀기\n", "", { ...start, lock: bad.lock, state: bad.state, objs: bad.objs });
      expect([ok.status, ok.holdLeft], ok.stdout + ok.stderr).toEqual([0, false]);
    }
  });
  it("받아 둔 파일이 없어졌거나 끝까지 오지 않은 것은 다시 해도 소용없으므로 풀고 할 일로 알린다. 변경 기록이면 직원 계정부터 확인하게 한다", () => {
    for (const how of ["gone", "cut"] as const) {
      const run = (f: string) => runRestore(["--release"], "풀기\n", "", { hold: true, lock: "restore-1-1", state: restoreState("data-in"), [how]: f });
      const lost = run("-lost.csv"), mail = run("-mail.csv");
      expect([lost.status, lost.holdLeft, mail.status, mail.holdLeft], lost.stdout + lost.stderr + mail.stderr).toEqual([0, false, 0, false]);
      expect(lost.stdout).toMatch(/할 일: 먼저 직원 현황에서[^\n]*로그인[^\n]*비밀번호[^\n]*\n할 일: 사라진 입력을 변경 기록에 넣었는지 확인하지 못했습니다[^\n]*「\[되살리기로 사라짐\]」으로 검색/);
      expect(lost.stdout).not.toMatch(/넣지 못했습니다|보이지 않습니다/);
      expect(lost.calls).not.toContain("--table=app_audit_restore_tmp");
      expect(mail.stdout).toMatch(/할 일: 먼저 아래 직원 계정/);
      expect(mail.stdout).toMatch(/할 일: 반려 메일 보내는 곳을[^\n]*시스템 설정/);
    }
  });
  it("읽기가 실패한 글에 404 나 「없음」 문구가 섞여 있어도 파일이 없는 것으로 치지 않는다", () => {
    for (const msg of ["PERMISSION_DENIED: gs://b/x not found: 404", "HTTPError 503 (request 4041)", "UNAUTHENTICATED: resource does not exist"]) {
      const r = runRestore(["--release"], "풀기\n", `storage objects describe gs://b/restore/first-closed.csv"*) echo "${msg}" >&2; exit 1;; *"없는 명령`, { hold: true, lock: "restore-1-1", state: restoreState("data-in") });
      expect([msg, r.status, r.holdLeft], r.stdout + r.stderr).toEqual([msg, 1, true]);
      expect(r.state).toMatch(/^stage=data-in$/m);
    }
  });
  it("끝의 가져오기 안내는 자동 가져오기의 실제 상태대로 말한다(처음부터 끝까지 한 때도, --release 로 이은 때도)", () => {
    const next = "다음 가져오기 회차가";
    for (const [sched, has] of [["ENABLED", true], ["PAUSED", false], ["none", false]] as const) {
      const rel = runRestore(["--release"], "풀기\n", "", { hold: true, lock: "restore-1-1", state: restoreState("data-in", { sched }) });
      expect([rel.status, rel.stdout.includes("예전 인트라넷 자료:"), rel.stdout.includes(next)], rel.stdout + rel.stderr).toEqual([0, true, has]);
      expect(rel.stdout).not.toContain("다음 회차가");
    }
    expect(runRestore(["2026-12-20 15:00"], "되살리기\n").stdout).toContain(next);
    const off = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { sched: "PAUSED" }).stdout;
    expect(off).toContain("꺼져 있어");
    expect(off).not.toContain(next);
  });
  it("되살리는 도중 자동 가져오기 작업이 지워졌으면 켰다고도, 다음 회차가 가져온다고도 하지 않는다", () => {
    for (const r of [runRestore(["2026-12-20 15:00"], "되살리기\n", "", { jobGone: LIVE_IMPORT }), runRestore(["--release"], "풀기\n", "", { hold: true, lock: "restore-1-1", state: restoreState("data-in"), sched: "none" }),
      runRestore(["--release"], "풀기\n", "", { state: restoreState("ready"), sched: "none" })]) {
      expect([r.status, r.state, r.holdLeft], r.stdout + r.stderr).toEqual([0, "", false]);
      expect(r.stdout).toContain("자동 가져오기 작업이 없어");
      expect(r.stdout).toContain("자동 가져오기가 없어 저절로 가져오지 않습니다");
      expect(r.stdout).not.toMatch(/다음 가져오기 회차가|다시 켰습니다/);
    }
  });
  it("전환 도중의 자료로 되살렸으면 자동 가져오기가 켜져 있든 없든 전환 전 자료라고도, 다시 가져온다고도 하지 않는다(육-04)", () => {
    for (const sched of ["ENABLED", "PAUSED", "none"]) {
      const start = { hold: true, lock: "restore-1-1", sched, notDone: "broken" as const, state: restoreState("data-in", { sched }) };
      const stuck = runRestore(["--release"], "풀기\n", `databases delete ${HOLD}`, start);
      for (const r of [runRestore(["--release"], "풀기\n", "", start), runRestore(["--release"], "풀기\n", "", { hold: true, lock: stuck.lock, state: stuck.state, sched }),
        // 저장 막기는 풀렸고 자동 가져오기 켜기만 남았던 것: 그사이 전환을 끝냈을 수 있다(칠-04)
        runRestore(["--release"], "풀기\n", "", { sched, state: `${restoreState("ready", { sched }).trimEnd()}\ncut=broken\n` })]) {
        expect([sched, r.status], r.stdout + r.stderr).toEqual([sched, 0]);
        const line = /^예전 인트라넷 자료: .*$/m.exec(r.stdout)?.[0] ?? "";
        expect(line).toMatch(/전환이 자료를 바꾸던 도중.*안내가 보이는 동안은 저장도, 자동 가져오기도 되지 않습니다.*다시 되살리거나.*전환 상태에 적힌 대로.*이미 끝냈으면 전환은 다시 하지 않습니다/);
        // 전환을 끝냈어도 자동 가져오기가 꺼져 있으면 할 일이 남는다(팔-05)
        const auto = /^자동 가져오기: .*$/m.exec(r.stdout)?.[0] ?? "";
        expect([sched, auto]).toEqual([sched, expect.stringMatching(sched === "ENABLED" ? /지금 켜져 있습니다/ : sched === "none" ? /없으니 시스템 담당에게/ : /켜세요: gcloud scheduler jobs resume/)]);
        expect(line).not.toMatch(/전환 전의 것|다음 가져오기 회차|resume/);
      }
    }
  });
  it("자동 가져오기 작업이 없을 때의 할 일은 되살린 자료가 전환의 어디쯤인지로 가른다. 풀다가 멈춰 --release 로 이어도 같다", () => {
    const closed = "2027-02-01 10:00:00", gone = { hold: true, lock: "restore-1-1", sched: "none" }, ask = "시스템 담당에게 알려";
    const line = (out: string) => /^예전 인트라넷 자료: .*$/m.exec(out)?.[0] ?? "";
    for (const [name, start, failOn, says, todo] of [
      ["전환 전", { notDone: true }, "", "전환 전의 것이라", true],
      ["전환 뒤 정리 전", {}, "", "한 달 정리 전이라", true],
      ["정리 끝", { closed }, "", "할 일이 없습니다", false],
      ["정리한 적은 있지만 전환 전 자료", { closed, notDone: true }, "", "전환 전의 것이라", true],
      ["정리했는지 모름", { closed: null }, "", "확인하지 못했습니다", true],
      ["되살린 DB 를 읽지 못함", {}, "-closed-now.csv", "확인하지 못했습니다", true],
    ] as const) {
      const r = runRestore(["--release"], "풀기\n", failOn, { ...gone, ...start, state: restoreState("data-in") });
      expect([name, r.status, r.holdLeft], r.stdout + r.stderr).toEqual([name, 0, false]);
      expect(line(r.stdout), name).toContain(says);
      expect([name, line(r.stdout).includes(ask), line(r.stdout).includes("할 일이 없습니다")]).toEqual([name, todo, !todo]);
      if (failOn) continue;
      const stuck = runRestore(["--release"], "풀기\n", `databases delete ${HOLD}`, { ...gone, ...start, state: restoreState("data-in") });
      expect(line(runRestore(["--release"], "풀기\n", "", { ...gone, lock: stuck.lock, state: stuck.state }).stdout), name).toBe(line(r.stdout));
    }
    // 앞 버전이 남긴 기록에는 어디쯤인지가 없다
    expect(line(runRestore(["--release"], "풀기\n", "", { ...gone, state: restoreState("ready") }).stdout)).toContain("확인하지 못했습니다");
  });
  it("끝 안내는 처음 상태가 아니라 끝날 때의 상태를 말한다: 그사이 켰으면 다음 회차를, 확인하지 못했으면 확인하지 못했다고 한다", () => {
    const start = { hold: true, lock: "restore-1-1", state: restoreState("data-in", { sched: "PAUSED" }) };
    expect(runRestore(["--release"], "풀기\n", "", { ...start, sched: "ENABLED" }).stdout).toContain("다음 가져오기 회차가");
    const blind = runRestore(["--release"], "풀기\n", "scheduler jobs describe", start);
    expect([blind.status, blind.holdLeft], blind.stdout + blind.stderr).toEqual([0, false]);
    expect(blind.stdout).toContain("켜져 있는지 확인하지 못했습니다");
    expect(blind.stdout).not.toMatch(/다음 가져오기 회차가|저절로 가져오지 않습니다/);
  });
  it("자동 가져오기 켜기만 남은 채 다시 되살려도 처음 상태를 잊지 않고 끝에 켠다. 사람이 꺼 둔 것은 그대로 둔다", () => {
    const left = runRestore(["2026-12-20 15:00"], "되살리기\n", "scheduler jobs resume");
    expect([left.status, left.holdLeft]).toEqual([2, false]);
    for (const state of [left.state, restoreState("before")])
      for (const args of [["2026-12-20 14:00"], ["--backup", "777"]]) {
        const r = runRestore(args, "되살리기\n", "", { state });
        expect([r.status, r.state], r.stdout + r.stderr).toEqual([0, ""]);
        expect(r.calls).toContain("scheduler jobs resume");
        expect(r.stdout).toContain("앞선 되살리기가 멈춰 둔 자동 가져오기");
        expect(r.stdout).not.toContain("되살리기 전에도 꺼져 있었으므로");
      }
    // 또 켜지 못해도, 비우기 전에 멈춰도 처음 상태가 이어진다
    expect(runRestore(["2026-12-20 14:00"], "되살리기\n", "scheduler jobs resume", { state: left.state }).state).toMatch(/^sched=ENABLED$/m);
    expect(runRestore(["2026-12-20 14:00"], "되살리기\n", "sql instances clone", { state: left.state }).calls).toContain("scheduler jobs resume");
    const off = runRestore(["2026-12-20 14:00"], "되살리기\n", "", { state: restoreState("ready", { sched: "PAUSED" }) });
    expect([off.status, off.calls.includes("scheduler jobs resume")], off.stdout + off.stderr).toEqual([0, false]);
  });
  it("앞선 기록을 지우지 못했으면 알린다(다음 되살리기가 그 기록의 처음 상태를 이어 쓴다)", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "storage rm");
    expect([r.status, r.holdLeft], r.stdout + r.stderr).toEqual([0, false]);
    expect(r.stdout).toMatch(/되살리기 기록을 지우지 못했습니다[^\n]*--release/);
  });
  it("받아 둔 파일 넣기가 늘 실패하면 --backup 도 같은 곳에서 멈춘다. 안내대로 그 파일을 옮기고 --release 하면 풀고 할 일로 알린다", () => {
    for (const [file, failOn, todo] of [["lost", "--table=app_audit_restore_tmp", "할 일: 먼저 직원 현황에서"], ["lost", "FROM app_audit_restore_tmp t WHERE t.lost = 1", "할 일: 먼저 직원 현황에서"], ["mail", "--table=app_setting_restore_tmp", "할 일: 반려 메일 보내는 곳을"]]) {
      const start = { hold: true, lock: "restore-1-1", state: restoreState("data-in") };
      for (const [args, word] of [[["--release"], "풀기\n"], [["--backup", "777"], "되살리기\n"]] as const) {
        const bad = runRestore([...args], word, failOn, start);
        expect([bad.status, bad.holdLeft], bad.stdout + bad.stderr).toEqual([1, true]);
        expect(bad.stdout).toContain(`gcloud storage mv gs://b/restore/first-${file}.csv gs://b/restore/first-${file}-held.csv`);
      }
      const ok = runRestore(["--release"], "풀기\n", failOn, { ...start, gone: `-${file}.csv` });
      expect([ok.status, ok.holdLeft, ok.state], ok.stdout + ok.stderr).toEqual([0, false, ""]);
      expect(ok.stdout).toContain(todo);
      // 넣기는 됐는데 건수만 못 읽은 때도 이 길로 온다: 넣지 못했다고 잘라 말하지 않는다
      expect(ok.stdout).not.toMatch(/변경 기록에 넣지 못했|화면에는 보이지 않/);
    }
  });
  it.each(["--after-restore ", "-closed.sql --database"])("건너뛰면 안 되는 단계(%s)에서 멈추면 파일을 옮기라고 하지 않는다", (failOn) => {
    const r = runRestore(["--release"], "풀기\n", failOn, { hold: true, lock: "restore-1-1", state: restoreState("data-in"), closed: "2027-02-01 10:00:00" });
    expect([r.status, r.holdLeft], r.stdout + r.stderr).toEqual([1, true]);
    expect(r.stdout).toContain("건너뛰면 안 됩니다");
    expect(r.stdout).not.toContain("storage mv");
  });
  it("다시 내보내는 확인용 파일이 끝까지 오지 않았으면 「사라진 입력 없음」이라 하지 않고 멈추고, --release 가 새로 내보낸다", () => {
    for (const cut of ["-lost-who.csv", "-closed-now.csv"]) {
      const start = { hold: true, lock: "restore-1-1", state: restoreState("data-in"), closed: "2027-02-01 10:00:00" };
      const bad = runRestore(["--release"], "풀기\n", "", { ...start, cut });
      expect([bad.status, bad.holdLeft], bad.stdout + bad.stderr).toEqual([1, true]);
      expect(bad.stdout).not.toMatch(/사라진 입력은 없습니다|완료:/);
      const ok = runRestore(["--release"], "풀기\n", "", { ...start, lock: bad.lock, state: bad.state, objs: bad.objs });
      expect([ok.status, ok.holdLeft], ok.stdout + ok.stderr).toEqual([0, false]);
    }
  });
  it("소스 규칙: 내보낸 파일은 끝 표시를 보는 함수(saved_…)로만 읽고, 자동 가져오기의 지금 상태는 sched_now 한 곳에서만 묻는다", () => {
    const sh = read("deploy/restore-db.sh").split("\n").filter((l) => !/^\s*#/.test(l));
    // 저장 건수(-saves-)만 예외: 숫자 하나라 비었거나 끊기면 「확인하지 못함」으로 기다린다
    const cats = sh.filter((l) => l.includes("gcloud storage cat") && !l.includes("-saves-"));
    expect(cats.filter((l) => !/storage cat "\$1"/.test(l))).toEqual([]);
    expect(cats).toHaveLength(3); // obj_read, saved_whole, saved_read
    // 끝 표시가 없는 것을 읽는 obj_read 는 스크립트가 스스로 올린 두 파일(기록, 정리한 때 목록)에만 쓴다
    expect(sh.flatMap((l) => [...l.matchAll(/obj_read "([^"]+)"/g)].map((m) => m[1])).sort()).toEqual(["$CLOSINGS", "$STATE"]);
    expect(sh.filter((l) => l.includes("scheduler jobs describe"))).toHaveLength(2); // 있나 묻기와 상태 읽기, 둘 다 sched_now 안
    // 처음 상태는 새로 되살릴 때 한 번만 정한다
    expect(sh.filter((l) => /(^|[\s;&|])S_sched=/.test(l) && !l.includes("S_stage=\"\"; S_sched=\"\"; S_stopped"))).toHaveLength(1);
  });
  it("비우기 전에 멈추며 저장 막기는 풀었는데 자동 가져오기도 못 켜고 기록도 못 고쳤으면, --release 가 켜기를 이어서 묻는다", () => {
    const r = runRestore(["--release"], "풀기\n", "", { state: restoreState("before") });
    expect([r.status, r.state], r.stdout + r.stderr).toEqual([0, ""]);
    expect(r.calls).toContain("scheduler jobs resume");
    expect(r.stdout).not.toContain("완료:");
  });
  it("메일 보내는 곳은 되살린 것 대신 지금 것을 둔다: 운영 DB 를 지우기 전에 받고, 넣지 못하면 풀지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n");
    const out = r.calls.indexOf("FROM app_setting WHERE k IN ('smtpHost'"), drop = r.calls.indexOf(`sql databases delete ${DB} `), back = r.calls.indexOf("--table=app_setting_restore_tmp");
    expect(out).toBeGreaterThan(0);
    expect(drop).toBeGreaterThan(out);
    expect(back).toBeGreaterThan(drop);
    const bad = runRestore(["2026-12-20 15:00"], "되살리기\n", "--table=app_setting_restore_tmp");
    expect([bad.status, bad.holdLeft], bad.stderr).toEqual([1, true]);
  });
  it("배포나 비밀 바꾸기가 도는 중이면 되살리지 않고, 남의 잠금은 그대로 둔다", () => {
    for (const lock of ["rotate-1-1", "github-1-1", "deploy-1-1"]) {
      const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { lock });
      expect(r.status).toBe(1);
      expect(r.calls).not.toMatch(/clone|import|databases delete|databases create/);
      expect(r.stderr).toContain("unlock.sh");
      expect(r.lock).toBe(lock);
    }
  });
  it("운영 잠금을 맨 먼저 얻고 끝나면 푼다. 운영 DB 를 비운 뒤 멈추면 쥔 채 두고 --release 가 저장 막기와 함께 푼다", () => {
    const ok = runRestore(["2026-12-20 15:00"], "되살리기\n");
    expect(ok.calls.indexOf(`run jobs create ${LOCK}`)).toBeGreaterThan(-1);
    expect(ok.calls.indexOf(`run jobs create ${LOCK}`)).toBeLessThan(ok.calls.indexOf(`databases create ${HOLD}`));
    expect(ok.lock).toBe("");
    expect(runRestore(["2026-12-20 15:00"], "되살리기\n", "sql instances clone").lock).toBe("");
    const half = runRestore(["2026-12-20 15:00"], "되살리기\n", LIVE_IMPORT);
    expect(half.lock).toMatch(/^restore-/);
    expect(runRestore(["--release"], "풀기\n", "", { hold: true, lock: half.lock, state: half.state }).lock).toBe(half.lock);
    expect(runRestore(["2026-12-20 15:00"], "되살리기\n", "", { hold: true, lock: half.lock, state: half.state }).lock).toBe("");
    const other = runRestore(["--release"], "풀기\n", "", { hold: true, lock: "deploy-1-1", state: half.state });
    expect(other.status).toBe(1);
    expect(other.holdLeft).toBe(true);
    expect(other.lock).toBe("deploy-1-1");
  });
  it("저장 막기를 풀기 전에 되살린 자료의 표를 지금 버전에 맞춘다. 맞추지 못하면 풀지 않고, --release 가 다시 맞춘다", () => {
    const ok = runRestore(["2026-12-20 15:00"], "되살리기\n");
    const mig = ok.calls.indexOf("--after-restore "), open = ok.calls.indexOf(`databases delete ${HOLD}`);
    expect(ok.calls).toMatch(/run jobs deploy \S+-migrate .*--image=img-serving .*DB_PASSWORD=\S+:5 .*--execute-now --wait/);
    expect(mig).toBeGreaterThan(ok.calls.indexOf(LIVE_IMPORT));
    expect(mig).toBeLessThan(ok.calls.indexOf("sql import csv"));
    expect(mig).toBeLessThan(open);
    expect(ok.calls).toMatch(/run jobs delete \S+-migrate/);
    const bad = runRestore(["2026-12-20 15:00"], "되살리기\n", "--after-restore ");
    expect(bad.status).not.toBe(0);
    expect(bad.holdLeft).toBe(true);
    expect(bad.lock).toMatch(/^restore-/);
    // 자료는 다 들어왔으므로 이어서 끝내는 길과 되돌리는 길을 화면에 함께 적는다
    expect(bad.stdout).toMatch(/이어서 끝내려면: \S.* --release/);
    expect(bad.stdout).toMatch(/되돌리려면: \S.* --backup 777/);
    const still = runRestore(["--release"], "풀기\n", "--after-restore ", { hold: true, lock: bad.lock, state: bad.state });
    expect([still.status, still.holdLeft]).toEqual([1, true]);
    expect(runRestore(["--release"], "풀기\n", "", { hold: true, lock: still.lock, state: still.state }).holdLeft).toBe(false);
  });
  it("한 달 뒤 정리를 마친 뒤였으면 비우기 전에 그 때를 받아 두었다가 되살린 자료에 다시 적는다. 정리 전이면 아무것도 적지 않고, 읽지 못하면 할 일로 알린다", () => {
    const go = (closed?: string | null, o = {}) => runRestore(["2026-12-20 15:00"], "되살리기\n", "", { closed, ...o });
    const r = go("2027-02-01 10:00:00"), c = r.calls;
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(c.search(/sql export csv \S+ \S+-closed\.csv .*closed_at/)).toBeGreaterThan(-1);
    expect(c.search(/sql export csv \S+ \S+-closed\.csv/)).toBeLessThan(c.indexOf(`sql databases delete ${DB} `));
    expect(c.search(/sql import sql \S+ \S+-closed\.sql/)).toBeGreaterThan(c.indexOf("--after-restore "));
    expect(c).toContain("closed_at = '2027-02-01 10:00:00'");
    expect(r.stdout).toContain("한 달 정리를 마친 상태");
    const no = go();
    expect(no.calls).not.toContain("-closed.sql");
    expect(no.stdout).not.toMatch(/한 달 정리를 마친 상태|할 일: 전환 뒤 한 달 정리/);
    // 멈춘 것을 이어받아도 처음 받아 둔 것을 쓴다. 그 파일이 없던 때의 기록이면 넘겨짚지 않고 알린다
    expect(go("2027-02-01 10:00:00", { hold: true, lock: "restore-1-1", state: restoreState("wiped") }).calls).toContain("gs://b/restore/first-closed.sql");
    const wiped = { hold: true, lock: "restore-1-1", state: restoreState("wiped") };
    for (const x of [go(null, wiped), go("2027-02-01")]) {
      expect([x.status, x.calls.includes("-closed.sql")]).toEqual([0, false]);
      expect(x.stdout).toMatch(/할 일: 전환 뒤 한 달 정리/);
    }
  });
  it.each(["-closed.sql --database", "-closed-now.csv", "-closed.csv"])("한 달 정리 결과를 되살린 자료에 적다가 실패하면(%s) 저장 막기를 풀지 않고 멈추고, --release 가 이어서 적는다", (failOn) => {
    // 셋째는 받아 둔 파일이 있는데 읽지 못한 것(권한·네트워크)
    const T = "2027-02-01 10:00:00";
    const bad = runRestore(["--release"], "풀기\n", failOn, { hold: true, lock: "restore-1-1", state: restoreState("data-in"), closed: T });
    expect([bad.status, bad.holdLeft], bad.stdout).toEqual([1, true]);
    expect(bad.state).toMatch(/^stage=data-in$/m);
    expect(bad.stdout).toMatch(/이어서 끝내려면: \S.* --release/);
    expect(bad.stdout).not.toMatch(/완료:|비웠습니다/);
    const ok = runRestore(["--release"], "풀기\n", "", { hold: true, lock: bad.lock, state: bad.state, closed: T });
    expect([ok.status, ok.holdLeft], ok.stdout).toEqual([0, false]);
    expect(ok.calls).toContain(`closed_at = '${T}'`);
    expect(ok.stdout).toContain("한 달 정리를 마친 상태");
  });
  it("전환이 끝나기 전 시각으로 되살려 지문·적어 둔 업체 이름이 남았으면 비웠다고 하지 않고 남겼다고 알린다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { closed: "2027-02-01 10:00:00", notDone: true });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).not.toMatch(/비웠습니다|한 달 정리를 마친 상태/);
    expect(r.stdout).toMatch(/할 일: 되살린 자료는 전환이 끝나기 전의 것이라[^\n]*남겨 두었습니다/);
  });
  it("정리를 마친 뒤 전환 전 자료로 되살렸다가 그 전환이 끝난 뒤의 자료로 또 되살려도 정리를 마친 것으로 남는다. 다시 한 다른 전환이면 적용하지 않는다", () => {
    const T = "2027-02-01 10:00:00", go = (o: object) => runRestore(["2026-12-20 15:00"], "되살리기\n", "", o);
    const first = go({ closed: T, notDone: true });
    expect(first.status, first.stdout + first.stderr).toBe(0);
    // 이제 운영 DB 에는 정리한 사실이 없다(closed 없음). 버킷만 이어진다
    const back = go({ objs: first.objs });
    expect(back.status, back.stdout + back.stderr).toBe(0);
    expect(back.stdout).toContain(`한 달 정리를 마친 상태(${T})`);
    const other = go({ objs: first.objs, fin: "2027-03-05 09:00:00" });
    expect([other.status, /한 달 정리를 마친 상태|할 일: 되살린 자료는 전환이/.test(other.stdout)], other.stdout + other.stderr).toEqual([0, false]);
    // 전환 전 자료로 또 되살리면 또 알린다
    expect(go({ objs: first.objs, notDone: true }).stdout).toMatch(/할 일: 되살린 자료는 전환이 끝나기 전의 것이라/);
    expect(back.calls).toContain(`finished_at = '${CUT_AT}'`);
  });
  it("정리한 사실을 버킷에 남기지 못하면 풀지 않고 멈추고 --release 가 이어서 남긴다", () => {
    const start = { hold: true, lock: "restore-1-1", state: restoreState("data-in"), closed: "2027-02-01 10:00:00" };
    const list = `gs://${PROJECT}-intranet-migrate/closings/list.txt`;
    for (const failOn of [`storage cp - ${list}`, `storage objects describe ${list}`]) {
      const bad = runRestore(["--release"], "풀기\n", failOn, start);
      expect([bad.status, bad.holdLeft], bad.stdout + bad.stderr).toEqual([1, true]);
      const ok = runRestore(["--release"], "풀기\n", "", { ...start, lock: bad.lock, state: bad.state, objs: bad.objs });
      expect([ok.status, ok.calls.includes(`storage cp - ${list}`)], ok.stdout + ok.stderr).toEqual([0, true]);
    }
  });
  it("확인 글자를 안 적으면 아무것도 바꾸지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "아니\n");
    expect(r.status).toBe(1);
    expect(r.calls).not.toMatch(/clone|import|databases delete|databases create/);
  });
});
