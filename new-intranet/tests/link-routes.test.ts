/** 화면에 적은 안쪽 주소가 실제로 있는 화면인가. 캘린더의 행사가 없는 주소(/projects/번호)로 이어져 「존재하지 않는 주소입니다」가 나왔다(2026-12-31) */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../src"), APP = path.join(SRC, "app");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

/** 있는 주소의 모양: /projects/[id]/edit → ["projects", null, "edit"]. null 은 아무 값이나 */
const routes = walk(APP).filter((f) => /[\\/](page\.tsx|route\.ts)$/.test(f))
  .map((f) => path.relative(APP, path.dirname(f)).split(path.sep).filter((s) => s && !/^\(.*\)$/.test(s)).map((s) => (s.startsWith("[") ? null : s)));
const tops = new Set(routes.map((r) => r[0]).filter(Boolean));
/** 주소의 한 도막이 ${…} 면 값(null)이다. 도막 끝에 붙은 ${qs(…)} 같은 물음표 뒤 조건은 뺀다 */
const HOLE = "\u0000";
const partsOf = (url: string) => url.split(/[?#]/)[0].split("/").slice(1).map((s) => (/^\u0000+$/.test(s) ? null : s.replaceAll(HOLE, ""))).filter((s) => s !== "");
const exists = (url: string) => {
  const p = partsOf(url);
  return routes.some((r) => r.length === p.length && r.every((s, i) => s === null || s === p[i]));
};
/** 글 안의 ${…} 를 구멍 하나로. 안에 든 괄호·따옴표까지 짝을 맞춘다 */
function holes(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "$" || s[i + 1] !== "{") { out += s[i]; continue; }
    let deep = 0;
    for (i++; i < s.length; i++) if (s[i] === "{") deep++; else if (s[i] === "}" && --deep === 0) break;
    out += HOLE;
  }
  return out;
}

describe("안쪽 주소", () => {
  it("없는 주소를 알아본다", () => {
    expect(exists(`/projects/${HOLE}/lines`)).toBe(true);
    expect(exists(`/projects/${HOLE}`)).toBe(false);
    expect(exists("/projects")).toBe(true);
    expect(exists(`/projects/${HOLE}${HOLE}`)).toBe(false); // 번호 뒤에 붙은 조건까지 구멍이어도 값 한 도막이다
  });
  it("화면·저장 동작에 적은 주소는 모두 실제로 있다", () => {
    const bad: string[] = [];
    let seen = 0;
    for (const f of walk(SRC).filter((x) => /\.tsx?$/.test(x))) {
      const s = holes(fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""));
      for (const m of s.matchAll(/(["`])(\/[a-z][^"`\s<>]*)\1/g)) {
        const top = partsOf(m[2])[0];
        if (!top || !tops.has(top)) continue;
        seen++;
        if (!exists(m[2])) bad.push(`${path.relative(SRC, f)}: ${m[2].replaceAll(HOLE, "${}")}`);
      }
    }
    expect(seen).toBeGreaterThan(100);
    expect(bad).toEqual([]);
  });
});
