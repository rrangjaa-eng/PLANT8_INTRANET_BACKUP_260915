/** DB 되살리기 스크립트(deploy/restore-db.sh)를 가짜 gcloud 로 돌림 */
import { describe, expect, it } from "vitest";
import { DB, HOLD, LOCK, PROJECT, rotate, runRestore } from "./opsFakes";

describe("DB 되살리기 스크립트", () => {
  it("한국 시간을 UTC로 바르게 바꿔 복제한다(9시간 앞)", () => {
    const r = runRestore(["--practice", "2026-12-20 15:00"]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("2026-12-20T06:00:00Z");
    expect(r.calls).toMatch(/sql instances clone \S+ \S+-at-12201500-r\d{8} --point-in-time=2026-12-20T06:00:00Z --async/);
  });
  it("연습은 저장을 막지도 가져오기를 멈추지도 않는다", () => {
    const r = runRestore(["--practice", "2026-12-20 15:00"]);
    expect(r.calls).not.toMatch(/databases create|scheduler jobs pause/);
  });
  it("오래 걸리는 작업은 끝까지 기다린다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n");
    expect(r.status, r.stderr).toBe(0);
    const waits = r.calls.split("\n").filter((l) => l.startsWith("sql operations wait")).length;
    expect(waits).toBe(15); // 저장 막기 표시·복제·내보내기·백업·변경 기록 내보내기·메일 비밀번호 내보내기·DB 만들기·들여오기·메일 비밀번호 넣기 셋·다시 넣기 셋(임시 표·받은 기록·넣기)·사람별 건수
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
    expect(i(`sql databases create ${DB} `)).toBeLessThan(i("sql import sql"));
    expect(i("scheduler jobs resume")).toBeGreaterThan(i("sql import sql"));
    expect(i(`sql databases delete ${HOLD}`)).toBeGreaterThan(i("sql import sql"));
    expect(r.holdLeft).toBe(false);
    expect(c).toContain("remove-iam-policy-binding");
    expect(r.stdout).not.toContain("직원들에게");
  });
  it("끝날 때 가져오기를 다시 켜지 못해도 저장 막기는 풀고 복제본도 지운 뒤 --release 를 안내한다(정리가 도중에 멈추지 않는다)", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "scheduler jobs resume");
    expect(r.holdLeft).toBe(false);
    expect(r.calls).toContain("sql instances delete");
    expect(r.stdout).toContain("자동 가져오기를 다시 켜지 못했습니다");
    expect(r.stdout).toContain("--release");
  });
  it("가져오기를 멈추지 못하면 운영 DB를 바꾸지 않고 저장 막기를 푼다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "scheduler jobs pause");
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain("sql instances clone");
    expect(r.calls).not.toContain(`sql databases delete ${DB} `);
    expect(r.holdLeft).toBe(false);
  });
  it("운영 DB를 비운 뒤 실패하면 저장 막기·가져오기 멈춤을 풀지 않고, 되돌리는 명령과 --release 를 안내한다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "sql import sql");
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain("scheduler jobs resume");
    expect(r.holdLeft).toBe(true);
    expect(r.stdout).toContain("gcloud sql backups restore");
    expect(r.stdout).toContain(`restore-db.sh ${PROJECT} --release`);
  });
  it("운영 DB를 바꾸기 전에 실패하면 저장 막기를 풀고 가져오기를 다시 켠다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "sql instances clone");
    expect(r.status).not.toBe(0);
    expect(r.calls).toContain("scheduler jobs resume");
    expect(r.holdLeft).toBe(false);
    expect(r.calls).not.toMatch(/databases delete \S+ --instance=\S+ --quiet\n[\s\S]*import/);
    expect(r.stdout).toContain("운영 DB는 바꾸지 않았습니다");
  });
  it("앞선 되살리기가 끝나지 않았으면 아무것도 바꾸지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "", { hold: true });
    expect(r.status).toBe(1);
    expect(r.calls).not.toMatch(/clone|import|scheduler jobs pause|databases delete/);
  });
  it("--release 는 「풀기」를 적으면 가져오기를 켜고 저장 막기를 푼다. 운영 DB가 없으면 풀지 않는다", () => {
    const ok = runRestore(["--release"], "풀기\n", "", { hold: true });
    expect(ok.status, ok.stdout + ok.stderr).toBe(0);
    expect(ok.calls).toContain("scheduler jobs resume");
    expect(ok.holdLeft).toBe(false);
    const no = runRestore(["--release"], "아니\n", "", { hold: true });
    expect(no.status).toBe(1);
    expect(no.holdLeft).toBe(true);
    const gone = runRestore(["--release"], "풀기\n", "", { hold: true, noLive: true });
    expect(gone.status).toBe(1);
    expect(gone.holdLeft).toBe(true);
    expect(gone.calls).not.toContain("scheduler jobs resume");
  });
  it("변경 기록 파일을 확인하지 못하면 「사라진 입력 없음」으로 넘기지 않고 운영 DB 를 지우기 전에 멈춘다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "storage objects describe");
    expect(r.status).not.toBe(0);
    expect(r.calls).not.toContain(`sql databases delete ${DB} `);
    expect(r.holdLeft).toBe(false);
    expect(r.stdout).toContain("변경 기록 파일을 확인하지 못해");
  });
  it("변경 기록을 다시 넣다 실패해도 되살리기는 끝나고 파일 위치를 알린다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n", "--table=app_audit_restore_tmp");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/다시 넣지 못했습니다.*-lost\.csv/);
    expect(r.holdLeft).toBe(false);
  });
  it("메일 보내는 곳은 되살린 것 대신 지금 것을 둔다: 운영 DB 를 지우기 전에 받고, 넣지 못하면 다시 적을 곳을 알린다", () => {
    const r = runRestore(["2026-12-20 15:00"], "되살리기\n");
    const out = r.calls.indexOf("FROM app_setting WHERE k IN ('smtpHost'"), drop = r.calls.indexOf(`sql databases delete ${DB} `), back = r.calls.indexOf("--table=app_setting_restore_tmp");
    expect(out).toBeGreaterThan(0);
    expect(drop).toBeGreaterThan(out);
    expect(back).toBeGreaterThan(drop);
    const bad = runRestore(["2026-12-20 15:00"], "되살리기\n", "--table=app_setting_restore_tmp");
    expect(bad.status, bad.stderr).toBe(0);
    expect(bad.stdout).toMatch(/할 일: 반려 메일 보내는 곳을[^\n]*시스템 설정/);
    expect(bad.holdLeft).toBe(false);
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
    const half = runRestore(["2026-12-20 15:00"], "되살리기\n", "sql import sql");
    expect(half.lock).toMatch(/^restore-/);
    expect(runRestore(["--release"], "풀기\n", "", { hold: true, lock: half.lock }).lock).toBe("");
    const other = runRestore(["--release"], "풀기\n", "", { hold: true, lock: "deploy-1-1" });
    expect(other.status).toBe(1);
    expect(other.holdLeft).toBe(true);
    expect(other.lock).toBe("deploy-1-1");
  });
  it("저장 막기를 풀기 전에 되살린 자료의 표를 지금 버전에 맞춘다. 맞추지 못하면 풀지 않고, --release 가 다시 맞춘다", () => {
    const ok = runRestore(["2026-12-20 15:00"], "되살리기\n");
    const mig = ok.calls.indexOf("-migrate --project"), open = ok.calls.indexOf(`databases delete ${HOLD}`);
    expect(ok.calls).toMatch(/run jobs deploy \S+-migrate .*--image=img-serving .*DB_PASSWORD=\S+:5 .*--execute-now --wait/);
    expect(mig).toBeGreaterThan(ok.calls.lastIndexOf("sql import"));
    expect(mig).toBeLessThan(open);
    expect(ok.calls).toMatch(/run jobs delete \S+-migrate/);
    const bad = runRestore(["2026-12-20 15:00"], "되살리기\n", "-migrate --project");
    expect(bad.status).not.toBe(0);
    expect(bad.holdLeft).toBe(true);
    expect(bad.lock).toMatch(/^restore-/);
    const still = runRestore(["--release"], "풀기\n", "-migrate --project", { hold: true, lock: bad.lock });
    expect([still.status, still.holdLeft]).toEqual([1, true]);
    expect(runRestore(["--release"], "풀기\n", "", { hold: true, lock: still.lock }).holdLeft).toBe(false);
  });
  it("확인 글자를 안 적으면 아무것도 바꾸지 않는다", () => {
    const r = runRestore(["2026-12-20 15:00"], "아니\n");
    expect(r.status).toBe(1);
    expect(r.calls).not.toMatch(/clone|import|databases delete|databases create/);
  });
});
