/**
 * 입력 칸의 이름표와 키보드 자리.
 *   이름표(label) 하나는 첫 칸 하나에만 이름을 준다. 두 칸을 감싸면 둘째 칸은 화면 읽기에서 이름이 없다
 *   (프로젝트 고르기: 찾는 칸만 이름을 받고, 저장되는 고르는 칸은 이름이 없었다).
 *   줄을 지우는 단추는 줄과 함께 사라지므로, 키보드 자리를 다음 줄로 옮긴다.
 */
import fs from "node:fs";
import path from "node:path";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AmountInput, MoneyInput } from "@/components/AmountInput";
import { DateInput } from "@/components/DateInput";
import { PayDueField } from "@/components/PayDueField";
import { ProjectPick } from "@/components/ProjectPick";

const SRC = path.resolve(__dirname, "../src");
const walk = (d: string): string[] =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx$/.test(e.name) ? [path.join(d, e.name)] : []));

/** 화면에 보이는 입력 칸의 여는 태그(숨은 칸은 뺀다) */
const shownFields = (html: string) => (html.match(/<(input|select|textarea)\b[^>]*>/g) ?? []).filter((t) => !/type="hidden"/.test(t));

/** 이름표 안에 쓰는 입력 부품. 그려서 보이는 칸이 하나인지, 둘 이상이면 칸마다 제 이름이 있는지 본다 */
const PARTS: Record<string, [ComponentType<never>, object]> = {
  AmountInput: [AmountInput as never, { name: "a", value: "", onValue: () => {} }],
  DateInput: [DateInput as never, { name: "a" }],
  MoneyInput: [MoneyInput as never, { name: "a" }],
  PayDueField: [PayDueField as never, { saved: "", shown: "" }],
  ProjectPick: [ProjectPick as never, { name: "a", options: [], defaultValue: "", empty: "없음" }],
};

/** 이름표마다 [보이는 칸을 직접 적은 수, 쓴 부품들]. 태그 안의 화살표(=>)에 걸리지 않게 여는 자리만 센다 */
export function labelsOf(src: string): { fields: number; parts: string[]; at: string }[] {
  return [...src.replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "").matchAll(/<label\b[\s\S]*?<\/label>/g)].map((m) => {
    const opens = [...m[0].matchAll(/<(input|select|textarea)\b(?![^<]*?type="hidden")/g)];
    return { fields: opens.length, parts: [...m[0].matchAll(/<([A-Z]\w*)/g)].map((x) => x[1]), at: m[0].slice(0, 80) };
  });
}

describe("이름표 하나에 보이는 칸은 하나", () => {
  const all = walk(SRC).flatMap((f) => labelsOf(fs.readFileSync(f, "utf8")).map((l) => ({ ...l, f: path.relative(SRC, f) })));
  it("화면 코드의 이름표는 칸을 둘 이상 감싸지 않는다", () => {
    expect(all.length).toBeGreaterThan(100);
    expect(all.filter((l) => l.fields + l.parts.filter((p) => p in PARTS).length > 1).map((l) => `${l.f}: ${l.at}`)).toEqual([]);
  });
  it("이름표 안에 쓰는 부품은 모두 여기서 그려 본다(새 부품은 PARTS 에 더한다)", () => {
    expect([...new Set(all.flatMap((l) => l.parts))].filter((p) => !(p in PARTS))).toEqual([]);
  });
  it.each(Object.keys(PARTS))("%s: 보이는 칸이 하나이거나, 칸마다 제 이름이 있다", (k) => {
    const [part, props] = PARTS[k];
    const fields = shownFields(renderToStaticMarkup(createElement(part, props as never)));
    expect(fields.length).toBeGreaterThan(0);
    if (fields.length > 1) expect(fields.filter((t) => !/aria-label="[^"]+"/.test(t))).toEqual([]);
  });
  it("검사기가 두 칸을 감싼 이름표를 잡고, 숨은 칸은 세지 않는다", () => {
    expect(labelsOf(`<label>가<input onChange={(e) => x(e)} /><select></select></label>`)[0].fields).toBe(2);
    expect(labelsOf(`<label>가<select></select><input type="hidden" name="a" /></label>`)[0].fields).toBe(1);
  });
});

describe("줄을 지운 뒤 키보드 자리", () => {
  it("세금 구분 「삭제」는 다음 줄 첫 칸, 없으면 「구분 더하기」로 옮긴다", () => {
    const s = fs.readFileSync(path.join(SRC, "components/TaxRulesEditor.tsx"), "utf8");
    expect(s).toMatch(/refocus\.current = i;\s*setRows\(\(list\) => list\.filter/);
    expect(s).toMatch(/querySelectorAll\("tbody tr"\)\[i\]\?\.querySelector\("input"\) \?\? add\.current\)\?\.focus\(\)/);
    expect(s).toMatch(/<button ref=\{add\}[^>]*>/);
  });
});
