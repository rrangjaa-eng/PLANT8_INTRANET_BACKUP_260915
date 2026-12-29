/**
 * 첨부 파일 전용 버킷의 배포 설정(deploy/config.env FILE_*, common.sh, setup-files.sh, 워크플로).
 *  - DB 덤프가 있는 가져오기 버킷과 다른 버킷이고, 웹이 그 이름을 FILE_BUCKET 으로 받는다
 *  - 설치가 공개 차단·보관 기간·버킷 단위 권한을 넣고, 배포는 새 버전을 올리기 전에 그 설정을 확인한다
 *  - 버킷이 지우는 날수는 앱이 스스로 지우는 7년보다 뒤다
 *  - 첨부 파일·업체 계좌가 든 로컬 폴더는 저장소·이미지·소스 올리기에 들어가지 않는다
 * 가짜 gcloud·curl 을 PATH 앞에 두고 돌린다(실제 Google Cloud 에 닿지 않는다).
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { FILE_KEEP_YEARS, RESTORE_DAYS } from "@/lib/fileKinds";
import { BUCKET, BUCKET_DAYS as DAYS, BUCKET_GRANTS as granted, BUCKET_OK as good, BUCKET_SOFT as SOFT, deployFn, sa } from "./opsFakes";

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
const cfg = (k: string) => new RegExp(`^${k}=(\\S+)$`, "m").exec(read("deploy/config.env"))![1];
const PROJECT = cfg("PROJECT_ID");
/** 버킷이 이미 있는지(exists)·남이 그 이름을 쓰는지(taken)·없는 계정(noAccount)·버킷 권한(policy)을 정해 스크립트를 돌린다. 부른 gcloud 인자와 보관 규칙 파일 내용은 calls 에 */
function run(script: string, opt: { json?: unknown; exists?: boolean; noAccount?: string; taken?: boolean; listFails?: boolean; policy?: { role: string; members: string[] }[] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "filebucket-"));
  const f = (n: string) => path.join(dir, n);
  if (opt.exists) fs.writeFileSync(f("made"), "");
  fs.writeFileSync(f("json"), opt.json === undefined ? "" : JSON.stringify(opt.json));
  fs.writeFileSync(f("policy"), JSON.stringify({ bindings: opt.policy ?? granted }));
  fs.writeFileSync(f("gcloud"), `#!/usr/bin/env bash
echo "$*" >> "${f("log")}"
for a in "$@"; do case "$a" in --lifecycle-file=*) cat "\${a#*=}" >> "${f("log")}";; esac; done
case "$*" in
  *"service-accounts describe ${opt.noAccount ?? "-"}@"*) echo "NOT_FOUND: Unknown service account" >&2; exit 1;;
  *"buckets list"*) ${opt.listFails ? 'echo "ERROR: network" >&2; exit 1' : `echo "${PROJECT}-other"; [ ! -e "${f("made")}" ] || echo "${BUCKET}"`};;
  *"buckets describe"*) ${opt.taken ? `echo "ERROR: (gcloud.storage.buckets.describe) HTTPError 403: caller does not have storage.buckets.get access to the Google Cloud Storage bucket. Permission 'storage.buckets.get' denied on resource (or it may not exist)." >&2; exit 1;` : ""} [ -e "${f("made")}" ] || { echo "ERROR: (gcloud.storage.buckets.describe) gs://${BUCKET} not found: 404." >&2; exit 1; };;
  *"buckets create"*) touch "${f("made")}";;
  *"get-iam-policy"*) cat "${f("policy")}";;
  *"print-access-token"*) echo t;;
esac
`, { mode: 0o755 });
  fs.writeFileSync(f("curl"), `#!/usr/bin/env bash\n[ -s "${f("json")}" ] || { echo "curl: (22) 404" >&2; exit 22; }\ncat "${f("json")}"\n`, { mode: 0o755 });
  const r = spawnSync("bash", ["-c", script], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, PROJECT_ID: "" }, encoding: "utf8" });
  expect(r.stderr, "없는 명령·함수를 부름").not.toContain("command not found");
  return { ...r, calls: fs.existsSync(f("log")) ? fs.readFileSync(f("log"), "utf8") : "" };
}
const withCommon = (body: string) => `set -euo pipefail; . "${path.join(root, "deploy/common.sh")}"; ${body}`;
const setup = `bash "${path.join(root, "deploy/setup-files.sh")}" ${PROJECT}`;

