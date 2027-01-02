/** 화면 제목과 그 옆 「… 등록」 단추가 같은 글자면 목록인지 등록 화면인지 구분되지 않는다 (2027-01-02 사용자 결정) */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const APP = join(__dirname, "../src/app/(app)");
const pages = readdirSync(APP, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith("page.tsx"));

it("화면 제목이 같은 화면의 단추·링크 이름과 같지 않다", () => {
  const same: string[] = [], titles: string[] = [];
  for (const f of pages) {
    const src = readFileSync(join(APP, f), "utf8");
    for (const [, h] of src.matchAll(/<h1[^>]*>([^<{]+)<\/h1>/g)) {
      titles.push(h);
      if (new RegExp(`<(?:a|button|Link)\\b[^\\n]*>${h.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</(?:a|button|Link)>`).test(src)) same.push(`${f}: ${h}`);
    }
  }
  expect(titles).toContain("업체");
  expect(titles).toContain("클라이언트");
  expect(same).toEqual([]);
});
