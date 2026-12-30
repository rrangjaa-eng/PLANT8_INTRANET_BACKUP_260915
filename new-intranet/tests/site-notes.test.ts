/** 모든 화면의 안내(저장 막힘·시험 기간·관리팀 공지·예전 인트라넷 자료 시각): 묻는 주소(site-notes)와 틀이 같은 한 곳(lib/siteNotes)을 쓴다 */
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const user = vi.hoisted(() => ({ now: null as object | null }));
const state = vi.hoisted(() => ({ held: false, syncFails: false, sync: null as object | null, cut: null as object | null, settings: { notice: "", noticeUntil: "" } }));
vi.mock("@/lib/session", () => ({ currentUser: async () => user.now }));
vi.mock("server-only", () => ({}));
const old = vi.hoisted(() => ({ is: false }));
vi.mock("@/lib/dataEpoch", () => ({ fromOldData: async () => old.is, OLD_DATA: "자료가 바뀜" }));
vi.mock("@/lib/settings", () => ({ getSettings: async () => state.settings }));
vi.mock("@/lib/restoreHold", async (orig) => ({ ...(await orig<typeof import("@/lib/restoreHold")>()), restoreHeld: async () => state.held }));
vi.mock("@/lib/cutover", async (orig) => ({
  ...(await orig<typeof import("@/lib/cutover")>()),
  getCutover: async () => state.cut,
  getSyncState: async () => { if (state.syncFails) throw new Error("표 읽기 실패"); return state.sync; },
  syncHealth: async () => ({ checked: null, failed: null }),
}));
import { GET } from "@/app/(app)/site-notes/route";
import { RESTORE_HOLD_MSG } from "@/lib/restoreHold";
import { forgetSiteNotes } from "@/lib/siteNotes";
import { noticeText, sourceNote, SYNC_JOB_MAX_MIN, SYNC_LATE_MIN, SYNC_NEXT, syncPace, type SyncSeen, TRIAL_NOTE, TRIAL_STOP } from "@/lib/siteNotesText";
import { deviceName } from "@/lib/deviceName";
import { whoLabel } from "@/lib/roles";

const src = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");

