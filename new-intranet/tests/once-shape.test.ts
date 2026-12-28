/** 두 번 눌림 방지 표의 모양: 만드는 곳(브라우저)과 받는 곳(서버)이 lib/onceToken 하나를 쓴다 */
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isOnceToken, newOnceToken } from "@/lib/onceToken";

afterEach(() => vi.unstubAllGlobals());

describe("한 번용 표", () => {
  it("randomUUID 가 없는 브라우저에서 만든 표도 서버가 알아보고, 서로 다르다", () => {
    const real = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: (b: Uint8Array<ArrayBuffer>) => real.getRandomValues(b) });
    const made = Array.from({ length: 50 }, newOnceToken);
    expect(made.every(isOnceToken)).toBe(true);
    expect(new Set(made).size).toBe(50);
  });
  it("보통 브라우저의 표도 같은 모양이고, 시각-난수 같은 표는 아니다", () => {
    expect(isOnceToken(newOnceToken())).toBe(true);
    for (const x of ["", "1767000000000-0.12345", "-".repeat(36)]) expect(isOnceToken(x)).toBe(false);
  });
  it("표를 따로 만드는 곳이 없다", () => {
    const src = path.join(__dirname, "..", "src");
    const files = (fs.readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f) && !f.endsWith("onceToken.ts"));
    expect(files.filter((f) => /randomUUID|Math\.random/.test(fs.readFileSync(path.join(src, f), "utf8")))).toEqual([]);
  });
});

describe("등록 결과 안내", () => {
  it("새 항목 줄은 등록되면 사라지므로, 결과 안내(팀장 승인이 풀림 등)를 표에 넘겨 보여 준다", () => {
    const s = fs.readFileSync(path.join(__dirname, "../src/components/NewLineRows.tsx"), "utf8");
    expect(s).toMatch(/onGone\(r\.msg\)/);
    expect(s).toMatch(/onGone=\{\(msg\) => \{ if \(msg\) setSaid\(msg\)/);
  });
});
