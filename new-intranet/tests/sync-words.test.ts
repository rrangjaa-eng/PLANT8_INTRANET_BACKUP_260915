/**
 * 전환 상태 × 자동 실행마다 각 화면의 글. 글은 모두 siteNotesText.syncPace 가 정하고, 여기서는 실제 설정 화면과 모든 화면의 안내(siteNotes)로 모든 칸을 돈다.
 * 시험 기간 띠: 저장이 막힌 칸은 모두 「입력도 결재도 하지 마세요」, 막히지 않은 칸은 「예전 인트라넷에 입력」, 완료는 없음.
 *
 * | 전환 상태            | 화면 위          | 상태 줄                     | 실패 뒤 안내         | 예약 단추   | 저장 막힘 띠        | 맨 아래 한 줄                  |
 * |---|---|---|---|---|---|---|
 * | 없음·취소·실패        | 가져온다          | 취소됨 / 실패                | 자동으로 다시 시도      | 있음       | 없음              | 15분쯤 뒤 / 실패하고 있음 / 멈춤  |
 * | 예약됨               | 쉰다(예약)        | 예약됨, 언제 시작              | 예약한 전환을 시작     | 취소만      | 예약되어 있어       | 예약됨, 입력도 결재도 하지 마세요          |
 * | 멈춘 것을 다시 예약     | 위와 같음         | 위와 같음                    | 위와 같음            | 취소만      | 위와 같음          | 위와 같음                     |
 * | 진행 중              | 쉰다(전환 중)      | 진행 중                     | 전환하는 중          | 없음       | 진행 중            | 진행 중                       |
 * | 한도를 넘긴 진행 중     | 쉰다(끊긴 듯)      | 끊긴 것으로 보임              | 「멈춤」으로 바뀜       | 없음       | 멈춤, 상태 확인      | 멈춤                         |
 * | 멈춤                 | 쉰다(멈춤)        | 멈춤, 다시 예약               | 다시 예약            | 있음       | 멈춤, 다시 예약      | 멈춤                         |
 * | 멈춤, 기준 모름        | 쉰다(멈춤)        | 멈춤, 되살리기                | 되살리기             | 없음       | 멈춤, 되살리기       | 멈춤                         |
 * | 완료                 | 입력만 살핀다       | 완료                        | 자동으로 다시 비교       | 없음       | 없음              | (안내 없음)                   |
 * 자동 실행: 돎·실패 중 = 다음 회차 시각을 말한다 / 안 돎 = 「돌지 않음」 표시, 시각을 말하지 않고 「다시 켜진 뒤」, 예약을 받지 않는다. 진행 중에는 돌지 않는 것이 정상이다.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const s = vi.hoisted(() => ({ cut: null as unknown, state: null as unknown, health: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) })); // 기다리는 화면(CutoverWatch)
vi.mock("@/lib/session", () => ({ requireAdminTeam: async () => ({ neo_id: "adm" }) }));
vi.mock("@/app/(app)/settings/sync/actions", () => ({ ackOldInputAction: "/ack", cancelCutoverAction: "/x", requestCutoverAction: "/x" }));
vi.mock("@/components/ActionForm", () => ({ ActionForm: ({ children }: { children: ReactNode }) => createElement("form", null, children) }));
vi.mock("@/components/Flash", () => ({ Flash: () => null }));
vi.mock("@/lib/cutover", async (orig) => ({
  ...(await orig<typeof import("@/lib/cutover")>()),
  getCutover: async () => s.cut, cutoverWipeCounts: async () => [], getSyncState: async () => s.state, syncHealth: async () => s.health, recentSyncLog: async () => [], loggedProjects: async () => new Set(),
}));
vi.mock("@/lib/audit", async (orig) => ({ ...(await orig<typeof import("@/lib/audit")>()), recentEditors: async () => [] }));
vi.mock("@/lib/settings", () => ({ getSettings: async () => ({ notice: "", noticeUntil: "" }) }));
vi.mock("@/lib/restoreHold", async (orig) => ({ ...(await orig<typeof import("@/lib/restoreHold")>()), restoreHeld: async () => false }));
import SyncPage from "@/app/(app)/settings/sync/page";
import { importedNote } from "@/lib/cutover";
import { forgetSiteNotes, siteNotes } from "@/lib/siteNotes";
import { TRIAL_NOTE, TRIAL_STOP } from "@/lib/siteNotesText";

const REF = "sync/20261228T020000Z.fp.txt"; // 2026-12-28(월) 11:00 한국 시간
const NOW = "2026-12-28T15:00:00+09:00", FRESH = "2026-12-28 14:50:00", OLD = "2026-12-28 11:10:00";
const cut = (status: string, more: object = {}) => ({ status, from_broken: 0, base_ref: REF, started_at: null, requested_at: OLD, message: null, dump_ref: REF, ...more });
const log = (id: number, run_at: string, detail: string, pk = OLD) => ({ id, run_at, kind: "", tbl: "", pk, detail });

/** 가져오기 작업이 멈춘 전환에 실제로 남기는 글 */
const LEFT = /finishCutover\(false, "([^"]*다시 예약하면[^"]*)", true\)/.exec(fs.readFileSync("scripts/sync-job.ts", "utf8"))![1];

