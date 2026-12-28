/**
 * 운영 버전이 main 보다 뒤처졌는지(배포가 돌지 않은 것을 알아채기).
 * main 에 합치면 GitHub Actions 가 운영에 배포한다(.github/workflows/deploy-intranet.yml). Actions 가 결제 문제·지연으로 시작하지 않거나
 * 도중에 멈추면 운영은 옛 버전 그대로인데 화면으로는 알 수 없다. 가져오기 작업이 한 시간에 한 번 GitHub 에 「운영 커밋(APP_COMMIT) 뒤로
 * main 에 들어온 것」을 묻고, 배포 대상 파일이 바뀐 채 오래 지났으면 경고로 남긴다(「[sync] 경고:」 → deploy/alerts/sync-warning.json).
 * 배포 대상 파일 목록은 워크플로의 paths 와 같아야 한다(tests/deploy-lag.test.ts 가 본다).
 * 평일 근무 시간에 합친 것은 그날 근무가 끝난 뒤에 배포하기로 했으므로(src/lib/deployWindow.ts) 그 배포 예정 시각부터 잰다.
 */
import { deployDueAt } from "./deployWindow";
export const DEPLOY_PATHS = ["new-intranet/", ".github/workflows/deploy-intranet.yml"] as const;
/** 합친 뒤 이만큼 지나도 운영이 옛 버전이면 경고. GitHub 가 늦게 시작하는 때(10~30분)와 배포 시간(15분 안팎)을 넉넉히 넘긴다 */
export const DEPLOY_LAG_MIN = 90;

/** GitHub compare API(GET /repos/{repo}/compare/{운영 커밋}...main) 답 가운데 쓰는 것 */
export type Compare = {
  status: "ahead" | "behind" | "identical" | "diverged" | string;
  ahead_by?: number;
  commits?: { sha: string; commit: { committer?: { date?: string } | null } }[];
  files?: { filename: string }[];
};

const deployable = (f: string) => DEPLOY_PATHS.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p));

/** 뒤처졌으면 사람이 읽을 한 줄, 아니면 null */
export function deployLag(cmp: Compare, appCommit: string, now: Date): string | null {
  // behind: 운영이 main 보다 앞섬(main 이 아닌 가지를 손으로 배포한 때). identical: 같음
  if (cmp.status !== "ahead" && cmp.status !== "diverged") return null;
  const files = (cmp.files ?? []).map((f) => f.filename).filter(deployable);
  if (!files.length) return null; // 배포 대상이 아닌 파일만 바뀜(배포가 돌지 않는 게 맞다)
  const dates = (cmp.commits ?? []).map((c) => Date.parse(c.commit.committer?.date ?? "")).filter((t) => !Number.isNaN(t));
  if (!dates.length) return null;
  // 가장 최근에 main 에 들어온 것이 배포되기로 한 때부터 잰다: 합친 직후 배포가 도는 동안·근무 시간이라 저녁으로 미룬 동안은 경고하지 않는다
  const min = Math.floor((now.getTime() - deployDueAt(new Date(Math.max(...dates))).getTime()) / 60_000);
  if (min < DEPLOY_LAG_MIN) return null;
  const how = cmp.status === "diverged" ? "main 에 없는 커밋으로 배포돼 있고" : `main 에 커밋 ${cmp.ahead_by ?? "?"}개가 더 들어왔는데`;
  return `운영 버전(${appCommit.slice(0, 7)})이 main 보다 뒤처짐: ${how} 배포될 때(근무 시간에 합친 것은 그날 저녁)부터 ${min}분이 지나도록 배포되지 않았습니다(바뀐 배포 대상 파일 ${files.length}개). ` +
    "GitHub Actions 「새 인트라넷 검사·운영 배포」가 돌았는지 보세요(docs/operations.md 「운영 버전이 main보다 뒤처졌을 때」)";
}
