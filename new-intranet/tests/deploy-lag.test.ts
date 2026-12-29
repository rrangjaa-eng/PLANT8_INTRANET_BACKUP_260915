/**
 * 운영 버전이 main 보다 뒤처진 것 알아채기(src/lib/deployLag.ts, scripts/sync-job.ts checkDeployLag)와
 * 반영한 덤프 보관(keep/) 날수(keepToDelete). 둘 다 가져오기 작업이 회차마다 하는 감시·정리다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEPLOY_LAG_MIN, DEPLOY_PATHS, deployLag, type Compare } from "@/lib/deployLag";
import { URGENT_LABEL, urgentAtMerge } from "@/lib/deployWindow";
import { checkDeployLag, keepToDelete } from "../scripts/sync-job";

// 목요일 22:05(한국): 근무 시간 밖이라 합친 때부터 잰다. 근무 시간 미루기는 아래 따로
const now = new Date("2026-12-24T13:05:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
type C = { sha: string; at: string; files?: string[]; urgent?: boolean; inner?: boolean };
const APP = "new-intranet/src/lib/x.ts";
/** main 에 차례로 들어온 커밋들(오래된 것부터). inner: 합쳐진 가지 안의 커밋(main 줄기가 아님) */
const cmpOf = (list: C[], over: Partial<Compare> = {}): Compare => {
  let prev = "운영";
  return {
    status: "ahead", ahead_by: list.length, files: [...new Set(list.flatMap((c) => c.files ?? [APP]))].map((filename) => ({ filename })),
    commits: list.map((c) => {
      const r = { sha: c.sha, parents: [{ sha: prev }], commit: { committer: { date: c.at } } };
      if (!c.inner) prev = c.sha;
      return r;
    }), ...over,
  };
};
const detailOf = (list: C[]) => {
  const files = (c: C) => (c.files ?? [APP]).map((filename) => ({ filename }));
  return {
    until: vi.fn(async (sha: string) => list.slice(0, list.findIndex((c) => c.sha === sha) + 1).flatMap(files)),
    files: vi.fn(async (pr: number) => files(list[pr - 1])),
    urgent: vi.fn(async () => new Map(list.flatMap((c, i) => (c.urgent ? [[c.sha, i + 1] as const] : [])))),
  };
};
const lag = (list: C[], t = now, over: Partial<Compare> = {}, app = "0123456789abcdef") => deployLag(cmpOf(list, over), app, t, detailOf(list));
const late = [{ sha: "a", at: ago(DEPLOY_LAG_MIN + 5) }, { sha: "b", at: ago(10) }];

