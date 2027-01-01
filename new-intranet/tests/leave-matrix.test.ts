/**
 * 병가 한 번의 신청이 거칠 수 있는 일을 모든 차례로 이어 보고, 늘 지켜져야 할 것을 걸음마다 견준다(1차 재확인).
 * 적어 두는 사실과 거기서 세는 것을 나누지 않아, 고칠 때마다 다른 차례에서 날이 사라지거나 되살아났다.
 *
 * | 적어 두는 사실(바뀌지 않음) | 어디에 | 거기서 세는 것 |
 * | 신청한 묶음과 기간 | ask_id·ask_from·ask_to | 휴일이 지워져 들 수 있는 날 |
 * | 날마다의 몫(연차·무급) | 쉬는 날 app_leave_day, 휴일이 되어 빠진 날 gone | 사용 일수, 보이는 건(0일인 나뉜 건은 감춤) |
 * | 신청한 때의 연차·공제·먼저 쓴 날, 입력 전 여부 | basis | 신청서의 부여·신청 전 사용·이번 신청·남은 연차·기한 |
 * | 건마다의 결재 | status·lead·ceo | 누구 차례인지, 감춘 짝이 함께 받는지(같은 단계일 때만), 메뉴를 닫을 수 있는지 |
 * | 신청한 기간과 날마다의 몫 | 위와 같음 | 건마다 보이는 기간(start_date·end_date)과 사후 신청(late) |
 * | 부여·추가·공제·시작 입력 | app_leave_lot·app_leave_member | 남은 연차 |
 *
 * 하는 일: 휴일 하루(가운데·기간 끝) 추가·삭제, 여러 날 휴일 추가·삭제, 연차 건 취소, 무급 건 취소, 연차 추가, 다른 날 연차 신청·취소, 승인, 무급 건만 승인
 * 지켜져야 할 것: ① 날마다 연차·무급 칸 = 따로 센 답  ② 남은 연차 = 받은 것 - 쓴 것  ③ 신청서의 합이 맞고 기한이 있다  ④ 살아 있는 몫이 있으면 보이는 건이 있고, 0일인 나뉜 건은 보이는 짝이 있으면 감춘다
 *   ⑤ 휴일 삭제는 보통 연차가 모자랄 때만 막힌다  ⑥ 보이는 기간은 한 건이면 신청한 기간, 나뉘었으면 그 건의 날이다  ⑦ 승인된 몫은 그 건을 직접 끝내거나 승인된 짝과 함께 끝내지 않는 한 남는다(①의 own)  ⑧ 결재를 기다리는 건이 있으면 메뉴를 닫을 수 없다  ⑨ 직접 끝낸 건은 그 뒤에도 목록에 남는다
 * 답은 아래 model 이 고친 코드(recount)를 쓰지 않고 센다. 보통은 일부만 돌린다. 모두: MATRIX=1, 나눠 돌리기: MATRIX=3 MATRIX_AT=0..2, 더 긴 차례: MATRIX_LEN=4. 로컬 DB 에 닿지 않으면 건너뛴다
 */
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/settings", async (orig) => {
  const real = await orig<typeof import("@/lib/settings")>();
  const inMenuLock: typeof real.inMenuLock = (m, fn, first) => real.inMenuLock(m, (c) => fn(c, true), first);
  return { ...real, inMenuLock };
});
import { exec, pool, rows } from "@/lib/db";
import { FormError } from "@/lib/form";
import { DAY, planKey, type LeaveInput, type LeaveKind } from "@/lib/leaveRules";
import { adjustLeave, approveLeave, balance, bookVer, cancelLeave, getLeave, leaveBook, leaveCloseBlock, leaveVer, listLeaves, planLeave, requestLeave, startLeave } from "@/lib/repo/leave";
import { holidayEffect, saveRecount } from "@/lib/repo/leaveRecount";
import { leaveSheet } from "@/lib/repo/leaveSheet";
import type { Member } from "@/lib/roles";
import { applySchema } from "@/lib/schema";
import { dbUp } from "./dbUp";
import { likeStart } from "./likeStart";