describe("첨부 파일 버킷 이름·날수", () => {
  it("DB 덤프가 있는 가져오기 버킷과 다르고, 웹 배포가 FILE_BUCKET 으로 넘긴다", () => {
    const r = deployFn('lock_take deploy && deploy_service --image=x && echo "$BUCKET_NAME $FILE_BUCKET"');
    expect(r.status, r.stderr).toBe(0);
    const [migrate, files] = r.stdout.trim().split("\n").at(-1)!.split(" ");
    expect(files).toBe(BUCKET);
    expect(files).not.toBe(migrate);
    expect(r.calls).toMatch(new RegExp(`run deploy .*--update-env-vars=\\S*\\bFILE_BUCKET=${BUCKET}(,|\\s)`));
  });
  it("버킷은 앱의 보관 연수(윤일 포함)가 지난 뒤에만 지운다", () => {
    expect(DAYS).toBeGreaterThanOrEqual(FILE_KEEP_YEARS * 365 + Math.ceil(FILE_KEEP_YEARS / 4));
  });
  it("앱이 지운 증빙의 기록을 남겨 두는 날수(RESTORE_DAYS)와 버킷에서 되살릴 수 있는 날수가 같다", () => {
    expect(RESTORE_DAYS).toBe(SOFT);
  });
});

describe("웹 계정 권한 확인 표시", () => {
  it("버킷을 준비하는 두 설치 스크립트가 모두 배포 확인보다 먼저 붙인다", () => {
    for (const f of ["deploy/setup-files.sh", "deploy/setup-gcp.sh"]) {
      const at = (w: string) => read(f).search(new RegExp(`^\\s*${w}$`, "m"));
      expect([f, at("file_bucket_protect") > 0, at("file_bucket_web_ok") > at("file_bucket_protect"), at("check_file_bucket") > at("file_bucket_web_ok")]).toEqual([f, true, true, true]);
    }
  });
});

describe("setup-files.sh", () => {
  it("버킷이 없으면 공개 차단으로 만들고, 보관 규칙과 버킷 단위 권한을 넣는다", () => {
    const r = run(setup, { json: good });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const create = r.calls.split("\n").find((l) => l.includes("buckets create"))!;
    for (const o of [`gs://${BUCKET}`, `--location=${cfg("REGION")}`, "--uniform-bucket-level-access", "--public-access-prevention", `--soft-delete-duration=${SOFT}d`]) expect(create).toContain(o);
    const update = r.calls.split("\n").find((l) => l.includes("buckets update"))!;
    expect(update).toMatch(/--uniform-bucket-level-access --public-access-prevention .*--lifecycle-file=/);
    expect(r.calls.replace(/\s/g, "")).toContain(`{"rule":[{"action":{"type":"Delete"},"condition":{"age":${DAYS}}}]}`);
    const grants = r.calls.split("\n").filter((l) => l.includes("add-iam-policy-binding"));
    expect(grants).toHaveLength(2);
    expect(grants[0]).toContain(`storage buckets add-iam-policy-binding gs://${BUCKET} --member=${sa("WEB_SA_NAME")} --role=roles/storage.objectUser `);
    expect(grants[1]).toContain(`storage buckets add-iam-policy-binding gs://${BUCKET} --member=${sa("DEPLOY_SA_NAME")} --role=roles/storage.legacyBucketReader `);
    expect(r.stdout).toContain("완료");
    expect(r.stdout).toContain("자동 배포 계정: 버킷 설정·파일 이름 보기만 줌");
    // 배포가 보는 표시는 웹 계정의 권한을 확인한 뒤에만 붙인다
    const at = (s: string) => r.calls.indexOf(s);
    expect(at("get-iam-policy")).toBeGreaterThan(at("add-iam-policy-binding"));
    expect(at("--update-labels=web-access=checked")).toBeGreaterThan(at("get-iam-policy"));
  });
  it("이미 있으면 다시 만들지 않고 같은 값으로 맞춘다", () => {
    const r = run(setup, { json: good, exists: true });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.calls).not.toContain("buckets create");
    expect(r.calls).toContain("buckets update");
  });
  it("같은 이름의 버킷이 남의 것이면(우리 목록에 없고 조회는 403) 아무것도 건드리지 않고 이름이 겹쳤다고 알린다", () => {
    const r = run(setup, { json: good, taken: true });
    expect(r.status).toBe(1);
    expect(r.calls).not.toMatch(/buckets (create|update)|add-iam-policy-binding/);
    expect(r.stderr).toContain("다른 프로젝트가 쓰고 있습니다");
    expect(r.stderr).toContain("FILE_BUCKET_SUFFIX");
  });
  it("버킷 목록을 읽지 못하면 없다고 보지 않고 멈춘다", () => {
    const r = run(setup, { json: good, listFails: true });
    expect(r.status).toBe(1);
    expect(r.calls).not.toMatch(/buckets (create|update)|add-iam-policy-binding/);
    expect(r.stderr).toContain("목록을 읽지 못했습니다");
  });
  it("웹 전용 계정 권한이 들어가지 않았으면 완료라고 하지 않는다", () => {
    const r = run(setup, { json: good, policy: granted.slice(1) });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain("웹 전용 계정에 파일 권한이 들어가지 않았습니다");
    expect(r.stdout).not.toContain("완료:");
    expect(r.calls).not.toContain("--update-labels"); // 표시가 없으니 자동 배포도 멈춘다
  });
  it("그 밖에 파일에 닿는 사람·계정을 쉬운 말로 보여 주기만 하고 빼지 않는다", () => {
    const more = [...granted, { role: "roles/storage.legacyObjectReader", members: [`projectViewer:${PROJECT}`] }, { role: "roles/storage.legacyBucketOwner", members: [`projectOwner:${PROJECT}`, `projectEditor:${PROJECT}`] }, { role: "roles/storage.objectViewer", members: ["group:someone"] }];
    const r = run(setup, { json: good, policy: more });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const shown = r.stdout.split("\n").filter((l) => l.startsWith("  - ")).map((l) => l.slice(4)).sort();
    expect(shown).toEqual(["group:someone", "프로젝트 뷰어(보기 권한) 모두", "프로젝트 소유자 모두", "프로젝트 편집자 모두"].sort());
    expect(r.calls).not.toContain("remove-iam-policy-binding");
    expect(run(setup, { json: good }).stdout).toContain("다른 사람·계정은 없습니다");
  });
  it("웹 전용 계정이 없으면 만들지 않고 무엇을 할지 한국어로 말한다", () => {
    const r = run(setup, { json: good, noAccount: cfg("WEB_SA_NAME") });
    expect(r.status).toBe(1);
    expect(r.calls).not.toContain("buckets create");
    expect(r.stdout).toContain("setup-safety.sh");
    expect(r.stdout).toContain("같은 명령을 한 번 더");
  });
});

