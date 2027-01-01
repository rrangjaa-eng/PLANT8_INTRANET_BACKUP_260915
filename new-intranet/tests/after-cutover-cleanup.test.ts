/**
 * 전환 뒤 걷어낼 코드 목록(docs/after-cutover-cleanup.md)이 실제 코드와 같은지 본다.
 * 손으로 적은 목록이라 새 전환용 파일이 빠졌다. 파일마다 표시를 다는 대신 누가 누구를 부르는지로 본다: 표시는 다는 것을 잊을 수 있다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const DOC = fs.readFileSync("docs/after-cutover-cleanup.md", "utf8");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]));
const ALL = [...walk("src"), ...walk("scripts"), ...walk("deploy"), "Dockerfile", "next.config.ts"];
const CODE = ALL.filter((f) => /\.(ts|tsx|cjs)$/.test(f));

const section = (name: string) => { const from = DOC.indexOf(`\n## ${name}`); expect(from, name).toBeGreaterThan(0); return DOC.slice(from + 1, DOC.indexOf("\n## ", from + 5)); };
/** 표의 한 칸(n번째)에 쉼표로 적은 파일 */
const cells = (text: string, n: number) => text.split("\n").filter((l) => l.startsWith("| ")).slice(1).flatMap((l) => l.split("|")[n].split(", ")).map((x) => x.trim()).filter((x) => /^(src|scripts|deploy)\/|^Dockerfile$/.test(x));
const gone = cells(section("걷어낼 것"), 2), fix = cells(section("고칠 곳"), 1);
const kept = section("남길 것").split("\n").filter((l) => l.startsWith("- 운영 스크립트: ")).flatMap((l) => l.slice(10).split(", ")).map((x) => x.trim());
const isGone = (f: string) => gone.some((g) => (g.endsWith("/") ? f.startsWith(g) : f === g));

const importsOf = (f: string) =>
  [...fs.readFileSync(f, "utf8").matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["']([^"'\n]+)["']/g)].flatMap(([, s]) => {
    const base = s.startsWith("@/") ? `src/${s.slice(2)}` : s.startsWith(".") ? path.posix.join(path.posix.dirname(f), s) : "";
    return [base, `${base}.ts`, `${base}.tsx`].filter((x) => CODE.includes(x));
  });
const uses = new Map(CODE.map((f) => [f, importsOf(f)]));
/** cutover.ts 는 저장 막기만 남는다: 그 밖의 것을 부르는 파일은 고쳐야 한다 */
const CUT = "src/lib/cutover.ts";
const takesMore = (f: string) => [...fs.readFileSync(f, "utf8").matchAll(/import (?:type )?\{([^}]*)\} from "[^"]*\/cutover"/g)].some((m) => m[1].split(",").some((x) => x.trim() && x.trim() !== "savesBlocked"));

describe("전환 뒤 걷어낼 코드 목록", () => {
  it("적힌 파일이 모두 있고, 한 파일이 두 곳에 적히지 않았다", () => {
    expect(gone.length).toBeGreaterThan(20);
    expect([...gone, ...fix, ...kept].filter((f) => !(f.endsWith("/") ? ALL.some((x) => x.startsWith(f)) : ALL.includes(f)))).toEqual([]);
    expect([...fix, ...kept].filter(isGone)).toEqual([]);
    expect([...gone, ...fix, ...kept].filter((f, i, a) => a.indexOf(f) !== i)).toEqual([]);
  });
  it("걷어낼 파일만 부르는 파일은 함께 걷어낸다", () => {
    const usedBy = (f: string) => CODE.filter((g) => uses.get(g)!.includes(f));
    expect(CODE.filter((f) => !isGone(f) && usedBy(f).length > 0 && usedBy(f).every(isGone))).toEqual([]);
  });
  it("남는 파일이 걷어낼 것을 부르면 「고칠 곳」에 적혀 있다", () => {
    const calls = CODE.filter((f) => !isGone(f) && (uses.get(f)!.some(isGone) || (uses.get(f)!.includes(CUT) && takesMore(f))));
    // 글을 정하는 siteNotesText·묶는 Dockerfile·setup-gcp.sh 는 부르는 관계가 아니어도 고칠 것이 있다
    const byHand = fix.filter((f) => !CODE.includes(f));
    expect(fix.filter((f) => !byHand.includes(f)).sort()).toEqual(calls.sort());
  });
  it("scripts/·deploy/ 의 파일은 모두 걷어낼지, 고칠지, 남길지 정해져 있다", () => {
    expect(ALL.filter((f) => /^(scripts|deploy)\//.test(f) && !isGone(f) && !fix.includes(f) && !kept.includes(f))).toEqual([]);
  });
});