describe("모든 화면의 안내", () => {
  beforeEach(() => {
    user.now = { neo_num: 1 };
    old.is = false;
    Object.assign(state, { held: false, syncFails: false, sync: null, cut: null, settings: { notice: "", noticeUntil: "" } });
    forgetSiteNotes();
  });
  it("로그인한 사람에게 지금 막힌 까닭을 그대로 주고, 풀리면 null(남겨 두지 않는다). 브라우저에도 남기지 않는다", async () => {
    state.cut = { status: "requested" };
    const r = await GET();
    expect((await r.json()).blocked).toContain("전환이 예약되어 있어 저장할 수 없습니다.");
    expect(r.headers.get("cache-control")).toBe("no-store");
    state.cut = { status: "canceled" };
    expect((await (await GET()).json()).blocked).toBeNull();
  });
  it("자료가 통째로 바뀌기 전에 연 화면이면 그 까닭을 준다. 저장이 막힌 동안에는 막힌 까닭이 먼저다", async () => {
    old.is = true;
    expect((await (await GET()).json()).blocked).toBe("자료가 바뀜");
    state.held = true;
    expect((await (await GET()).json()).blocked).toBe(RESTORE_HOLD_MSG);
  });
  it("로그인하지 않았으면 아무것도 주지 않는다", async () => {
    user.now = null;
    state.held = true;
    const r = await GET();
    expect(r.status).toBe(401);
    expect(await r.json()).toEqual({});
  });
  it("전환 전에는 시험 기간 안내가 있고, 전환이 끝나면 시험 기간 안내와 예전 인트라넷 자료 줄이 저절로 사라진다(불편-7·48)", async () => {
    state.sync = { imported_ref: "sync/20261228T051500Z.fp.txt", pending_ref: null, checked_at: "2026-12-28 14:20:00" };
    let j = await (await GET()).json();
    expect(j.trial).toBe(TRIAL_NOTE);
    expect(j.source.text).toContain("14:15까지");
    state.cut = { status: "done" }; // 보관한 자료 시각이 남아 있어도(30초) 바로 사라진다
    j = await (await GET()).json();
    expect([j.trial, j.source]).toEqual([null, null]);
  });
  it("자료 시각만 읽지 못했으면 시험 기간 안내는 그대로 보인다", async () => {
    state.syncFails = true;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const j = await (await GET()).json();
    log.mockRestore();
    expect([j.trial, j.source]).toEqual([TRIAL_NOTE, null]);
  });
  it("막혀 있는데 가져오기 기록만 읽지 못해도, 저장 막힘과 입력하지 말라는 안내는 보인다", async () => {
    Object.assign(state, { syncFails: true, cut: { status: "requested" } });
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const j = await (await GET()).json();
    log.mockRestore();
    expect([j.trial, j.source]).toEqual([TRIAL_STOP, null]);
    expect(j.blocked).toContain("전환이 예약되어 있어");
  });
  it("시험 기간 안내가 삭제된다고 적은 것은 전환이 비우거나 바꾸는 것이고, 남는 것이 있으므로 「모두」라고 하지 않는다", async () => {
    const { CUTOVER_KEEP, CUTOVER_WIPE } = await vi.importActual<typeof import("@/lib/cutover")>("@/lib/cutover"), wiped = CUTOVER_WIPE.map((x) => x.label).join(" ");
    for (const t of [TRIAL_NOTE, TRIAL_STOP]) {
      const said = t.match(/ 새 인트라넷에만 입력한 ([^ ]+)는 전환할 때 삭제됩니다\.$/)![1].split("·");
      expect(said).toEqual(["프로젝트", "페이먼트", "법인카드", "캘린더", "리저브", "연차"]);
      for (const x of said.slice(3)) {
        expect(wiped, x).toContain(x);
        expect(CUTOVER_KEEP, x).not.toContain(x);
      }
    }
  });
  it("틀은 처음 값만 그리지 않고 다시 묻는 안내를 쓴다", () => {
    expect(src("src/app/(app)/layout.tsx")).toContain("<SiteNotes initial={notes}>");
    expect(src("src/components/SiteNotes.tsx")).toMatch(/fetch\("\/site-notes"/);
    // 서버가 새 값을 준 뒤에 도착한 앞 물음의 답은 버린다
    expect(src("src/components/SiteNotes.tsx")).toMatch(/useEffect\(\(\) => void turn\.current\+\+, \[given\]\)/);
  });
});

describe("관리팀 공지(불편-119)", () => {
  it("종료일 그날까지 보이고, 비워 두면 지울 때까지 보인다", () => {
    const n = { notice: "이번 달 마감은 25일입니다.", noticeUntil: "2026-12-25" };
    expect(noticeText(n, "2026-12-25")).toBe(n.notice);
    expect(noticeText(n, "2026-12-26")).toBeNull();
    expect(noticeText({ ...n, noticeUntil: "" }, "2030-01-01")).toBe(n.notice);
    expect(noticeText({ notice: "", noticeUntil: "" }, "2026-12-25")).toBeNull();
  });
});

describe("예전 인트라넷 자료 시각(불편-47)", () => {
  // 2026-12-28(월) 14:15 한국 시간에 뜬 자료
  const s = { imported_ref: "sync/20261228T051500Z.fp.txt", pending_ref: null, checked_at: "2026-12-28 14:20:00" };
  const at = (kst: string) => new Date(`${kst.replace(" ", "T")}+09:00`);
  /** 화면 아래 한 줄을 만드는 차례 그대로: 상태는 syncPace 가 판단하고 sourceNote 는 그 글을 붙인다 */
  const foot = (x: { imported_ref: string; pending_ref: string | null; checked_at: string }, failing: boolean, now: Date, okAt: string | null = null) => sourceNote(x, syncPace({ checkedAt: x.checked_at, failing }, now), okAt, now);
  it("오늘이면 시각만, 다른 날이면 날짜도", () => {
    expect(foot(s, false, at("2026-12-28 14:30:00"))).toMatchObject({ bad: false, text: expect.stringMatching(/^예전 인트라넷 자료 14:15까지/) });
    expect(foot({ ...s, checked_at: "2026-12-29 09:00:00" }, false, at("2026-12-29 09:05:00"))?.text).toMatch(/^예전 인트라넷 자료 2026\.12\.28 14:15까지/);
  });
  it("실패·작업이 돌지 않음·예전 인트라넷이 보내지 않음이면 글이 바뀐다", () => {
    expect(foot(s, true, at("2026-12-28 14:30:00"))?.bad).toBe(true);
    expect(foot(s, false, new Date(at("2026-12-28 14:20:00").getTime() + (SYNC_LATE_MIN + 1) * 60_000))?.bad).toBe(true);
    expect(foot({ ...s, checked_at: "2026-12-30 14:20:00" }, false, at("2026-12-30 14:25:00"))?.bad).toBe(true);
  });
  it("새 자료가 기다리는데 마지막으로 마친 지 오래면 늦어진다고 알린다. 새 자료가 없으면 오래돼도 정상이다(작업이 버킷만 보고 미룬 회차)", () => {
    const now = at("2026-12-28 16:00:00");
    const seen = { ...s, checked_at: "2026-12-28 15:58:00" };
    const waiting = { ...seen, pending_ref: "sync/20261228T065000Z.fp.txt" };
    expect(foot(waiting, false, now, "2026-12-28 14:20:00")).toMatchObject({ bad: true, text: expect.stringContaining("늦어지고") });
    expect(foot(waiting, false, now, "2026-12-28 15:40:00")?.bad).toBe(false);
    expect(foot(seen, false, now, "2026-12-28 14:20:00")?.bad).toBe(false);
  });
  it("반영한 자료가 아직 없으면 보이지 않는다", () => {
    expect(sourceNote({ ...s, imported_ref: null }, { foot: null }, null)).toBeNull();
    expect(sourceNote(null, { foot: null }, null)).toBeNull();
  });
});

describe("자동 실행을 말하는 글(자료 가져오기·전환 화면)", () => {
  const now = new Date("2026-12-28T15:00:00+09:00");
  it("돌고 있을 때만 다음 회차 시각을 말하고, 멎었거나 돈 적이 없으면 돌지 않는다고 한다", () => {
    expect(syncPace({ checkedAt: "2026-12-28 14:50:00" }, now)).toMatchObject({ state: "ok", stopped: null, every: "15분마다", next: expect.stringContaining("매시 5·20·35·50분") });
    for (const [at, say] of [["2026-12-28 13:50:00", "2026.12.28 13:50"], [null, "한 번도"]] as const) {
      const p = syncPace({ checkedAt: at }, now);
      expect(p.state).toBe("stopped");
      expect(p.stopped).toContain(say);
      expect(p.next).not.toContain("매시");
    }
  });
  it("돌면서 계속 실패하는 것(버킷을 못 봄)은 돌지 않는 것이 아니다. 실패도 끊긴 지 오래면 돌지 않는 것이다", () => {
    const old = "2026-12-28 11:00:00";
    expect(syncPace({ checkedAt: old, failedAt: "2026-12-28 14:50:00", failing: true }, now)).toMatchObject({ state: "failing", stopped: null, every: "15분마다", next: SYNC_NEXT });
    const off = syncPace({ checkedAt: old, failedAt: "2026-12-28 13:35:00", failing: true }, now);
    expect(off.state).toBe("stopped");
    expect(off.stopped).toContain("마지막으로 돈 때 2026.12.28 13:35");
  });
  it("전환이 50분을 넘겨도 도는 중이다. 작업 한도를 넘겨도 「진행 중」이면 그 회차는 끊긴 것이다", () => {
    const at = (started_at: string) => syncPace({ checkedAt: started_at, cut: { status: "running", started_at } }, now);
    expect(at("2026-12-28 14:05:00")).toMatchObject({ state: "running", stopped: null });
    expect(at("2026-12-28 14:05:00").next).not.toContain("매시");
    expect(at("2026-12-28 13:30:00").state).toBe("stopped");
    expect(src("deploy/common.sh")).toContain(`--task-timeout=${SYNC_JOB_MAX_MIN}m`);
    const s = { imported_ref: "sync/20261228T040000Z.fp.txt", pending_ref: null, checked_at: "2026-12-28 14:05:00" };
    const foot = (cut: SyncSeen["cut"], checkedAt = s.checked_at, at = now) => sourceNote(s, syncPace({ checkedAt, cut }, at), null, at);
    expect(foot(null)?.text).toContain("멈췄습니다");
    expect(foot({ status: "running", started_at: s.checked_at })).toMatchObject({ bad: false, text: expect.stringContaining("전환이 진행 중") });
    // 멈춘 동안에는 가져오지 않으므로 「15분쯤 뒤에 표시됩니다」라고 하지 않는다
    const broken = foot({ status: "broken", started_at: null }, "2026-12-28 14:20:00", new Date("2026-12-28T14:30:00+09:00"));
    expect(broken).toMatchObject({ bad: true, text: expect.stringContaining("전환을 끝낼 때까지 표시되지 않습니다") });
  });
  it("도는 주기를 화면 글에 손으로 적지 않는다(syncPace·SYNC_NEXT 하나)", () => {
    const root = path.join(process.cwd(), "src");
    const hits = (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && f !== path.join("lib", "siteNotesText.ts")).flatMap((f) =>
      fs.readFileSync(path.join(root, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*/g, "$1").split("\n").filter((l) => /15분|매시 ?\d/.test(l)).map((l) => `${f} ${l.trim()}`));
    // 예전 서버가 자료를 떠서 보내는 주기(예전 서버의 cron)는 우리 자동 실행과 상관없다
    expect(hits.filter((x) => !x.includes("예전 인트라넷 서버는 자료가 바뀌었을 때만 15분마다"))).toEqual([]);
  });
});

describe("누구로·어느 기기에서 (불편-34·122)", () => {
  const m = (neo_subteam: string, neo_manager = "") => whoLabel({ neo_name: "김하나", neo_subteam, neo_manager });
  it("이름, 팀, 자격", () => {
    expect(m("기획1팀", "기획1팀")).toBe("김하나, 기획1팀, 팀장");
    expect(m("기획1팀")).toBe("김하나, 기획1팀, 직원");
    expect(m("기획1팀", "기획2팀")).toBe("김하나, 기획1팀, 직원"); // 다른 팀 팀장 값은 권한이 없다
    expect(m("관리팀", "admin")).toBe("김하나, 관리팀, 팀장");
    expect(m("대표", "ceo")).toBe("김하나, 대표");
    expect(m("대표")).toBe("김하나, 대표 팀, 직원");
    expect(m("")).toBe("김하나, 팀 없음, 직원");
  });
  it("기기 이름은 정해 둔 말로만(보낸 글자를 그대로 남기지 않는다)", () => {
    expect(deviceName("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0")).toBe("윈도우 PC · 엣지");
    expect(deviceName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")).toBe("아이폰 · 사파리");
    expect(deviceName("Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0 Mobile Safari/537.36")).toBe("안드로이드 휴대폰 · 삼성 인터넷");
    expect(deviceName("<script>alert(1)</script>")).toBe("알 수 없는 기기");
    expect(deviceName(null)).toBe("알 수 없는 기기");
  });
});