describe("배포 전 첨부 파일 버킷 확인", () => {
  const check = (json?: unknown) => run(withCommon("check_file_bucket"), { json });
  it("다 갖춰졌으면 통과", () => {
    const r = check(good);
    expect(r.status, r.stderr).toBe(0);
  });
  it.each([
    ["버킷이 없거나 볼 수 없음", undefined, "없거나 설정을 볼 권한이 없음"],
    ["빈 답", {}, "공개 차단이 꺼져 있음"],
    ["남의 버킷", { ...good, projectNumber: "1" }, "우리 프로젝트 것이 아님"],
    ["공개 차단 꺼짐", { ...good, iamConfiguration: { ...good.iamConfiguration, publicAccessPrevention: "inherited" } }, "공개 차단이 꺼져 있음"],
    ["버킷 단위 권한 꺼짐", { ...good, iamConfiguration: { ...good.iamConfiguration, uniformBucketLevelAccess: { enabled: false } } }, "버킷 단위로만 주는 설정"],
    ["보관 규칙 없음", { ...good, lifecycle: undefined }, "보관 기간 규칙"],
    ["더 일찍 지우는 규칙이 섞임", { ...good, lifecycle: { rule: [...good.lifecycle.rule, { action: { type: "Delete" }, condition: { age: 30 } }] } }, "보관 기간 규칙"],
    ["웹 계정 권한을 확인하지 않음(설치가 도중에 멈춤)", { ...good, labels: undefined }, "웹 전용 계정"],
    ["소프트 삭제가 짧음", { ...good, softDeletePolicy: { retentionDurationSeconds: "604800" } }, "되살릴 수 있는 기간"],
  ])("%s: 멈추고 설치 명령을 안내한다", (_name, json, why) => {
    const r = check(json);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(why);
    expect(r.stderr).toContain(`bash deploy/setup-files.sh ${PROJECT}`);
  });
  it("자동 배포도 손 배포도 새 버전을 올리기 전에 확인한다", () => {
    for (const [f, deploy] of [["../.github/workflows/deploy-intranet.yml", "deploy_service --image"], ["deploy/setup-gcp.sh", "deploy_service --source"]]) {
      const at = read(f).search(/^\s*check_file_bucket$/m);
      expect(at, f).toBeGreaterThan(0);
      expect(at, f).toBeLessThan(read(f).indexOf(deploy));
    }
  });
  it("자동 배포 계정을 나중에 만들어도 버킷 설정 보기 권한을 받는다", () => {
    expect(read("deploy/setup-github-deploy.sh")).toMatch(/^\s*file_bucket_deploy_read$/m);
  });
});

describe("저장소·이미지·소스 올리기에서 빼는 폴더", () => {
  // 손 배포(--source)는 .gcloudignore, 이미지는 .dockerignore, 저장소는 .gitignore 를 본다. 한 곳만 빠져도 새어 나간다
  it.each([".gitignore", ".dockerignore", ".gcloudignore"])("%s 에 첨부 파일·업체 계좌 자료·비밀 파일이 있다", (f) => {
    const list = read(f).split("\n").map((l) => l.trim().replace(/^\/|\/$/g, ""));
    expect([".files", "deploy/cafe24", ".env", ".env.local"].filter((x) => !list.includes(x))).toEqual([]);
  });
});
