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

describe("실행가 화면의 결과 안내", () => {
  it("줄에서 하는 저장은 모두 한 안내 자리를 쓴다. 줄마다 따로 띄우거나 화면을 새로 받는 곳이 없다", () => {
    for (const f of ["LineCells", "LineOrder", "NewLineRows"]) {
      const s = fs.readFileSync(path.join(__dirname, `../src/components/${f}.tsx`), "utf8");
      expect(s, f).toMatch(/useRowAct\(\)/);
      expect(s, f).not.toMatch(/row-toast|router\.refresh|newOnceToken/);
    }
  });
});
