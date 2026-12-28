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
  total_commits?: number;
  commits?: { sha: string; parents?: { sha: string }[]; commit: { committer?: { date?: string } | null } }[];
  files?: ChangedFile[];
};

const inPaths = (f: string) => DEPLOY_PATHS.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p));
/** 배포 폴더 밖으로 옮긴 것도 배포할 코드에서 빠진 것이라 배포 대상이다(워크플로 paths 도 옛 자리를 본다) */
const deployable = (f: ChangedFile) => inPaths(f.filename) || (!!f.previous_filename && inPaths(f.previous_filename));

/** GitHub 견주기는 파일을 이만큼까지만 알려 준다. 꽉 찼으면 빠진 파일이 있을 수 있다 */
export const FILES_MAX = 300;

/**
 * GitHub 에 더 묻는 길. until: 운영 커밋부터 그 커밋까지 바뀐 파일(견주기 한 번), urgent: since(유닉스 밀리초) 뒤에 「급함」 표시를 붙여 합친 커밋 → PR 번호,
 * files: 그 PR 이 바꾼 파일 모두. 합친 커밋 하나만 물으면 커밋을 그대로 옮겨 합친 때(rebase) 마지막 커밋의 파일만 나온다
 */
export type Detail = { until: (sha: string) => Promise<ChangedFile[]>; urgent: (since: number) => Promise<Map<string, number>>; files: (pr: number) => Promise<ChangedFile[]> };

export type MergedPull = { number: number; merge_commit_sha?: string | null; merged_at?: string | null; updated_at?: string; labels?: { name: string }[] };
export type LabelEvent = { event: string; created_at: string; label?: { name: string }; issue?: { number: number } | null };
/**
 * 합칠 때 「급함」 표시가 있던 PR(합친 커밋 → PR 번호). 배포는 합친 때의 표시로 정해졌으므로 지금 표시로 보지 않는다:
 * 합친 뒤 이 표시를 처음 건드린 일이 「뗌」이면 합칠 때 있었고, 「붙임」이면 없었다. 건드린 일이 없으면 지금 그대로다
 */
export function urgentAtMerge(pulls: MergedPull[], events: LabelEvent[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const p of pulls) {
    if (!p.merged_at || !p.merge_commit_sha) continue;
    const at = Date.parse(p.merged_at);
    const first = events
      .filter((e) => (e.event === "labeled" || e.event === "unlabeled") && e.label?.name === URGENT_LABEL && e.issue?.number === p.number && Date.parse(e.created_at) > at)
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0];
    if (first ? first.event === "unlabeled" : p.labels?.some((l) => l.name === URGENT_LABEL)) out.set(p.merge_commit_sha, p.number);
  }
  return out;
}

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
 *  1) 그때가 오래 지난 것들: 운영 커밋부터 그 가운데 마지막 것까지 바뀐 배포 대상이 있으면 뒤처진 것이다.
 *     커밋마다 묻지 않고 한 번에 견주므로, 문서만 바꾼 합침이 아무리 많이 쌓여도 그 뒤의 것을 놓치지 않는다.
 *  2) 저녁을 기다리는 것들: 그 가운데 「급함」이 있으면 합친 때부터 잰다(뒤에 합친 급하지 않은 것이 가리지 않게).
 * 어느 쪽이든 지금 main 과 운영이 그 파일에서 정말 다를 때만이다: 바꿨다가 원래대로 돌린 것은 배포할 것이 남아 있지 않다.
 * 파일 목록이 꽉 차 배포 대상이 있는지 알 수 없으면 뒤처졌다고 하지 않고 「확인하지 못함」으로 알린다.
 */
export async function deployLag(cmp: Compare, appCommit: string, now: Date, detail: Detail): Promise<string | null> {
  // behind: 운영이 main 보다 앞섬(main 이 아닌 가지를 손으로 배포한 때). identical: 같음
  if (cmp.status !== "ahead" && cmp.status !== "diverged") return null;
  const all = cmp.files ?? [];
  const cut = all.length >= FILES_MAX;
  const names = (f: ChangedFile) => [f.filename, ...(f.previous_filename ? [f.previous_filename] : [])];
  const left = new Set(all.filter(deployable).flatMap(names));
  if (!left.size && !cut) return null; // 배포 대상이 아닌 파일만 바뀜(배포가 돌지 않는 게 맞다)
  /** 이 파일들 가운데 아직 배포되지 않은 배포 대상이 있나. 목록이 잘려 모르면 null */
  const waits = (files: ChangedFile[], full: boolean) => {
    const mine = files.filter(deployable);
    if (mine.some((f) => names(f).some((n) => left.has(n)))) return true;
    return full || (cut && mine.length > 0) ? null : false;
  };
  const late = (t: number) => Math.floor((now.getTime() - t) / 60_000);
  const list = mainline(cmp).map((c) => {
    const at = Date.parse(c.commit.committer?.date ?? "");
    return { sha: c.sha, at, due: Number.isNaN(at) ? NaN : deployDueAt(new Date(at)).getTime() };
  });
  let min = 0;
  let sure: boolean | null = false;
  const last = list.filter((c) => late(c.due) >= DEPLOY_LAG_MIN).at(-1);
  if (last) {
    const files = last === list.at(-1) ? all : await detail.until(last.sha);
    sure = waits(files, files.length >= FILES_MAX);
    if (sure !== false) min = late(last.due);
  }
  if (sure !== true) {
    const waiting = list.filter((c) => c.due !== c.at && late(c.at) >= DEPLOY_LAG_MIN && !(late(c.due) >= DEPLOY_LAG_MIN));
    const urgent = waiting.length ? await detail.urgent(waiting[0].at) : new Map<string, number>();
    for (const c of waiting.filter((w) => urgent.has(w.sha))) {
      const w = waits(await detail.files(urgent.get(c.sha)!), false);
      if (w === false) continue;
      [min, sure] = [late(c.at), w];
      if (w) break;
    }
  }
  if (!min) return null;
  const see = "GitHub Actions 「새 인트라넷 검사·운영 배포」가 돌았는지 보세요(docs/operations.md 「운영 버전이 main보다 뒤처졌을 때」)";
  if (!sure) return `운영 버전(${appCommit.slice(0, 7)})이 main 보다 뒤처졌는지 확인하지 못함: 바뀐 파일이 ${FILES_MAX}개를 넘어 그 가운데 배포 대상이 있는지 GitHub 가 다 알려 주지 않습니다. ${see}`;
  const how = cmp.status === "diverged" ? "main 에 없는 커밋으로 배포돼 있고" : `main 에 커밋 ${cmp.ahead_by ?? "?"}개가 더 들어왔는데`;
  return `운영 버전(${appCommit.slice(0, 7)})이 main 보다 뒤처짐: ${how} 배포될 때(근무 시간에 합친 것은 그날 저녁, 「${URGENT_LABEL}」은 바로)부터 적어도 ${min}분이 지나도록 배포되지 않았습니다(바뀐 배포 대상 파일 ${all.filter(deployable).length}개${cut ? " 이상" : ""}). ${see}`;
}