type Want = { status: RegExp; lead: RegExp; retry: RegExp; book: boolean; blocked: RegExp | null; foot: RegExp | null };
const IMPORTS = { lead: /마다 예전 인트라넷에서 추가·수정·삭제된 것만 가져옵니다/, retry: /자동으로 다시 시도합니다/, book: true, blocked: null, foot: null };
const REDO = /다시 예약/, RESTORE = /DB를 되살려야 합니다/, STOPPED = /전환이 멈춰 있어/;
const BOOKED = { lead: /예약되어 있어 .*쉬고/, status: /^예약됨 \(.* 때 시작/, retry: /때 예약한 전환을 시작합니다/, book: false, blocked: /예약되어 있어 저장할 수 없/, foot: /전환이 예약되어.*입력도 결재도 하지 마세요/ };
const CUTS: Record<string, { cut: object | null; checked?: null; want: Want }> = {
  "전환 없음": { cut: null, want: { ...IMPORTS, status: /^$/ } },
  취소됨: { cut: cut("canceled"), want: { ...IMPORTS, status: /^취소됨$/ } },
  실패: { cut: cut("failed", { base_ref: null }), want: { ...IMPORTS, status: /^실패 \(아무것도 바뀌지 않음\)$/ } },
  예약됨: { cut: cut("requested"), want: BOOKED },
  "멈춘 것을 다시 예약": { cut: cut("requested", { from_broken: 1, message: LEFT }), want: BOOKED },
  "진행 중": { cut: cut("running", { started_at: "2026-12-28 14:20:00" }), want: { lead: /전환하는 중이라 .*쉬고/, status: /^진행 중/, retry: /전환하는 중입니다/, book: false, blocked: /전환이 진행 중/, foot: /전환이 진행 중/ } },
  "멈춘 것을 다시 진행 중": { cut: cut("running", { started_at: "2026-12-28 14:20:00", from_broken: 1, message: LEFT }), want: { lead: /전환하는 중이라 .*쉬고/, status: /^진행 중/, retry: /전환하는 중입니다/, book: false, blocked: /전환이 진행 중/, foot: /전환이 진행 중/ } },
  "한도를 넘긴 진행 중": { cut: cut("running", { started_at: OLD, from_broken: 1, message: LEFT }), want: { lead: /끊긴 것으로 보여 .*쉬고/, status: /^끊긴 것으로 보임/, retry: /「멈춤」으로 바뀝니다/, book: false, blocked: /중간에 멈춰.*상태를 확인/, foot: STOPPED } },
  멈춤: { cut: cut("broken", { message: LEFT }), want: { lead: /멈춰 있어 .*쉬고/, status: REDO, retry: REDO, book: true, blocked: REDO, foot: STOPPED } },
  "멈춤, 기준이 기록으로 가려짐": { cut: cut("broken", { base_ref: null }), want: { lead: /멈춰 있어 .*쉬고/, status: REDO, retry: REDO, book: true, blocked: REDO, foot: STOPPED } },
  "멈춤, 기준 모름": { cut: cut("broken", { base_ref: null, message: "앞 버전이 남긴 글. 다시 예약해 주세요." }), checked: null, want: { lead: /멈춰 있어 .*쉬고/, status: RESTORE, retry: RESTORE, book: false, blocked: RESTORE, foot: STOPPED } },
  완료: { cut: cut("done", { finished_at: "2026-12-20 10:00:00", closed_at: null, report: null }), want: { lead: /전환이 끝나 .*살핍니다/, status: /^완료$/, retry: /자동으로 다시 비교합니다/, book: false, blocked: null, foot: null } },
};
const RUNS = {
  돎: { checked_at: FRESH, failed: null },
  "실패 중": { checked_at: OLD, failed: log(9, FRESH, "버킷 권한 없음") }, // 버킷을 보기 전에 실패한다
  "버킷은 보고 실패 중": { checked_at: FRESH, failed: log(9, FRESH, "받지 못함") },
  "안 돎": { checked_at: OLD, failed: log(9, OLD, "버킷 권한 없음") },
} as const;

afterEach(() => { vi.useRealTimers(); });
describe("전환 상태 × 자동 실행: 화면마다 같은 말을 한다", () => {
  for (const [cutName, c] of Object.entries(CUTS)) for (const [runName, run] of Object.entries(RUNS))
    it(`${cutName} × ${runName}`, async () => {
      vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
      const state = { imported_ref: REF, pending_ref: null, checked_at: run.checked_at, old_input_ref: null, old_watched_ref: null };
      const health = { checked: c.checked === null ? null : log(1, "2026-12-28 11:05:00", `바뀐 것 없음 (${importedNote(REF)}됨)`), failed: run.failed };
      // 바로 앞(30초 안)에 다른 전환 상태로 읽어 둔 것이 있어도 지금 상태를 말한다
      forgetSiteNotes();
      Object.assign(s, { cut: c.cut ? null : cut("requested"), state: { ...state, checked_at: FRESH }, health: { ...health, failed: null } });
      await siteNotes();
      Object.assign(s, { cut: c.cut, state, health });
      const notes = await siteNotes();
      const html = renderToStaticMarkup((await SyncPage({ searchParams: Promise.resolve({}) })) as ReactElement).replace(/&gt;/g, ">");
      const page = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
      const off = runName === "안 돎" && !["진행 중", "멈춘 것을 다시 진행 중"].includes(cutName), { want } = c;

      // 칸마다 표에 적은 말
      expect(html.match(/상태: <b>(.*?)<\/b>/)?.[1] ?? "").toMatch(want.status);
      expect(page).toMatch(want.lead);
      if (run.failed) expect(page).toMatch(want.retry);
      expect(html.includes('name="confirm"')).toBe(want.book && run.checked_at === FRESH);
      if (want.blocked) expect(notes.blocked).toMatch(want.blocked);
      else expect(notes.blocked).toBeNull();
      expect(notes.trial).toBe(cutName === "완료" ? null : want.blocked ? TRIAL_STOP : TRIAL_NOTE);
      if (cutName === "완료") expect(notes.source).toBeNull();
      else
        expect(notes.source?.text).toMatch(want.foot ?? (off ? /가져오기가 멈췄습니다/ : run.failed ? /가져오기가 실패하고 있습니다/ : /15분쯤 뒤에 표시됩니다/));

      // 서로 어긋나는 말
      const all = `${page} ${notes.blocked} ${notes.trial} ${notes.source?.text}`;
      expect(html.includes(">돌지 않음<")).toBe(off);
      if (off) expect(all).not.toMatch(/매시 5|(?<!켜져 있으면 )15분마다 예전 인트라넷(에서 추가|에 입력)/);
      else expect(all).not.toMatch(/돌지 않|가져오기가 멈췄습니다|켜져 있으면/);
      if (want.lead !== IMPORTS.lead && cutName !== "완료") expect(all).not.toMatch(/자동으로 다시 시도|것만 가져옵니다|15분쯤/);
      if (want.blocked) expect(all).not.toContain("예전 인트라넷에 입력해 주세요");
      expect(page.includes(LEFT)).toBe(c.cut !== null && (c.cut as { message: string | null }).message === LEFT && cutName === "멈춤");
      if (want.blocked !== REDO) expect(all).not.toMatch(REDO);
      if (want.blocked === REDO && run.checked_at === OLD) expect(page).toMatch(/자동 가져오기가 다시 된 뒤 아래에서 다시 예약/);
      if (want.blocked === RESTORE) expect(page).toContain("이어서 할 수 없는 전환입니다");
      else expect(all).not.toMatch(/되살려야|되살린/);
      // 바꾸기 전에 그만둔 전환은 멈춘 것을 다시 하던 때면 「멈춤」, 아니면 「실패」로 끝난다
      const ends = page.match(/아무것도 바꾸지 않고 「(.+?)」로 끝납니다/)?.[1];
      if (ends) expect(ends).toBe(/멈춤|멈춘/.test(cutName) ? "멈춤" : "실패");
    });
});

it("예약하기 전에 난 실패의 글은 예약·진행 중에는 보이지 않고, 예약한 뒤에 난 실패는 보인다", async () => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ["Date"] });
  const state = { imported_ref: REF, pending_ref: null, checked_at: FRESH };
  const draw = async (c: object, of: string) => {
    Object.assign(s, { cut: c, state, health: { checked: null, failed: log(9, at.requested_at, "시각을 확인하고 다시 예약해 주세요.", of) } });
    return renderToStaticMarkup((await SyncPage({ searchParams: Promise.resolve({}) })) as ReactElement);
  };
  const at = { requested_at: "2026-12-28 14:30:00", started_at: "2026-12-28 14:35:00" };
  for (const status of ["requested", "running"]) {
    // 같은 초에 났어도 어느 예약의 회차였는지로 가른다(칠-03)
    for (const of of ["", "2026-12-28 14:20:00"]) expect(await draw(cut(status, at), of)).not.toContain("다시 예약해 주세요");
    expect(await draw(cut(status, at), at.requested_at)).toContain("다시 예약해 주세요");
  }
  expect(await draw(cut("failed", at), "")).toContain("다시 예약해 주세요");
});