const NOW = new Date("2027-06-15T10:00:00+09:00");
const P = "__t_mx_", none = async () => undefined;
const who = (id: string, sub: string, manager = ""): Member => ({ neo_no: 0, neo_id: P + id, neo_name: id, neo_team: "", neo_subteam: sub, neo_manager: manager, neo_auth: 1, neo_mail: null });
const me = who("a", "__t표팀"), lead = who("lead", "__t표팀", "__t표팀"), adm = who("adm", "관리팀", "admin"), ceo = who("ceo", "대표", "ceo");
let up = false;
const wipe = async () => {
  await exec("DELETE D FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id LIKE ?", [likeStart(P)]);
  for (const t of ["app_leave_request", "app_leave_lot", "app_leave_member"]) await exec(`DELETE FROM ${t} WHERE neo_id LIKE ?`, [likeStart(P)]);
  await exec("DELETE FROM app_calendar WHERE title = ?", [P]);
};
const clean = async () => { await wipe(); await exec("DELETE FROM fone_member WHERE neo_id LIKE ?", [likeStart(P)]); };
beforeAll(async () => { up = await dbUp(); if (up) await applySchema(pool()); }, 60_000);
beforeEach(async (ctx) => {
  if (!up) return ctx.skip();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  await clean();
  for (const m of [me, lead, adm, ceo]) m.neo_no = (await exec("INSERT INTO fone_member (neo_id, neo_name, neo_team, neo_subteam, neo_manager, neo_auth) VALUES (?, ?, '', ?, ?, 1)", [m.neo_id, m.neo_name, m.neo_subteam, m.neo_manager])).insertId;
});
afterAll(async () => { vi.useRealTimers(); if (up) await clean(); await pool().end(); });

/** 병가는 06-16(수)~06-21(월): 일하는 날 나흘. 다른 연차는 06-22(화) */
const SPAN = ["2027-06-16", "2027-06-17", "2027-06-18", "2027-06-21"], OTHER = "2027-06-22";
const OFF = { "휴일 17": ["2027-06-17", "2027-06-17"], "휴일 21": ["2027-06-21", "2027-06-21"], "휴일 17~22": ["2027-06-17", "2027-06-22"] } as const;
type Off = keyof typeof OFF;
const OFFS = Object.keys(OFF) as Off[], OPS = [...OFFS, "연차 건 취소", "무급 건 취소", "추가", "다른 연차", "승인", "무급 건 승인"] as const;
type Op = (typeof OPS)[number];
type Share = { leave: number; sick: number };