describe("배포 뒤처짐 판정", () => {
  it("배포 대상이 배포될 때에서 오래 지났으면 한 줄로 알린다(뒤에 막 합친 것이 있어도)", async () => {
    const m = await lag(late);
    expect(m).toMatch(/^운영 버전\(0123456\)이 main 보다 뒤처짐: main 에 커밋 2개가/);
    expect(m).toContain(`${DEPLOY_LAG_MIN + 5}분`);
    expect(m).toContain("운영 버전이 main보다 뒤처졌을 때");
    expect(await lag(late, now, { status: "diverged" })).toMatch(/main 에 없는 커밋으로 배포돼/);
  });
  it("막 합쳐 배포가 도는 중·배포 대상이 아닌 파일만 바뀜·같음·운영이 앞섬이면 알리지 않는다", async () => {
    expect(await lag([{ sha: "a", at: ago(DEPLOY_LAG_MIN - 1) }])).toBeNull();
    expect(await lag([{ sha: "a", at: ago(300), files: ["README.md", ".github/workflows/other.yml"] }])).toBeNull();
    expect(await lag(late, now, { status: "identical" })).toBeNull();
    expect(await lag(late, now, { status: "behind" })).toBeNull();
    expect(await lag(late, now, { commits: [] })).toBeNull();
  });
  it("배포 폴더에서 밖으로 옮긴 것도 배포 대상이다(새 자리는 밖, 옛 자리가 안)", async () => {
    const moved = [{ filename: "old/x.ts", previous_filename: APP }];
    const one = [{ sha: "a", at: ago(300), files: ["old/x.ts"] }];
    expect(await lag(one)).toBeNull();
    expect(await lag(one, now, { files: moved })).toContain("바뀐 배포 대상 파일 1개");
    // 뒤에 막 합친 것이 있으면 그 커밋까지 다시 묻는데, 거기서도 옛 자리를 본다
    const two = [...one, { sha: "b", at: ago(5) }];
    const d = { ...detailOf(two), until: vi.fn(async () => moved) };
    expect(await deployLag(cmpOf(two), "0123456", now, d)).toMatch(/뒤처짐/);
  });
  it("오래 지난 것이 문서뿐이고 배포 대상은 막 합친 것이면 알리지 않는다", async () => {
    expect(await lag([{ sha: "a", at: ago(300), files: ["README.md"] }, { sha: "b", at: ago(5) }])).toBeNull();
  });
  it("합쳐진 가지 안의 커밋은 만든 때가 오래됐어도 main 에 들어온 때(합침)로 본다", async () => {
    expect(await lag([{ sha: "w", at: ago(3000), inner: true }, { sha: "m", at: ago(5) }])).toBeNull();
  });
  it("평일 근무 시간에 합친 것은 그날 19시(한국)부터 잰다(근무 시간엔 저녁으로 미룸)", async () => {
    // 목요일 10:00(한국)에 합침
    const day = (at: string, t: Date) => lag([{ sha: "a", at }], t);
    const merged = "2026-12-24T01:00:00Z";
    expect(await day(merged, new Date("2026-12-24T09:59:00Z"))).toBeNull(); // 18:59 아직 배포 전
    expect(await day(merged, new Date(Date.parse("2026-12-24T10:00:00Z") + (DEPLOY_LAG_MIN - 1) * 60_000))).toBeNull();
    expect(await day(merged, new Date(Date.parse("2026-12-24T10:00:00Z") + (DEPLOY_LAG_MIN + 1) * 60_000))).toContain(`${DEPLOY_LAG_MIN + 1}분`);
    // 토요일 10:00(한국)은 근무 시간이 아니라 곧바로 배포돼야 한다
    expect(await day("2026-12-26T01:00:00Z", new Date(Date.parse("2026-12-26T01:00:00Z") + (DEPLOY_LAG_MIN + 1) * 60_000))).not.toBeNull();
  });
  it("근무 시간에 합친 「급함」은 합친 때부터 재고, 뒤에 합친 급하지 않은 것이 가리지 않는다", async () => {
    const t = new Date("2026-12-24T05:00:00Z"); // 목요일 14:00(한국)
    const urgent = { sha: "u", at: "2026-12-24T01:00:00Z", urgent: true }, plain = { sha: "p", at: "2026-12-24T02:00:00Z" };
    expect(await lag([urgent, plain], t)).toContain("240분");
    expect(await lag([plain, { ...urgent, at: "2026-12-24T03:00:00Z" }], t)).toContain("120분");
    expect(await lag([{ ...urgent, urgent: false }, plain], t)).toBeNull();
  });
  it("문서만 바꾼 합침이 아무리 많이 쌓여도 그 뒤의 배포 대상을 놓치지 않고, 한 번만 더 묻는다", async () => {
    const docs = Array.from({ length: 60 }, (_, i) => ({ sha: `c${i}`, at: ago(1000 - i), files: ["README.md"] }));
    const list: C[] = [...docs, { sha: "앱", at: ago(DEPLOY_LAG_MIN + 5) }, { sha: "막", at: ago(1), files: ["README.md"] }];
    const d = detailOf(list);
    expect(await deployLag(cmpOf(list), "x", now, d)).toContain(`${DEPLOY_LAG_MIN + 5}분`);
    expect(d.until.mock.calls).toEqual([["앱"]]);
    expect(d.files).not.toHaveBeenCalled();
    expect(d.urgent).not.toHaveBeenCalled();
  });
  it("GitHub 가 파일을 300개까지만 알려 줘 배포 대상이 있는지 모르면 뒤처졌다고 하지 않고 「확인하지 못함」으로 알린다", async () => {
    const many = Array.from({ length: 300 }, (_, i) => `docs/${i}.md`);
    const m = await lag([{ sha: "a", at: ago(300), files: many }]);
    expect(m).toContain("확인하지 못함");
    expect(m).toContain("300개 이상이라 전체 목록을 확인하지 못했습니다");
    expect(m).not.toContain("뒤처짐");
    expect(await lag([{ sha: "a", at: ago(300), files: [...many, APP] }])).toContain("바뀐 배포 대상 파일 1개 이상");
    // 막 합친 것이 많을 뿐 오래 지난 것은 문서 하나면 알리지 않는다
    expect(await lag([{ sha: "a", at: ago(300), files: ["README.md"] }, { sha: "b", at: ago(5), files: many }])).toBeNull();
  });
  it("바꿨다가 원래대로 돌린 것은 남아 있지 않으므로, 저녁을 기다리는 다른 변경 때문에 알리지 않는다", async () => {
    const B = "new-intranet/src/lib/b.ts";
    const list: C[] = [{ sha: "a", at: "2026-12-23T23:00:00Z" }, { sha: "r", at: "2026-12-24T00:10:00Z", files: [APP, B] }];
    expect(await lag(list, new Date("2026-12-24T01:05:00Z"), { files: [{ filename: B }] })).toBeNull();
    expect(await lag(list, new Date("2026-12-24T01:05:00Z"))).toContain("뒤처짐");
    // 급하게 합쳤다가 원래대로 돌린 것도 같다
    const urgent: C[] = [{ sha: "u", at: "2026-12-24T00:10:00Z", urgent: true }, { sha: "r", at: "2026-12-24T00:20:00Z", files: [B] }];
    expect(await lag(urgent, new Date("2026-12-24T03:05:00Z"), { files: [{ filename: B }] })).toBeNull();
  });
  it("되돌린 뒤 같은 파일을 다른 합침이 고쳤으면, 되돌린 변경이 아니라 그 합침의 예정 시각으로 잰다", async () => {
    const t = new Date("2026-12-24T03:05:00Z"); // 목요일 12:05(한국)
    for (const first of [{ sha: "u", at: "2026-12-23T23:00:00Z" }, { sha: "u", at: "2026-12-24T00:10:00Z", urgent: true }]) { // 근무 전에 합침 / 근무 시간의 「급함」
      const list: C[] = [first, { sha: "r", at: "2026-12-24T00:20:00Z" }, { sha: "p", at: "2026-12-24T00:30:00Z" }, { sha: "q", at: "2026-12-24T00:40:00Z", files: ["README.md"] }];
      const run = (reverted: boolean, at = t) => {
        const d = detailOf(list), until = d.until;
        return deployLag(cmpOf(list), "0123456", at, { ...d, until: vi.fn(async (sha: string) => (reverted && sha === "r" ? [] : until(sha))) });
      };
      expect(await run(true)).toBeNull();
      expect(await run(false)).toContain("뒤처짐");
      // 저녁이 지나면 뒤에 합친 것이 남아 알린다
      expect(await run(true, new Date("2026-12-24T12:05:00Z"))).toContain("125분");
    }
  });
  it("「급함」은 지금 표시가 아니라 합칠 때 있었는지로 본다", () => {
    const pull = (number: number, on: boolean) => ({ number, merge_commit_sha: `c${number}`, merged_at: "2026-12-24T01:00:00Z", labels: on ? [{ name: URGENT_LABEL }] : [] });
    const ev = (n: number, event: string, at: string, name = URGENT_LABEL) => ({ event, created_at: at, label: { name }, issue: { number: n } });
    const got = urgentAtMerge([pull(1, true), pull(2, false), pull(3, true), pull(4, false), { ...pull(5, true), merged_at: null }], [
      ev(1, "labeled", "2026-12-24T00:50:00Z"), // 합치기 전에 붙임: 급함
      ev(2, "unlabeled", "2026-12-24T01:10:00Z"), // 합친 뒤 뗌: 합칠 때는 급함
      ev(3, "labeled", "2026-12-24T01:10:00Z"), // 합친 뒤 붙임: 급함 아님
      ev(4, "unlabeled", "2026-12-24T01:10:00Z", "문서"),
    ]);
    expect([...got]).toEqual([["c1", 1], ["c2", 2]]);
  });
  it("「급함」 PR 의 파일은 합친 커밋이 아니라 PR 로 묻는다", async () => {
    const t = new Date("2026-12-24T05:00:00Z");
    const docs = (n: number) => Array.from({ length: n }, (_, i) => `docs/${i}.md`);
    const u = (files: string[]) => [{ sha: "u", at: "2026-12-24T01:00:00Z", urgent: true, files }, { sha: "p", at: "2026-12-24T02:00:00Z" }];
    expect(await lag(u([...docs(150), APP]), t)).not.toBeNull();
    expect(await lag(u(docs(150)), t)).toBeNull();
  });
  it("워크플로 파일 자체가 바뀐 것도 배포 대상으로 본다", async () => {
    expect(await lag([{ sha: "a", at: ago(300), files: [".github/workflows/deploy-intranet.yml"] }])).not.toBeNull();
  });
  it("배포 대상 목록은 자동 배포 워크플로의 paths 와 같다", () => {
    const yml = fs.readFileSync(path.join(process.cwd(), "..", ".github/workflows/deploy-intranet.yml"), "utf8");
    const paths = [...yml.matchAll(/^\s*paths: \[([^\]]+)\]/gm)].map((m) => m[1]);
    expect(paths.length).toBe(2);
    for (const p of paths)
      expect(JSON.parse(`[${p}]`).map((s: string) => s.replace(/\*\*$/, ""))).toEqual([...DEPLOY_PATHS]);
  });
});

