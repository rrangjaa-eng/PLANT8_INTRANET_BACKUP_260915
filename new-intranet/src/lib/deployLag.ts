/**
 * 운영 버전이 main 보다 뒤처졌는지(배포가 돌지 않은 것을 알아채기).
 * main 에 합치면 GitHub Actions 가 운영에 배포한다(.github/workflows/deploy-intranet.yml). Actions 가 결제 문제·지연으로 시작하지 않거나
 * 도중에 멈추면 운영은 옛 버전 그대로인데 화면으로는 알 수 없다. 가져오기 작업이 한 시간에 한 번 GitHub 에 「직원 접속을 받는 웹의 커밋(WEB_COMMIT) 뒤로
 * main 에 들어온 것」을 묻고, 배포 대상 파일이 바뀐 채 오래 지났으면 경고로 남긴다(「[sync] 경고:」 → deploy/alerts/sync-warning.json).
 * 배포 대상 파일 목록은 워크플로의 paths 와 같아야 한다(tests/deploy-lag.test.ts 가 본다).
 * 평일 근무 시간에 합친 것은 그날 근무가 끝난 뒤에 배포하기로 했으므로(src/lib/deployWindow.ts) 그 배포 예정 시각부터 잰다.
 */
import { URGENT_LABEL, deployDueAt } from "./deployWindow";
export const DEPLOY_PATHS = ["new-intranet/", ".github/workflows/deploy-intranet.yml"] as const;
/** 합친 뒤 이만큼 지나도 운영이 옛 버전이면 경고. GitHub 가 늦게 시작하는 때(10~30분)와 배포 시간(15분 안팎)을 넉넉히 넘긴다 */
export const DEPLOY_LAG_MIN = 90;

/** GitHub 가 알려 주는 바뀐 파일 하나. 옮긴 파일은 filename 이 새 자리, previous_filename 이 옛 자리다 */
export type ChangedFile = { filename: string; previous_filename?: string };

/** GitHub compare API(GET /repos/{repo}/compare/{운영 커밋}...main) 답 가운데 쓰는 것 */
export type Compare = {
  status: "ahead" | "behind" | "identical" | "diverged" | string;
  ahead_by?: number;
  commits?: { sha: string; parents?: { sha: string }[]; commit: { committer?: { date?: string } | null } }[];
  files?: ChangedFile[];
};

const inPaths = (f: string) => DEPLOY_PATHS.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p));
/** 배포 폴더 밖으로 옮긴 것도 배포할 코드에서 빠진 것이라 배포 대상이다(워크플로 paths 도 옛 자리를 본다) */
const deployable = (f: ChangedFile) => inPaths(f.filename) || (!!f.previous_filename && inPaths(f.previous_filename));

/** 바뀐 파일에 배포 대상이 있나. GitHub 는 파일을 300개까지만 알려 주므로 꽉 찼으면 있다고 본다 */
const touches = (files: ChangedFile[], full = 300) => files.some(deployable) || files.length >= full;

/**
 * GitHub 에 더 묻는 길. until: 운영 커밋부터 그 커밋까지 바뀐 파일(견주기 한 번), urgent: 「급함」 표시를 붙여 합친 커밋 → PR 번호(최근 PR 목록 한 번),
 * files: 그 PR 이 바꾼 파일(PR_FILES 개까지). 합친 커밋 하나만 물으면 커밋을 그대로 옮겨 합친 때(rebase) 마지막 커밋의 파일만 나온다
 */
export const PR_FILES = 100;
export type Detail = { until: (sha: string) => Promise<ChangedFile[]>; urgent: () => Promise<Map<string, number>>; files: (pr: number) => Promise<ChangedFile[]> };

/** main 에 차례로 들어온 것(합침·바로 올린 커밋), 오래된 것부터. 합쳐진 가지 안의 커밋은 main 에 들어온 때가 아니라 만든 때를 달고 있어 뺀다 */
function mainline(cmp: Compare) {
  const by = new Map((cmp.commits ?? []).map((c) => [c.sha, c]));
  const out: NonNullable<Compare["commits"]> = [];
  for (let c = cmp.commits?.at(-1); c; c = by.get(c.parents?.[0]?.sha ?? "")) {
    if (out.includes(c)) break;
    out.unshift(c);
  }
  return out;
}

/**
 * 뒤처졌으면 사람이 읽을 한 줄, 아니면 null.
 * main 에 들어온 것은 저마다 배포되기로 한 때가 있다(근무 시간이면 그날 저녁, 「급함」이면 바로).
 *  1) 그때가 오래 지난 것들: 운영 커밋부터 그 가운데 마지막 것까지 바뀐 파일에 배포 대상이 있으면 뒤처진 것이다.
 *     커밋마다 묻지 않고 한 번에 견주므로, 문서만 바꾼 합침이 아무리 많이 쌓여도 그 뒤의 것을 놓치지 않는다.
 *  2) 저녁을 기다리는 것들: 그 가운데 「급함」이 있으면 합친 때부터 잰다(뒤에 합친 급하지 않은 것이 가리지 않게).
 */
export async function deployLag(cmp: Compare, appCommit: string, now: Date, detail: Detail): Promise<string | null> {
  // behind: 운영이 main 보다 앞섬(main 이 아닌 가지를 손으로 배포한 때). identical: 같음
  if (cmp.status !== "ahead" && cmp.status !== "diverged") return null;
  const all = cmp.files ?? [];
  if (!touches(all)) return null; // 배포 대상이 아닌 파일만 바뀜(배포가 돌지 않는 게 맞다)
  const late = (t: number) => Math.floor((now.getTime() - t) / 60_000);
  const list = mainline(cmp).map((c) => {
    const at = Date.parse(c.commit.committer?.date ?? "");
    return { sha: c.sha, at, due: Number.isNaN(at) ? NaN : deployDueAt(new Date(at)).getTime() };
  });
  let min = 0;
  const last = list.filter((c) => late(c.due) >= DEPLOY_LAG_MIN).at(-1);
  if (last && touches(last === list.at(-1) ? all : await detail.until(last.sha))) min = late(last.due);
  if (!min) {
    const waiting = list.filter((c) => c.due !== c.at && late(c.at) >= DEPLOY_LAG_MIN && !(late(c.due) >= DEPLOY_LAG_MIN));
    const urgent = waiting.length ? await detail.urgent() : new Map<string, number>();
    for (const c of waiting.filter((w) => urgent.has(w.sha)))
      if (touches(await detail.files(urgent.get(c.sha)!), PR_FILES)) {
        min = late(c.at);
        break;
      }
  }
  if (!min) return null;
  const how = cmp.status === "diverged" ? "main 에 없는 커밋으로 배포돼 있고" : `main 에 커밋 ${cmp.ahead_by ?? "?"}개가 더 들어왔는데`;
  return `운영 버전(${appCommit.slice(0, 7)})이 main 보다 뒤처짐: ${how} 배포될 때(근무 시간에 합친 것은 그날 저녁, 「${URGENT_LABEL}」은 바로)부터 적어도 ${min}분이 지나도록 배포되지 않았습니다(바뀐 배포 대상 파일 ${all.filter(deployable).length}개). ` +
    "GitHub Actions 「새 인트라넷 검사·운영 배포」가 돌았는지 보세요(docs/operations.md 「운영 버전이 main보다 뒤처졌을 때」)";
}