async function story(had: number, first: Off | null, ops: readonly Op[]) {
  vi.setSystemTime(NOW);
  const on = new Map<Off, number>(), isOff = (d: string) => [...on.keys()].some((k) => OFF[k][0] <= d && d <= OFF[k][1]);
  // 따로 센 답: 날마다 정해진 몫(own), 받은 칸(given), 다른 연차(other: 없음·신청함). over: 병가의 모든 건이 끝났는가
  let given = had, other = false, over = false;
  const own = new Map<string, Share>();
  const used = () => [...own].reduce((n, [d, s]) => n + (isOff(d) ? 0 : s.leave), 0) + (other && !isOff(OTHER) ? DAY : 0);
  const split = (d: string, s: Share | undefined, left: number) => { const want = s ? s.leave : DAY, leave = Math.min(want, Math.max(0, left)); return { leave, sick: (s?.sick ?? 0) + want - leave }; };
  const same = (what: string, a: unknown, b: unknown) => expect(a, `${what}\n연차 ${had}칸, 처음 ${first ?? "휴일 없음"}, ${ops.join(" → ")}`).toEqual(b);

  const ask = async (kind: LeaveKind, a: string, b: string) => { const v: LeaveInput = { kind, start_date: a, end_date: b, start_time: null, reason: "" }; return requestLeave(me, v, planKey(await planLeave(me, v)), none); };
  const mine = async () => (await listLeaves({ neo_id: me.neo_id })).filter((r) => r.status === "대기" || r.status === "승인").sort((a, b) => a.id - b.id);
  const stop = async (id: number) => { await cancelLeave(me, id, leaveVer((await getLeave(id))!), "", none); ended.push(id); };
  /** 막히면 false */
  const turn = async (k: Off): Promise<boolean> => {
    const range = { start_date: OFF[k][0], end_date: OFF[k][1] }, del = on.has(k);
    const id = on.get(k) ?? (await exec("INSERT INTO app_calendar (kind, title, start_date, end_date, team, memo, by_id, by_name, created_at, updated_at) VALUES ('휴일', ?, ?, ?, '', '', 'x', '', NOW(), NOW())", [P, ...OFF[k]])).insertId;
    try { const e = await holidayEffect(del ? range : null, del ? null : range, id, pool()); if (del) await exec("DELETE FROM app_calendar WHERE id = ?", [id]); await saveRecount({ ...e, hits: e.hits.filter((h) => h.r.neo_id === me.neo_id) }, pool(), none); }
    catch (e) { if (e instanceof FormError) return false; throw e; }
    return true;
  };
  /** 나뉜 건 가운데 하나를 이미 끝냈는가 */
  let cut = false;
  /** 직접 끝낸 건 */
  const ended: number[] = [];
  const spanOf = async (id: number, two: boolean) => {
    const on = (await rows<{ d: string }>("SELECT DATE_FORMAT(day, '%Y-%m-%d') d FROM app_leave_day WHERE request_id = ? ORDER BY day", [id])).map((x) => x.d);
    if (!two) return [SPAN[0], SPAN[3]];
    const [x] = await rows<{ gone: string | null }>("SELECT CAST(gone AS CHAR) gone FROM app_leave_request WHERE id = ?", [id]), l = on.length ? on : (JSON.parse(x.gone!) as { date: string }[]).map((g) => g.date).sort();
    return [l[0], l[l.length - 1]];
  };
  const check = async () => {
    const got: Record<string, Share> = {}, want: Record<string, Share> = {};
    for (const d of await rows<{ day: string; kind: LeaveKind; q: number }>("SELECT DATE_FORMAT(D.day, '%Y-%m-%d') day, R.kind, D.q FROM app_leave_day D JOIN app_leave_request R ON R.id = D.request_id WHERE R.neo_id = ? AND R.sick = 1 AND R.status IN ('대기', '승인')", [me.neo_id])) (got[d.day] ??= { leave: 0, sick: 0 })[d.kind === "병가" ? "sick" : "leave"] += d.q;
    for (const [d, s] of [...own].sort()) if (!isOff(d) && s.leave + s.sick) want[d] = s;
    same("① 날마다의 몫", got, want);
    same("② 남은 연차", balance(await leaveBook(me.neo_id)).left, given - used());
    const list = await mine(), all = await rows<{ id: number; split: number; q: number; gone: string | null }>("SELECT id, split, CAST(gone AS CHAR) gone, (SELECT COALESCE(SUM(q), 0) FROM app_leave_day D WHERE D.request_id = R.id) q FROM app_leave_request R WHERE neo_id = ? AND sick = 1 AND status IN ('대기', '승인')", [me.neo_id]);
    for (const r of list) if (r.kind === "연차" && r.q) { const s = await leaveSheet((await getLeave(r.id))!, adm); same("③ 신청서", [s.left && s.left.before + s.left.q + s.left.left - s.left.granted, s.left?.q, s.until], [0, r.q, ["2027-12-31"]]); }
    const seen = list.filter((r) => r.kind !== "연차" || all.some((x) => x.id === r.id));
    if (all.length) same("④ 살아 있는 몫이 있는데 보이는 건이 없다", seen.length > 0, true);
    const stage = (r: (typeof list)[number]) => [r.status, !!r.lead_at, !!r.ceo_at].join();
    same("④ 0일인 나뉜 건이 결재가 같은 짝과 함께 보인다", seen.filter((r) => !r.q && all.find((x) => x.id === r.id)!.split && seen.some((x) => x !== r && x.q && stage(x) === stage(r))).length, 0);
    // 나뉜 건이 0일이면 보이든(결재 단계가 다름) 감추든 나머지는 한 건이다
    for (const r of seen) { const [a, b] = await spanOf(r.id, cut || all.some((x) => x.id !== r.id && (Number(x.q) || !x.split))); same(`⑥ ${r.kind} 건의 기간`, [r.start_date, r.end_date, r.late], [a, b, 0]); }
    const on = new Set((await listLeaves({ neo_id: me.neo_id })).map((r) => r.id)); same("⑨ 직접 끝낸 건이 목록에 없다", ended.filter((id) => !on.has(id)), []);
    // 닫기 확인은 모든 직원을 본다. 시험 DB 에 남은 다른 직원의 신청은 빼고 견준다
    const wait = await rows<{ neo_id: string }>("SELECT neo_id FROM app_leave_request WHERE status = '대기'"), rest = wait.filter((x) => x.neo_id !== me.neo_id).length;
    same("⑧ 메뉴 닫기", Number(/(\d+)건/.exec((await leaveCloseBlock(pool())) ?? "")?.[1] ?? 0) > rest, wait.length > rest);
  };

  await startLeave(adm, me.neo_id, { hire_date: "2022-03-02", start_date: "2027-06-15", lefts: [{ to: "2027-12-31", q: had }] }, bookVer(await leaveBook(me.neo_id)), none);
  const put = async (k: Off) => on.set(k, (await rows<{ id: number }>("SELECT MAX(id) id FROM app_calendar WHERE title = ?", [P]))[0].id);
  if (first) { await turn(first); await put(first); }
  await ask("병가", SPAN[0], SPAN[3]);
  for (const d of SPAN) if (!isOff(d)) { const s = split(d, undefined, given - used()); own.set(d, s); }
  await check();
  for (const op of ops) {
    vi.setSystemTime(Date.now() + 60_000);
    if (op in OFF) {
      const k = op as Off;
      if (!on.has(k)) { same(`${op} 등록이 막힘`, await turn(k), true); await put(k); }
      else {
        const id = on.get(k)!, was = used(); on.delete(k);
        const back = other && isOff(OTHER) === false && OFF[k][0] <= OTHER && OTHER <= OFF[k][1];
        // 이 휴일을 지운 뒤 병가를 나누기 전까지 나간 칸: 그대로이던 날 + 보통 연차
        const fresh = SPAN.filter((d) => OFF[k][0] <= d && d <= OFF[k][1] && !isOff(d));
        on.set(k, id);
        const ok = !back || was + DAY <= given;
        same("⑤ 휴일 삭제", await turn(k), ok);
        if (ok) { on.delete(k); let now = was + (back ? DAY : 0); if (!over) for (const d of fresh) { const s = split(d, own.get(d), given - now); own.set(d, s); now += s.leave; } }
      }
    } else if (op === "추가") { await adjustLeave(adm, me.neo_id, { kind: "추가", from: "2027-06-15", to: "2027-12-31", q: DAY, reason: "시험" }, none); given += DAY; }
    else if (op === "다른 연차") {
      const r = (await mine()).find((x) => x.start_date === OTHER);
      if (r) { await stop(r.id); other = false; }
      else if (!isOff(OTHER) && given - used() >= DAY) { await ask("연차", OTHER, OTHER); other = true; }
    } else {
      const list = (await mine()).filter((x) => x.start_date < OTHER);
      if (op === "승인" || op === "무급 건 승인") { const r = list.find((x) => x.status === "대기" && (op === "승인" || x.kind === "병가")); if (r) for (const m of [lead, ceo]) await approveLeave(m, r.id, leaveVer((await getLeave(r.id))!), none); }
      else {
        const kind = op === "연차 건 취소" ? "연차" : "병가", r = list.find((x) => x.kind === kind);
        if (r) { await stop(r.id); if (list.length === 1) { over = true; own.clear(); } else { cut = true; for (const [d, s] of own) own.set(d, kind === "연차" ? { ...s, leave: 0 } : { ...s, sick: 0 }); } }
      }
    }
    await check();
  }
}

