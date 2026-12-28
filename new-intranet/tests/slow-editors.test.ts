/**
 * 느려짐 알리기(src/lib/slow.ts → action.ts timed → log.ts logSlow)와
 * 전환 예약 전 「최근 저장한 사람」(src/lib/audit.ts recentEditors). 시험 기록은 actor_id 「__t_recent…」로 적고 끝에 지운다.
 */
import { RESTORE_LOST_MARK } from "@/lib/restoreHold";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
import { exec } from "@/lib/db";
import { nowKst } from "@/lib/dates";
import { recentEditors, VIEW_ACTION } from "@/lib/audit";
import { timed } from "@/lib/action";
import { lockWarning, SLOW } from "@/lib/slow";
import { likeStart } from "./likeStart";

vi.mock("server-only", () => ({}));

describe("합치기가 표를 오래 잠그면 경고한다", () => {
  it("반올림하지 않은 시간으로 견준다: 5.04초도 한도 5초를 넘은 것이다", () => {
    const max = SLOW.syncLockSec * 1000;
    expect(lockWarning(max, 3)).toBeNull();
    expect(lockWarning(max + 40, 3)).toMatch(/반영에 5\.04초 걸림\(한도 5초\).*3건을 잠가/);
    expect(lockWarning(max + 40, 0)).toBeNull(); // 잠근 자료가 없으면 기다린 저장도 없다
  });
});

describe("저장이 느리면 오류 경보에 실린다", () => {
  afterEach(() => vi.restoreAllMocks());
  function capture() {
    const out: string[] = [];
    vi.spyOn(process.stderr, "write").mockImplementation((m) => (out.push(String(m)), true));
    return out;
  }
  it("한도를 넘으면 ERROR 「[action] 느림:」 한 줄(값 없이 걸린 시간과 결과만)", async () => {
    const out = capture();
    let t = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => t);
    await timed("저장", async (done) => { t += SLOW.saveMs + 1_200; done("거절"); return 1; });
    expect(out).toHaveLength(1);
    const line = JSON.parse(out[0]);
    expect(line).toEqual({ severity: "ERROR", message: "[action] 느림: 저장에 6.2초 걸림(결과: 거절)", ms: SLOW.saveMs + 1_200 });
  });
  it("한도 안이면 남기지 않고, 실패해도 걸린 시간은 잰다(오류는 그대로 던짐)", async () => {
    const out = capture();
    let t = 0;
    vi.spyOn(Date, "now").mockImplementation(() => t);
    await timed("저장", async () => { t += SLOW.saveMs; });
    expect(out).toEqual([]);
    await expect(timed("항목 저장", async () => { t += SLOW.saveMs * 2; throw new Error("x"); })).rejects.toThrow("x");
    expect(JSON.parse(out[0]).message).toBe("[action] 느림: 항목 저장에 10초 걸림(결과: 오류)");
  });
  it("서버 오류 기록 경보는 심각도 ERROR 를 센다(느림도 같은 경보로 온다)", async () => {
    const fs = await import("node:fs");
    expect(fs.readFileSync("deploy/alerts/server-errors.json", "utf8")).toContain("severity>=ERROR");
  });
});

describe("최근 저장한 사람", () => {
  let up = false;
  const clear = async () => {
    for (const t of ["app_audit_log", "app_saver"]) await exec(`DELETE FROM ${t} WHERE actor_id LIKE ?`, [likeStart("__t_recent")]);
  };
  const add = (id: string, name: string | null, kind: string, action: string, minAgo: number, title = "시험") =>
    exec(`INSERT INTO app_audit_log (created_at, actor_id, actor_name, kind, action, title) VALUES (DATE_SUB(?, INTERVAL ? MINUTE), ?, ?, ?, ?, ?)`,
      [nowKst(), minAgo, id, name, kind, action, title]);
  beforeAll(async () => {
    up = await dbUp();
    if (up) await clear();
  });
  afterAll(async () => {
    if (up) await clear();
  });
  it("정한 분 안에 저장한 사람만 한 번씩(로그인·열람·오래된 기록 빼고), 이름 없으면 아이디", async (ctx) => {
    if (!up) return ctx.skip();
    await add("__t_recent_a", "가시험", "project", "수정", 3);
    await add("__t_recent_a", "가시험", "payment", "등록", 5);
    await add("__t_recent_b", null, "project", "삭제", 10);
    await add("__t_recent_c", "다시험", "login", "로그인", 1);
    await add("__t_recent_d", "라시험", "project", VIEW_ACTION, 1);
    await add("__t_recent_e", "마시험", "project", "수정", 40);
    // 이름을 바꾼 사람은 가장 최근 이름, 되살리기로 사라진 저장만 있는 사람은 빠지고, 이름이 같은 두 사람은 아이디로 가린다
    await add("__t_recent_f", "하시험", "project", "수정", 9);
    await add("__t_recent_f", "나시험", "project", "수정", 2);
    await add("__t_recent_g", "사시험", "project", "수정", 2, `${RESTORE_LOST_MARK}시험`);
    await add("__t_recent_h", "아시험", "project", "수정", 2);
    await add("__t_recent_i", "아시험", "project", "수정", 2);
    // 저장은 했는데 변경 기록을 못 남긴 사람도 나온다(저장을 시작할 때 적은 것). 두 곳에 다 있는 사람은 한 번만
    await exec("INSERT INTO app_saver (actor_id, actor_name, at) VALUES ('__t_recent_j', '자시험', DATE_SUB(?, INTERVAL 2 MINUTE)), ('__t_recent_k', '차시험', DATE_SUB(?, INTERVAL 30 MINUTE)), ('__t_recent_a', '가시험', ?)", [nowKst(), nowKst(), nowKst()]);
    const got = (await recentEditors(20)).filter((e) => e.id.startsWith("__t_recent"));
    expect(got).toEqual([
      { id: "__t_recent_b", name: "__t_recent_b" }, { id: "__t_recent_a", name: "가시험" }, { id: "__t_recent_f", name: "나시험" },
      { id: "__t_recent_h", name: "아시험(__t_recent_h)" }, { id: "__t_recent_i", name: "아시험(__t_recent_i)" }, { id: "__t_recent_j", name: "자시험" },
    ]);
  });
});
