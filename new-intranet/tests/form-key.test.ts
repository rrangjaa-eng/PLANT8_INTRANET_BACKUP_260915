/**
 * 화면은 주소의 번호만 바뀌거나 다른 단추로 다시 그려지면 칸의 값을 그대로 둔다(처음 값만 쥔다). 지문(_ver)만 새것이 되면
 * 앞 건의 금액·계좌가 새 건에 저장되거나 그사이 남이 고친 값을 옛 값으로 덮는다 (2026-12-29 같은 원인 조사 12번).
 * 그래서 지문은 ActionForm 의 ver 로만 보내고, ActionForm 이 그 지문을 폼의 key 로 써 칸을 새로 만든다.
 */
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

it("지문(_ver)을 보내는 폼은 key 로 칸을 새로 만든다", () => {
  const bad: string[] = [];
  const walk = (d: string) => {
    for (const f of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, f.name);
      if (f.isDirectory()) { walk(p); continue; }
      if (!p.endsWith(".tsx")) continue;
      const s = fs.readFileSync(p, "utf8");
      // 지문 칸을 그리는 곳은 ActionForm 하나이고, 거기서는 key 와 함께다
      if (s.includes('name="_ver"') && !(f.name === "ActionForm.tsx" && /<form [^>]*key=\{round === undefined \? ver : `\$\{ver \?\? ""\}\/\$\{round\}`\}/.test(s))) bad.push(path.relative(path.join(__dirname, "../src"), p));
    }
  };
  walk(path.join(__dirname, "../src"));
  expect(bad).toEqual([]);
});

it("지급요청서는 건이나 채울 값이 바뀌면 화면째 새로 만든다: 반려 창·저장 안 함 표시까지 앞 건의 것이 남지 않게", () => {
  const s = fs.readFileSync(path.join(__dirname, "../src/app/(app)/payments/request/page.tsx"), "utf8");
  expect(s).toMatch(/return \(\s*(?:\/\/[^\n]*\s*)?<div key=\{existing \? `\$\{existing\.num\}\|\$\{verOf/);
});