const LEN = Number(process.env.MATRIX_LEN ?? 3), STEP = Number(process.env.MATRIX ?? 41), AT = Number(process.env.MATRIX_AT ?? 0);
const seqs = (n: number): Op[][] => (n ? seqs(n - 1).flatMap((s) => OPS.map((o) => [...s, o])) : [[]]);
/** 처음 있던 휴일을 지워 두 건으로 나뉜 뒤의 일은 한 걸음 더 본다: 나뉜 뒤 「따로 승인 → 휴일 다시 등록 → 따로 취소」를 짧은 차례로는 볼 수 없었다 */
const all = [0, 4, 10, 16].flatMap((q) => [null, ...OFFS].flatMap((f) => [...seqs(LEN), ...(f ? seqs(LEN).filter((s) => s[0] !== f).map((s): Op[] => [f, ...s]) : [])].map((s) => [q, f, s] as const))).filter((_, i) => i % STEP === AT);
it("병가 한 번에 생길 수 있는 일을 모든 차례로 이어도 날마다의 몫과 남은 연차가 맞다", async () => {
  const bad = new Map<string, string>(), count = new Map<string, number>();
  for (const [q, f, s] of all) {
    await wipe();
    try { await story(q, f, s); } catch (e) { const m = (e as Error).message, k = m.split("\n")[0]; count.set(k, (count.get(k) ?? 0) + 1); if (!bad.has(k)) bad.set(k, `${m}\n${JSON.stringify((e as { actual?: unknown }).actual)} ≠ ${JSON.stringify((e as { expected?: unknown }).expected)}`); }
  }
  expect([...bad].map(([k, m]) => `[${count.get(k)}번] ${m}`).join("\n\n")).toBe("");
}, 60_000 + all.length * 2_000);
