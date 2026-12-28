/**
 * DB 되살리기 끝의 안내(deploy/restore-db.sh 7단계): 사라진 입력을 한 사람과 건수, 되돌아간 직원 로그인·비밀번호·권한.
 * 가짜 gcloud 로 스크립트를 끝까지 돌린다(실제 Google Cloud 에 닿지 않는다). 목록을 뽑는 SQL 은 tests/restore-hold.test.ts 가 로컬 DB 로 본다.
 */
import { describe, expect, it } from "vitest";
import { restoreState, runRestore } from "./opsFakes";

const restore = (who: string | null) => runRestore(["2026-12-20 00:30"], "되살리기\n", "", { who });

describe("되살리기 끝의 안내", () => {
  it("사람별 건수와 직원 계정에 한 일을 시각 순으로 보이고, 관리팀이 먼저 다시 하게 한다", () => {
    const r = restore('"사람","홍길동 (hong)","3","2026-12-19"\n"계정","을 (b)","비밀번호 바꿈","2026-12-20 09:10"\n"계정","갑, 을 (a)","로그인 차단 · 팀 기획1팀","2026-12-20 09:05"\n"끝","","",""\n');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toContain("사람과 건수: 홍길동 (hong) 3건");
    expect(r.stdout).toContain(": 2026-12-20 09:05 갑, 을 (a): 로그인 차단 · 팀 기획1팀 / 2026-12-20 09:10 을 (b): 비밀번호 바꿈\n");
    expect(r.stdout.indexOf("할 일: 먼저 아래 직원 계정")).toBeLessThan(r.stdout.indexOf("할 일: 인트라넷 → 시스템 설정 → 변경 기록"));
    expect(r.stdout).toContain("기간 시작을 2026-12-19로");
  });
  it("목록은 어느 것이 이번에 사라졌는지 정한 뒤(다시 넣기), 임시 표를 지우기 전에 뽑는다", () => {
    const c = restore('"끝","","",""\n').calls;
    const list = c.indexOf("-lost-who.csv --database");
    expect(list).toBeGreaterThan(c.indexOf("-lost.sql --database"));
    expect(c.indexOf("-lost-drop.sql --database")).toBeGreaterThan(list);
  });
  it("바뀐 직원 계정이 없으면 할 일로 적지 않고, 목록을 못 받으면 없다고 하지 않는다", () => {
    const none = restore('"끝","","",""\n').stdout;
    expect(none).toContain("이번에 사라진 입력은 없습니다");
    expect(none).not.toContain("할 일:");
    const lost = restore(null);
    expect(lost.status, lost.stderr).toBe(0);
    expect(lost.stdout).not.toContain("사라진 입력은 없습니다");
    expect(lost.stdout).toMatch(/할 일: 사라진 입력은 변경 기록에 넣었지만 사람별 건수를 보이지 못했습니다[^\n]*직원 계정\(로그인 막기·비밀번호\)을 바꾼 줄부터/);
  });
  it("버킷 보관 규칙을 맞추지 못했으면 받을 파일이 저절로 지워진다고 하지 않는다", () => {
    const run = (more: string) => runRestore(["--release"], "풀기\n", more, { hold: true, lock: "restore-1-1", state: restoreState("data-in") }).stdout;
    expect(run("-lost-table.sql --database")).toContain("일주일 뒤 저절로 지워짐");
    // 두 명령이 함께 실패한 때: 버킷 이름이 든 명령은 모두 막는다
    const both = run("-lost-table.sql --database=x\"*|*\"-lost-table.sql --database\"*|*\"buckets update");
    expect(both).toContain("손으로 지우세요");
    expect(both).not.toContain("저절로 지워짐");
  });
});
