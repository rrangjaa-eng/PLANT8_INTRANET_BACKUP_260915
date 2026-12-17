/**
 * 배포 설정 한 곳(G4-15·K4-01·K4-02·K4-05). 프로젝트·지역·서비스·계정·비밀 이름은 deploy/config.env 에만 적는다.
 *  - gcloud 를 부르는 deploy/*.sh 는 모두 deploy/common.sh 를 읽는다(넘긴 프로젝트 ID 대조·버킷 이름을 함께 쓰게).
 *  - config.env 의 값이 Cloud Shell 스크립트·워크플로·README 실행 예시에 글자로 나오지 않는다(한쪽만 바꾸면 어긋나므로).
 * 옛 EC2 에서 도는 스크립트(gcloud 를 부르지 않음)는 예전 인트라넷 DB 이름을 찾으므로 보지 않는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
const noComments = (s: string) => s.split("\n").map((l) => (l.trimStart().startsWith("#") ? "" : l)).join("\n");
const cfg = read("deploy/config.env")
  .split("\n")
  .filter((l) => /^[A-Z0-9_]+=/.test(l))
  .map((l) => l.split("=") as [string, string]);
// 너무 흔한 낱말(github·intranet)은 문장 속 낱말과 가릴 수 없어 뺀다. 그 둘도 쓰는 곳은 config.env 에서 읽는다
// 짧은 숫자(백업 보관 개수 30 등)는 시간 제한·재시도 횟수 같은 다른 숫자와 가릴 수 없어 뺀다(프로젝트 번호처럼 긴 숫자는 본다)
const values = cfg.map(([, v]) => v).filter((v) => !["github", "intranet"].includes(v) && !/^\d{1,5}$/.test(v));
const shells = fs.readdirSync(path.join(root, "deploy")).filter((f) => f.endsWith(".sh") && f !== "common.sh");
const cloudShell = shells.filter((f) => /\bgcloud\b/.test(noComments(read(`deploy/${f}`))));

describe("배포 설정 한 곳", () => {
  it("gcloud 를 부르는 deploy 스크립트는 모두 common.sh 를 읽는다", () => {
    expect(cloudShell.length).toBeGreaterThan(5);
    expect(cloudShell.filter((f) => !/^\. "\$\(dirname "\$0"\)\/common\.sh"$/m.test(read(`deploy/${f}`)))).toEqual([]);
  });
  it("config.env 의 값을 스크립트·워크플로·README 실행 예시에 글자로 적지 않는다", () => {
    const readme = read("README.md");
    const examples = [...readme.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((m) => m[1]).concat([...readme.matchAll(/`((?:gcloud|bash|cd) [^`]*)`/g)].map((m) => m[1]));
    const sources: [string, string][] = [
      ...cloudShell.map((f) => [`deploy/${f}`, noComments(read(`deploy/${f}`))] as [string, string]),
      ["deploy-intranet.yml", noComments(fs.readFileSync(path.join(root, "..", ".github", "workflows", "deploy-intranet.yml"), "utf8"))],
      ["README 실행 예시", examples.join("\n")],
    ];
    const hits: string[] = [];
    for (const [name, text] of sources)
      for (const v of values) if (new RegExp(`(?<![\\w/.-])${v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(text)) hits.push(`${name}: ${v}`);
    expect(hits).toEqual([]);
  });
  it("계정 주소를 이름 글자로 만들지 않는다(…@<프로젝트>.iam.gserviceaccount.com 은 common.sh 의 sa_email 하나)", () => {
    const hits = cloudShell.filter((f) => /[a-z][\w-]*@\$\{?PROJECT_ID\}?\.iam\.gserviceaccount\.com/.test(noComments(read(`deploy/${f}`))));
    expect(hits).toEqual([]);
  });
  it("config.env 에 common.sh 가 읽는 값이 다 있다", () => {
    const need = [...read("deploy/common.sh").matchAll(/for _k in ([A-Z0-9_ ]+); do/g)][0][1].trim().split(/\s+/);
    const have = new Set(cfg.map(([k]) => k));
    expect(need.filter((k) => !have.has(k))).toEqual([]);
  });
});