it("예전 인트라넷에 입력하라는 고정 글은 전환 상태로 고르는 siteNotesText 에만 있다", () => {
  const hits = (fs.readdirSync("src", { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && f !== path.join("lib", "siteNotesText.ts"))
    .flatMap((f) => fs.readFileSync(path.join("src", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*/g, "$1").split("\n")
      .filter((l) => /예전 인트라넷에(서)? [^.]{0,30}(입력|등록|수정|고)(해|하세요|하고|쳐)|TRIAL_(NOTE|STOP)/.test(l)).map((l) => `${f}: ${l.trim()}`));
  expect(hits).toEqual([]);
});

it("전환·자동 실행의 상태를 말하는 글은 siteNotesText 한 곳에만 있고, 오래됐는지도 거기서만 따로 본다", () => {
  const files = ["src", "scripts"].flatMap((d) => (fs.readdirSync(d, { recursive: true }) as string[]).map((f) => path.join(d, f)))
    .filter((f) => /\.tsx?$/.test(f) && f !== path.join("src", "lib", "siteNotesText.ts"));
  const hits = files.flatMap((f) => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*/g, "$1").split("\n")
    .filter((l) => /자동으로 다시 (시도|비교)|가져오기가 멈췄|전환이 (진행 중입니다|진행 중이라 저장|멈춰 있|예약되어 있어)|다시 예약해 끝내|syncLate\(|syncPace\(/.test(l)).map((l) => `${f}: ${l.trim()}`));
  expect(hits).toEqual([
    expect.stringContaining("if (st && syncLate(st.checked_at, now))"), // 전환 예약을 받을지(cutoverRef)
    expect.stringContaining("syncPace({ checkedAt: st?.checked_at"), // syncPaceOf
  ]);
});
