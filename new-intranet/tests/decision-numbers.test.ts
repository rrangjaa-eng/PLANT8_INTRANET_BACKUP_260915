/**
 * 결정 기록(docs/decisions.md)이 번호를 정하는 한 곳이다.
 * 시험 이름이나 코드 주석에 적은 점검 번호가 기록에 없으면, 실패한 시험을 보고 기록을 찾아가도 아무것도 안 나오거나
 * 같은 번호의 다른 항목이 나온다(2026-12-17 K6-07·K7-02: 「G4-12」라고 적힌 이월 시험이 「줄 추가 한도」 결정을 가리켰다).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const DECISIONS = fs.readFileSync(path.join(ROOT, "docs/decisions.md"), "utf8");

/** 「G4-09」, 「X-08~14」처럼 적힌 번호. 범위는 하나씩 편다. */
const NUM = /(?<![A-Za-z0-9])([A-Z]\d?)-(\d{2})(?:~(\d{2}))?(?![0-9])/g;
function numbersIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(NUM)) {
    const from = Number(m[2]);
    const to = m[3] ? Number(m[3]) : from;
    for (let i = from; i <= to; i++) out.push(`${m[1]}-${String(i).padStart(2, "0")}`);
  }
  return out;
}

function filesUnder(dir: string, ext: RegExp): string[] {
  const out: string[] = [];
  for (const name of fs.readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = path.join(dir, name);
    if (fs.statSync(p).isDirectory()) out.push(...filesUnder(p, ext));
    else if (ext.test(name)) out.push(p);
  }
  return out;
}

describe("점검 번호는 결정 기록 한 곳에서 정한다 (K6-07·K7-02)", () => {
  const known = new Set(numbersIn(DECISIONS));

  it("시험 이름·코드 주석·sql·배포 스크립트에 적힌 번호는 모두 decisions.md에 있다", () => {
    const missing: string[] = [];
    for (const dir of ["src", "scripts", "tests", "sql", "deploy"]) {
      for (const file of filesUnder(path.join(ROOT, dir), /\.(ts|tsx|sql|sh|css|mjs)$/)) {
        for (const n of numbersIn(fs.readFileSync(file, "utf8"))) {
          if (!known.has(n)) missing.push(`${path.relative(ROOT, file)}: ${n}`);
        }
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it("기록의 「관련 파일」 칸이 가리키는 파일이 있다", () => {
    const gone: string[] = [];
    for (const line of DECISIONS.split("\n")) {
      if (!line.startsWith("| 20")) continue;
      const cells = line.split("|").map((c) => c.trim());
      const files = cells[4] ?? "";
      for (const item of files.split(/,\s*/)) {
        // 「scripts/sync-job.ts(cutoverPick)」·「a.ts·b.ts」·「(app)/payments/*」처럼 적은 것에서 첫 경로만 본다.
        let p = item.trim().split(/\s/)[0].split("·")[0];
        if (!p) continue;
        p = p.replace(/(?<!^)\(.*$/, "").replace(/\*$/, "");
        const full = p.startsWith("(app)/")
          ? path.join(ROOT, "src/app", p)
          : p.startsWith(".github/")
            ? path.join(ROOT, "..", p)
            : path.join(ROOT, p);
        if (!fs.existsSync(full)) gone.push(p);
      }
    }
    expect(gone).toEqual([]);
  });
});

describe("README는 규칙을 다시 적지 않고 기록·코드를 가리킨다 (K7-03)", () => {
  const readme = fs.readFileSync(path.join(ROOT, "README.md"), "utf8");
  const known = new Set(numbersIn(DECISIONS));
  const sqlText = fs.readdirSync(path.join(ROOT, "sql")).map((f) => fs.readFileSync(path.join(ROOT, "sql", f), "utf8")).join("\n");

  it("README에 적힌 점검 번호는 decisions.md에 있다", () => {
    expect([...new Set(numbersIn(readme))].filter((n) => !known.has(n))).toEqual([]);
  });

  it("README가 가리키는 sql 파일·새 표가 있다", () => {
    const files = fs.readdirSync(path.join(ROOT, "sql"));
    const noFile = [...readme.matchAll(/sql\/(\d{3})/g)].map((m) => m[1]).filter((n) => !files.some((f) => f.startsWith(`${n}_`)));
    const noTable = [...readme.matchAll(/`(app_[a-z0-9_]+)`/g)].map((m) => m[1]).filter((t) => !new RegExp(`\\b${t}\\b`).test(sqlText));
    expect({ noFile, noTable }).toEqual({ noFile: [], noTable: [] });
  });

  // README가 시키는 명령이 지금 코드에 있다: 없어진 파일·옵션을 따라 하지 않게 (다른 분야 C-08: 없어진 손 비우기 안내가 남아 있었다)
  it("README가 가리키는 스크립트 파일과 그 옵션이 있다", () => {
    const missing: string[] = [];
    for (const m of readme.matchAll(/\b((?:deploy|scripts)\/[\w.-]+\.(?:sh|ts))((?:\s+--[\w-]+)*)/g)) {
      const file = path.join(ROOT, m[1]);
      if (!fs.existsSync(file)) { missing.push(m[1]); continue; }
      const body = fs.readFileSync(file, "utf8");
      for (const flag of m[2].match(/--[\w-]+/g) ?? []) if (!body.includes(flag)) missing.push(`${m[1]} ${flag}`);
    }
    const migrate = fs.readFileSync(path.join(ROOT, "scripts/migrate.ts"), "utf8");
    for (const m of readme.matchAll(/npm run db:migrate -- (--[\w-]+)/g)) if (!migrate.includes(m[1])) missing.push(`db:migrate ${m[1]}`);
    expect(missing).toEqual([]);
  });

  it("표·파일 개수처럼 코드가 늘면 낡는 숫자를 적지 않는다", () => {
    expect(readme.match(/(?:표|파일|시험)[^\n。.]{0,20}?\d+\s*개/g) ?? []).toEqual([]);
  });
});
