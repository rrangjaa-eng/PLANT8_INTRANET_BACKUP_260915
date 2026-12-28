/**
 * 운영 버전이 main 보다 뒤처졌는지(배포가 돌지 않은 것을 알아채기).
 * main 에 합치면 GitHub Actions 가 운영에 배포한다(.github/workflows/deploy-intranet.yml). Actions 가 결제 문제·지연으로 시작하지 않거나
 * 도중에 멈추면 운영은 옛 버전 그대로인데 화면으로는 알 수 없다. 가져오기 작업이 한 시간에 한 번 GitHub 에 「운영 커밋(APP_COMMIT) 뒤로
 * main 에 들어온 것」을 묻고, 배포 대상 파일이 바뀐 채 오래 지났으면 경고로 남긴다(「[sync] 경고:」 → deploy/alerts/sync-warning.json).
 * 배포 대상 파일 목록은 워크플로의 paths 와 같아야 한다(tests/deploy-lag.test.ts 가 본다).
 * 평일 근무 시간에 합친 것은 그날 근무가 끝난 뒤에 배포하기로 했으므로(src/lib/deployWindow.ts) 그 배포 예정 시각부터 잰다.
 */
import { URGENT_LABEL, deployDueAt } from "./deployWindow";
export const DEPLOY_PATHS = ["new-intranet/", ".github/workflows/deploy-intranet.yml"] as const;
/** 합친 뒤 이만큼 지나도 운영이 옛 버전이면 경고. GitHub 가 늦게 시작하는 때(10~30분)와 배포 시간(15분 안팎)을 넉넉히 넘긴다 */
export const DEPLOY_LAG_MIN = 90;

/** GitHub compare API(GET /repos/{repo}/compare/{운영 커밋}...main) 답 가운데 쓰는 것 */
export type Compare = {
  status: "ahead" | "behind" | "identical" | "diverged" | string;
  ahead_by?: number;
  commits?: { sha: string; parents?: { sha: string }[]; commit: { committer?: { date?: string } | null } }[];
  files?: { filename: string }[];
};

const deployable = (f: string) => DEPLOY_PATHS.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p));

/** 커밋 하나를 더 묻는 길(GitHub). files: 그 커밋(합침이면 합쳐 들어온 것)이 바꾼 파일, urgent: 그 PR 에 「급함」 표시가 있었나 */
export type Detail = { files: (sha: string) => Promise<string[]>; urgent: (sha: string) => Promise<boolean> };
/** 커밋마다 GitHub 에 묻는 수의 한도(로그인 없이 묻는 한도가 한 시간에 60번이다) */
export const LAG_COMMITS = 15;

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
 * main 에 들어온 것마다 배포되기로 한 때(근무 시간이면 그날 저녁, 「급함」이면 바로)를 따로 재고, 하나라도 지났으면 알린다.
 * 마지막에 들어온 것 하나로 재면, 배포에 실패한 급한 수정이 뒤에 합친 것 때문에 저녁까지 가려진다.
 */
export async function deployLag(cmp: Compare, appCommit: string, now: Date, detail: Detail): Promise<string | null> {
  // behind: 운영이 main 보다 앞섬(main 이 아닌 가지를 손으로 배포한 때). identical: 같음
  if (cmp.status !== "ahead" && cmp.status !== "diverged") return null;
  const files = (cmp.files ?? []).map((f) => f.filename).filter(deployable);
  if (!files.length) return null; // 배포 대상이 아닌 파일만 바뀜(배포가 돌지 않는 게 맞다)
  const late = (t: number) => Math.floor((now.getTime() - t) / 60_000);
  let min = 0;
  const list = mainline(cmp);
  // 한도보다 많이 밀렸으면 앞쪽(오래된 것)부터 본다. 그 안에 지난 것이 없으면 다음 시간에 다시 본다
  for (const c of list.slice(0, LAG_COMMITS)) {
    const at = Date.parse(c.commit.committer?.date ?? "");
    // 합친 직후 배포가 도는 동안은 묻지도 않는다
    if (Number.isNaN(at) || late(at) < DEPLOY_LAG_MIN) continue;
    if (!(await detail.files(c.sha)).some(deployable)) continue;
    const due = deployDueAt(new Date(at)).getTime();
    min = late(due !== at && late(due) < DEPLOY_LAG_MIN && (await detail.urgent(c.sha)) ? at : due);
    if (min >= DEPLOY_LAG_MIN) break;
  }
  if (min < DEPLOY_LAG_MIN) return null;
  const how = cmp.status === "diverged" ? "main 에 없는 커밋으로 배포돼 있고" : `main 에 커밋 ${cmp.ahead_by ?? "?"}개가 더 들어왔는데`;
  return `운영 버전(${appCommit.slice(0, 7)})이 main 보다 뒤처짐: ${how} 배포될 때(근무 시간에 합친 것은 그날 저녁, 「${URGENT_LABEL}」은 바로)부터 ${min}분이 지나도록 배포되지 않았습니다(바뀐 배포 대상 파일 ${files.length}개). ` +
    "GitHub Actions 「새 인트라넷 검사·운영 배포」가 돌았는지 보세요(docs/operations.md 「운영 버전이 main보다 뒤처졌을 때」)";
}
