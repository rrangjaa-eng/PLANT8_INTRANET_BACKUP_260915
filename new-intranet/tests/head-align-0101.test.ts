/** 표 제목은 그 아래 내용과 같은 쪽에 선다(01-01 17:00 KST 사용자 지시): 글은 왼쪽, 금액·수량은 오른쪽, 번호·날짜·사람·상태는 가운데 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../src");
type Side = "왼쪽" | "오른쪽" | "가운데";
/** globals.css 의 표 정렬 규칙과 같은 차례. 가운데가 기본값 */
const side = (tag: string, cls: string): Side => {
  const has = new RegExp(`(^|[\\s"\`'])(${tag === "td" ? "l|wrap|co|why|row-actions|pick|memo" : "l|co"})(?=$|[\\s"\`'])`);
  return /(^|[\s"`'])n(?=$|[\s"`'])/.test(cls) ? "오른쪽" : has.test(cls) ? "왼쪽" : "가운데";
};
/** 화면 하나에서 「칸 이름 → 선 쪽」 */
export function sides(src: string, tag: "td" | "th"): Map<string, Set<Side>> {
  const out = new Map<string, Set<Side>>();
  const add = (name: string, cls: string) => out.set(name, (out.get(name) ?? new Set()).add(side(tag, cls)));
  if (tag === "td") for (const [, at] of src.matchAll(/<td\b([^>]*?data-l="[^"]+"[^>]*>(?:<span className="cell n\b)?)/g)) add(/data-l="([^"]+)"/.exec(at)![1], /<span/.test(at) ? "n" : /className=("[^"]*"|\{`[^`]*`\}|\{[^}]*\})/.exec(at)?.[1] ?? "");
  else for (const [, , at, name] of src.matchAll(/<(th|SortTh)\b([^>]*)>([^<{]+)</g)) add(name.trim(), /className=("[^"]*"|\{`[^`]*`\}|\{[^}]*\})/.exec(at)?.[1] ?? "");
  return out;
}

describe("표 제목과 내용의 정렬", () => {
  it("규칙을 알아본다", () => {
    const bad = `<th className="l">금액</th><th>날짜</th><td className="n m-full" data-l="금액">1</td><td data-l="날짜">2</td>`;
    expect([...sides(bad, "th").get("금액")!]).toEqual(["왼쪽"]);
    expect([...sides(bad, "td").get("금액")!]).toEqual(["오른쪽"]);
    expect(sides(bad, "td").get("날짜")).toEqual(sides(bad, "th").get("날짜"));
  });
  it("모든 화면에서 이름이 같은 제목과 내용은 같은 쪽에 선다", () => {
    const wrong: string[] = [];
    let seen = 0;
    for (const f of fs.readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((x) => x.endsWith(".tsx"))) {
      const src = fs.readFileSync(path.join(SRC, f), "utf8");
      const heads = sides(src, "th");
      for (const [name, cells] of sides(src, "td")) {
        const head = heads.get(name);
        if (!head || cells.size > 1 || head.size > 1) continue; // 한 파일에 같은 이름의 표가 둘이면 어느 표인지 알 수 없다
        seen++;
        if ([...head][0] !== [...cells][0]) wrong.push(`${f} 「${name}」 제목 ${[...head][0]}, 내용 ${[...cells][0]}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(seen).toBeGreaterThan(60);
  });
});
