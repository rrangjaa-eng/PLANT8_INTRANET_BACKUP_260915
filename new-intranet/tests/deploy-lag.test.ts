/**
 * 운영 버전이 main 보다 뒤처진 것 알아채기(src/lib/deployLag.ts, scripts/sync-job.ts checkDeployLag)와
 * 반영한 덤프 보관(keep/) 날수(keepToDelete). 둘 다 가져오기 작업이 회차마다 하는 감시·정리다.
 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEPLOY_LAG_MIN, DEPLOY_PATHS, deployLag, type Compare } from "@/lib/deployLag";
import { checkDeployLag, keepToDelete } from "../scripts/sync-job";

// 목요일 22:05(한국): 근무 시간 밖이라 합친 때부터 잰다. 근무 시간 미루기는 아래 따로
const now = new Date("2026-12-24T13:05:00Z");
const ago = (min: number) => new Date(now.getTime() - min * 60_000).toISOString();
const cmp = (over: Partial<Compare> = {}): Compare => ({
  status: "ahead", ahead_by: 2,
  commits: [{ sha: "a", commit: { committer: { date: ago(200) } } }, { sha: "b", commit: { committer: { date: ago(DEPLOY_LAG_MIN + 5) } } }],
  files: [{ filename: "new-intranet/src/lib/x.ts" }], ...over,
});

describe("배포 뒤처짐 판정", () => {
  it("배포 대상이 바뀐 채 마지막 커밋에서 오래 지났으면 한 줄로 알린다", () => {
    const m = deployLag(cmp(), "0123456789abcdef", now);
    expect(m).toMatch(/^운영 버전\(0123456\)이 main 보다 뒤처짐: main 에 커밋 2개가/);
    expect(m).toContain(`${DEPLOY_LAG_MIN + 5}분`);
    expect(m).toContain("운영 버전이 main보다 뒤처졌을 때");
    expect(deployLag(cmp({ status: "diverged" }), "0123456", now)).toMatch(/main 에 없는 커밋으로 배포돼/);
  });
  it("막 합쳐 배포가 도는 중·배포 대상이 아닌 파일만 바뀜·같음·운영이 앞섬이면 알리지 않는다", () => {
    expect(deployLag(cmp({ commits: [{ sha: "a", commit: { committer: { date: ago(200) } } }, { sha: "b", commit: { committer: { date: ago(DEPLOY_LAG_MIN - 1) } } }] }), "x", now)).toBeNull();
    expect(deployLag(cmp({ files: [{ filename: "README.md" }, { filename: ".github/workflows/other.yml" }] }), "x", now)).toBeNull();
    expect(deployLag(cmp({ status: "identical" }), "x", now)).toBeNull();
    expect(deployLag(cmp({ status: "behind" }), "x", now)).toBeNull();
    expect(deployLag(cmp({ commits: [] }), "x", now)).toBeNull();
  });
  it("평일 근무 시간에 합친 것은 그날 19시(한국)부터 잰다(근무 시간엔 저녁으로 미룸)", () => {
    // 목요일 10:00(한국)에 합침
    const day = (d: string) => cmp({ commits: [{ sha: "a", commit: { committer: { date: d } } }] });
    const merged = "2026-12-24T01:00:00Z";
    expect(deployLag(day(merged), "x", new Date("2026-12-24T09:59:00Z"))).toBeNull(); // 18:59 아직 배포 전
    expect(deployLag(day(merged), "x", new Date(Date.parse("2026-12-24T10:00:00Z") + (DEPLOY_LAG_MIN - 1) * 60_000))).toBeNull();
    expect(deployLag(day(merged), "x", new Date(Date.parse("2026-12-24T10:00:00Z") + (DEPLOY_LAG_MIN + 1) * 60_000))).toContain(`${DEPLOY_LAG_MIN + 1}분`);
    // 토요일 10:00(한국)은 근무 시간이 아니라 곧바로 배포돼야 한다
    expect(deployLag(day("2026-12-26T01:00:00Z"), "x", new Date(Date.parse("2026-12-26T01:00:00Z") + (DEPLOY_LAG_MIN + 1) * 60_000))).not.toBeNull();
  });
  it("워크플로 파일 자체가 바뀐 것도 배포 대상으로 본다", () => {
    expect(deployLag(cmp({ files: [{ filename: ".github/workflows/deploy-intranet.yml" }] }), "x", now)).not.toBeNull();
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
  });
  afterEach(() => { vi.restoreAllMocks(); process.env = { ...env }; });
  const res = (status: number, body: unknown = {}) => async () => new Response(JSON.stringify(body), { status });

  it("한 시간에 한 번(매시 15분 전)만 묻고, 운영 커밋...main 을 견준다", async () => {
    const get = vi.fn(res(200, cmp()));
    await checkDeployLag(new Date("2026-12-24T13:20:00Z"), get as unknown as typeof fetch);
    expect(get).not.toHaveBeenCalled();
    await checkDeployLag(now, get as unknown as typeof fetch);
    expect((get.mock.calls[0] as unknown[])[0]).toBe("https://api.github.com/repos/owner/repo/compare/0123456789abcdef...main");
    expect(out.some((l) => l.startsWith("warn [sync] 경고: 운영 버전(0123456)이 main 보다 뒤처짐"))).toBe(true);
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
    const get = vi.fn(res(200, cmp()));
    await checkDeployLag(now, get as unknown as typeof fetch);
    expect(get).not.toHaveBeenCalled();
    expect(out.at(-1)).toMatch(/^log .*APP_COMMIT/);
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