describe("가져오기 작업의 배포 뒤처짐 확인", () => {
  let out: string[] = [];
  const env = { ...process.env };
  beforeEach(() => {
    out = [];
    vi.spyOn(console, "log").mockImplementation((m) => void out.push(`log ${m}`));
    vi.spyOn(process.stderr, "write").mockImplementation((m) => (out.push(`warn ${JSON.parse(String(m)).message}`), true));
    process.env.CODE_REPO = "owner/repo";
    process.env.APP_COMMIT = "0123456789abcdef";
    delete process.env.WEB_COMMIT;
  });
  afterEach(() => { vi.restoreAllMocks(); process.env = { ...env }; });
  const res = (status: number, body: unknown = {}) => async () => new Response(JSON.stringify(body), { status });

  it("한 시간에 한 번(매시 15분 전)만 묻고, 운영 커밋...main 을 견준다", async () => {
    const get = vi.fn(async (url: string) => new Response(JSON.stringify(url.includes("/compare/") ? cmpOf(late) : { files: [{ filename: APP }] })));
    await checkDeployLag(new Date("2026-12-24T13:20:00Z"), get as unknown as typeof fetch);
    expect(get).not.toHaveBeenCalled();
    await checkDeployLag(now, get as unknown as typeof fetch);
    expect((get.mock.calls[0] as unknown[])[0]).toBe("https://api.github.com/repos/owner/repo/compare/0123456789abcdef...main?per_page=100");
    expect(out.some((l) => l.startsWith("warn [sync] 경고: 운영 버전(0123456)이 main 보다 뒤처짐"))).toBe(true);
    expect((get.mock.calls[1] as unknown[])[0]).toBe("https://api.github.com/repos/owner/repo/compare/0123456789abcdef...a?per_page=1");
  });
  it("근무 시간에 합친 것이 아직 저녁 전이면 그 PR 의 「급함」 표시를 묻는다. 묻지 못하면 경고하지 않고 오류로 올린다(부른 쪽이 기록만 남김)", async () => {
    const list = [{ sha: "a", at: "2026-12-24T01:00:00Z" }];
    const get = (pulls: Response) => (async (url: string) => (url.includes("/compare/") ? new Response(JSON.stringify(cmpOf(list))) : url.includes("/pulls?state=closed&base=main") ? pulls : url.includes("/issues/events?") ? new Response("[]") : new Response(JSON.stringify(url.endsWith("/pulls/89/files?per_page=100&page=1") ? [{ filename: APP }] : { message: "모르는 주소" })))) as unknown as typeof fetch;
    const t = new Date("2026-12-24T05:05:00Z");
    await checkDeployLag(t, get(new Response(JSON.stringify([{ number: 89, merged_at: "2026-12-24T01:00:00Z", merge_commit_sha: "a", labels: [{ name: URGENT_LABEL }] }]))));
    expect(out.at(-1)).toMatch(/^warn .*뒤처짐/);
    out = [];
    await checkDeployLag(t, get(new Response("[]")));
    expect(out).toEqual([]);
    await expect(checkDeployLag(t, get(new Response("", { status: 403 })))).rejects.toThrow(/403/);
    expect(out).toEqual([]);
  });
  it("커밋·PR·파일 목록은 필요한 데까지 다음 쪽을 읽는다", async () => {
    const day = "2026-12-24T01:00:00Z", t = new Date("2026-12-24T05:05:00Z");
    const list = Array.from({ length: 150 }, (_, i) => ({ sha: `c${i}`, at: day, files: i ? ["README.md"] : [APP] }));
    const all = cmpOf(list, { total_commits: 150 });
    const other = Array.from({ length: 100 }, (_, i) => ({ number: 1000 + i, merged_at: day, merge_commit_sha: `x${i}`, updated_at: "2026-12-24T04:00:00Z" }));
    const asked: string[] = [];
    const get = (async (url: string) => {
      asked.push(url.replace(/.*\/repo\//, ""));
      const page = Number(new URL(url).searchParams.get("page") ?? 1);
      const two = <T,>(a: T[], b: T[]) => new Response(JSON.stringify(page === 1 ? a : page === 2 ? b : []));
      if (url.includes("/compare/")) return new Response(JSON.stringify(page === 1 ? { ...all, commits: all.commits!.slice(0, 100) } : { commits: all.commits!.slice(100) }));
      if (url.includes("/issues/events")) return two([], []);
      if (url.includes("/pulls?")) return two(other, [{ number: 7, merged_at: day, merge_commit_sha: "c0", updated_at: day, labels: [{ name: URGENT_LABEL }] } as never]);
      return two(Array.from({ length: 100 }, (_, i) => ({ filename: `docs/${i}.md` })), [{ filename: APP }]);
    }) as unknown as typeof fetch;
    await checkDeployLag(t, get);
    expect(out.at(-1)).toMatch(/^warn .*뒤처짐.*245분/);
    expect(asked.some((u) => u.includes("...main?per_page=100&page=2"))).toBe(true);
    expect(asked).toContain("pulls/7/files?per_page=100&page=2");
  });
  it("작업 자신의 커밋이 아니라 직원 접속을 받는 웹의 커밋(WEB_COMMIT)으로 견준다", async () => {
    process.env.WEB_COMMIT = "fedcba9876543210";
    const get = vi.fn(res(200, { status: "identical" }));
    await checkDeployLag(now, get as unknown as typeof fetch);
    expect((get.mock.calls[0] as unknown[])[0]).toContain("/compare/fedcba9876543210...main");
  });
  it("저장소·커밋이 GitHub 에 없으면 설정 문제로 경고, 다른 실패는 기록만", async () => {
    await checkDeployLag(now, res(404) as unknown as typeof fetch);
    expect(out.at(-1)).toMatch(/^warn \[sync\] 경고: 배포 뒤처짐을 볼 수 없습니다.*CODE_REPO/);
    await checkDeployLag(now, res(403) as unknown as typeof fetch);
    expect(out.at(-1)).toBe("log [sync] 배포 뒤처짐을 보지 못했습니다(GitHub 답 403)");
    await checkDeployLag(now, (async () => { throw new Error("timeout"); }) as unknown as typeof fetch);
    expect(out.at(-1)).toMatch(/^log .*GitHub 접속 실패: timeout/);
  });
  it("운영 커밋을 모르면(손으로 배포해 git 이 없을 때) 묻지 않는다", async () => {
    process.env.APP_COMMIT = "unknown";
    const get = vi.fn(res(200, cmpOf(late)));
    await checkDeployLag(now, get as unknown as typeof fetch);
    expect(get).not.toHaveBeenCalled();
    expect(out.at(-1)).toMatch(/^log .*WEB_COMMIT/);
  });
});

describe("반영한 덤프(keep/) 보관 날수", () => {
  const t = new Date("2026-12-24T00:00:00Z");
  const names = ["20261214T000000Z", "20261216T120000Z", "20261218T000000Z", "20261223T000000Z"].flatMap((s) => [`keep/${s}.sql.gz`, `keep/${s}.fp.txt`]);
  it("남기는 날수보다 오래된 것은 지우되 기간 첫머리에 반영돼 있던 것(기간 앞의 가장 새 것)과 지금 반영한 것·모르는 이름은 남긴다", () => {
    // 8일 전 = 12-16 00:00. 기간 앞의 덤프는 12-14 하나뿐이고 12-16 00:00 에 반영돼 있던 것이라 남는다
    expect(keepToDelete([...names, "keep/메모.txt", "keep/20261201.sql.gz"], "20261223T000000Z", t, 8)).toEqual([]);
    // 5일 전 = 12-19 00:00. 기간 앞: 12-14·12-16·12-18 → 가장 새 12-18 은 남고(12-19 에 반영돼 있던 것) 나머지 지움
    expect(keepToDelete(names, "20261223T000000Z", t, 5)).toEqual(names.slice(0, 4));
  });
  it("덤프가 하루 넘게 안 왔어도 되살릴 수 있는 시각의 기준이 남는다(금요일 덤프가 월요일까지 반영돼 있던 때)", () => {
    const fri = "20261211T180000Z", mon = "20261214T090000Z";
    const ks = [fri, mon].flatMap((s) => [`keep/${s}.sql.gz`, `keep/${s}.fp.txt`]);
    // 지금 12-20 09:00, 8일 = 12-12 09:00 부터. 금요일 덤프는 그 앞이지만 12-12~12-14 사이로 되살리면 그 덤프가 기준이다
    expect(keepToDelete(ks, mon, new Date("2026-12-20T09:00:00Z"), 8)).toEqual([]);
    // 월요일 덤프도 기간 앞으로 밀려나면 금요일 것만 지운다
    expect(keepToDelete(ks, "20261219T000000Z", new Date("2026-12-23T09:00:00Z"), 8)).toEqual([`keep/${fri}.sql.gz`, `keep/${fri}.fp.txt`]);
  });
  it("지금 반영한 것은 오래됐어도 지우지 않는다(예전 인트라넷이 오래 바뀌지 않은 때)", () => {
    expect(keepToDelete(names, "20261214T000000Z", t, 1)).toEqual(names.slice(2, 4));
  });
  it("남기는 날수는 DB 를 되살릴 수 있는 날수(PITR_DAYS) + 1 이다", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "scripts/sync-job.ts"), "utf8");
    expect(src).toMatch(/Number\(env\("PITR_DAYS"\)\)/);
    expect(src).toMatch(/return n \+ 1;/);
    expect(src).not.toMatch(/last-imported\.txt|last-ok\.txt/);
  });
});
