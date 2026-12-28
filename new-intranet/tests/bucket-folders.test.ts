/**
 * 버킷 폴더와 보관 규칙 한 곳(deploy/bucket-folders.json).
 *  - 배포 스크립트·가져오기 작업·업로드 서비스가 쓰는 버킷 폴더는 모두 목록에 있다(새 폴더를 쓰고 보관 규칙을 빠뜨리지 않게).
 *  - 버킷 보관 규칙(common.sh set_lifecycle, setup-sync.sh·restore-db.sh 가 부름)과 전환 한 달 뒤 정리(sync-job.ts)가 이 목록에서 나온다.
 * 예전에는 보관 규칙이 setup-sync.sh 에 글자로 있었고, 되살리기가 쓰는 restore/ 는 규칙이 없어 평문 비밀번호가 든 파일이 버킷에 남았다.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import folders from "../deploy/bucket-folders.json";

const root = process.cwd();
const read = (p: string) => fs.readFileSync(path.join(root, p), "utf8");
const prefixes = folders.folders.map((f) => f.prefix);
const top = (name: string) => `${name.split("/")[0]}/`;

describe("버킷 폴더 한 곳", () => {
  it("폴더마다 보관 방법이 정해져 있다(버킷이 지우는 날수, 아니면 누가 지우는지)", () => {
    for (const f of folders.folders) {
      expect(f.prefix, f.prefix).toMatch(/^[a-z0-9]+\/$/);
      if (f.days === null) expect((f as { kept?: string }).kept, f.prefix).toBeTruthy();
      else expect(f.days, f.prefix).toBeGreaterThan(0);
    }
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it("배포 스크립트가 쓰는 버킷 폴더는 모두 목록에 있다", () => {
    const used = new Set<string>();
    for (const f of fs.readdirSync(path.join(root, "deploy")).filter((f) => f.endsWith(".sh")))
      for (const m of read(`deploy/${f}`).matchAll(/\$\{?BUCKET\}?\/([a-z0-9]+)\//g)) used.add(`${m[1]}/`);
    expect(used.size).toBeGreaterThan(2);
    expect([...used].filter((p) => !prefixes.includes(p))).toEqual([]);
  });

  it("가져오기 작업·업로드 서비스가 쓰는 버킷 파일 이름의 폴더도 모두 목록에 있다", () => {
    const names = new Set<string>();
    for (const f of ["scripts/sync-job.ts", "scripts/sync-upload.ts", "scripts/cafe24.ts"])
      for (const m of read(f).replace(/^import .*$/gm, "").matchAll(/["`]((?:[a-z0-9]+)\/[^"`\s]*)["`]/g))
        if (!/^(https?:|gs:|[a-z]+:\/\/)/.test(m[1]) && !m[1].startsWith("../") && !/^(application|text)\//.test(m[1])) names.add(m[1]);
    const used = [...names].map(top);
    for (const need of ["sync/", "keep/", "state/", "cafe24/"]) expect(used).toContain(need);
    expect([...new Set(used)].filter((p) => !prefixes.includes(p))).toEqual([]);
  });

  it("버킷 보관 규칙은 이 목록에서 만든다(restore/ 도 일주일 뒤 지움)", () => {
    for (const f of ["deploy/setup-sync.sh", "deploy/restore-db.sh"]) expect(read(f)).toMatch(/^\s*set_lifecycle\b/m);
    // restore/ 파일을 만들기(gcloud sql export) 전에 맞춘다
    const rs = read("deploy/restore-db.sh");
    expect(rs.search(/^\s*set_lifecycle\b/m)).toBeLessThan(rs.indexOf('gcloud sql export sql "$CLONE"'));
    const sh = read("deploy/common.sh");
    const body = sh.slice(sh.indexOf("set_lifecycle() {"), sh.indexOf("\n}", sh.indexOf("set_lifecycle() {")));
    expect(body).toContain("bucket-folders.json");
    expect(body).not.toMatch(/matchesPrefix":\s*\["/); // 글자로 적은 폴더 없음
    const jq = body.match(/jq '([^']+)'/)?.[1];
    expect(jq).toBeTruthy();
    const out = JSON.parse(execFileSync("jq", [jq!, path.join(root, "deploy/bucket-folders.json")], { encoding: "utf8" }));
    const rules = Object.fromEntries(out.rule.map((r: { condition: { age: number; matchesPrefix: string[] } }) => [r.condition.matchesPrefix[0], r.condition.age]));
    expect(rules).toEqual(Object.fromEntries(folders.folders.filter((f) => f.days !== null).map((f) => [f.prefix, f.days])));
    expect(rules["restore/"]).toBe(7);
    expect(out.rule.every((r: { action: { type: string } }) => r.action.type === "Delete")).toBe(true);
  });

  it("전환 한 달 뒤 정리·가져오기 멈춤 안내는 목록의 close 로 지울 폴더를 정한다", () => {
    expect(read("scripts/sync-job.ts")).toMatch(/CLOSE_PREFIXES = bucketFolders\.folders\.filter\(\(f\) => f\.close\)/);
    expect(read("deploy/stop-sync.sh")).toMatch(/bucket-folders\.json/);
    const closed = folders.folders.filter((f) => f.close).map((f) => f.prefix);
    expect(closed).toEqual(expect.arrayContaining(["sync/", "keep/", "migrate/"]));
    expect(closed).not.toContain("cafe24/");
    // 정리한 사실은 버킷도 정리도 지우지 않는다(되살리기가 몇 번이든 다시 읽는다)
    expect(folders.folders.find((f) => f.prefix === "closings/")).toMatchObject({ days: null, close: false });
  });
});
