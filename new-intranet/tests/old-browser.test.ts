/** 오래된 휴대폰에 없는 브라우저 기능은 lib/browser.ts·lib/onceToken.ts 에서만 부르고, 없을 때도 같은 일이 된다 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { closeDialog, openDialog, submitForm } from "@/lib/browser";

const ROOT = path.join(__dirname, "..", "src");
const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
/** iOS 15.0 에 없는 기능 */
const NEW = /\.showModal\(|\.requestSubmit\(|\.showPicker\(|\.showPopover\(|randomUUID|structuredClone|\.at\(|\.findLast|\.toSorted\(|\.toReversed\(|\.toSpliced\(|Object\.(hasOwn|groupBy)|AbortSignal\.(timeout|any)|withResolvers|requestIdleCallback|BroadcastChannel|OffscreenCanvas|navigator\.(locks|share|clipboard)/;
const ALLOWED = new Set(["lib/browser.ts", "lib/onceToken.ts"]);

describe("오래된 휴대폰", () => {
  it("화면에서 도는 코드는 없을 수 있는 기능을 바로 부르지 않는다", () => {
    const all = new Map(walk(ROOT).filter((f) => /\.tsx?$/.test(f)).map((f) => [f, fs.readFileSync(f, "utf8")]));
    const find = (from: string, spec: string) => {
      const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2)) : spec.startsWith(".") ? path.join(path.dirname(from), spec) : "";
      return base ? [base + ".ts", base + ".tsx", base].find((x) => all.has(x)) : undefined;
    };
    // "use client" 파일과 거기서 불러오는 파일 전부. 서버에서만 도는 파일("use server"·server-only)은 뺀다
    const client = new Set<string>();
    const add = (f: string) => {
      const s = all.get(f)!;
      if (client.has(f) || /^"use server"/m.test(s) || s.includes('import "server-only"')) return;
      client.add(f);
      for (const m of s.matchAll(/^(?:import|export) (?!type )[^;]*?from "([^"]+)"/gm)) {
        const x = find(f, m[1]);
        if (x) add(x);
      }
    };
    for (const [f, s] of all) if (/^"use client"/m.test(s)) add(f);
    expect(client.size).toBeGreaterThan(20);
    const bad = [...client].filter((f) => !ALLOWED.has(path.relative(ROOT, f).split(path.sep).join("/")) && NEW.test(all.get(f)!.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")));
    expect(bad).toEqual([]);
  });

  /** showModal·close·requestSubmit 이 없는 브라우저의 요소 */
  const el = () => {
    const at = new Set<string>();
    const d = Object.assign(new EventTarget(), { hasAttribute: (k: string) => at.has(k), setAttribute: (k: string) => void at.add(k), removeAttribute: (k: string) => void at.delete(k), submit: vi.fn() });
    return { d, at };
  };
  it("대화창 기능이 없어도 창이 열리고, 닫으면 닫힘을 알린다", () => {
    const { d, at } = el();
    const closed = vi.fn();
    d.addEventListener("close", closed);
    openDialog(d as unknown as HTMLDialogElement);
    expect(at.has("open")).toBe(true);
    closeDialog(d as unknown as HTMLDialogElement);
    expect(at.has("open")).toBe(false);
    closeDialog(d as unknown as HTMLDialogElement);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("requestSubmit 이 없어도 제출을 듣는 곳을 거쳐 보내고, 막으면 보내지 않는다", () => {
    const { d } = el();
    submitForm(d as unknown as HTMLFormElement);
    expect(d.submit).toHaveBeenCalledTimes(1);
    d.addEventListener("submit", (e) => e.preventDefault());
    submitForm(d as unknown as HTMLFormElement);
    expect(d.submit).toHaveBeenCalledTimes(1);
  });
});
