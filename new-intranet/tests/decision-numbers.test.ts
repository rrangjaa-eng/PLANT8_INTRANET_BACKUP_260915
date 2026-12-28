/**
 * 점검 번호(「G4-09」 같은 것)는 결정 기록(docs/decisions.md) 한 곳에만 적는다.
 * 코드 설명글·시험 이름에 번호를 적으면 보고서를 못 보는 사람에게는 뜻이 없고, 보고서마다 번호 체계가 달라 같은 번호가 다른 뜻이 된다.
 * 코드와 결정은 기록의 「관련 파일」 칸으로 잇는다. 설명글에는 무엇을·왜만 적는다.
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

describe("점검 번호는 결정 기록 한 곳에만 적는다", () => {
  it("시험 이름·코드 설명글·sql·배포 스크립트에는 점검 번호를 적지 않는다", () => {
    const found: string[] = [];
    for (const dir of ["src", "scripts", "tests", "sql", "deploy"]) {
      for (const file of filesUnder(path.join(ROOT, dir), /\.(ts|tsx|sql|sh|css|mjs|env|json)$/)) {
        if (file === __filename) continue; // 이 파일의 보기 글자는 빼고 본다
        for (const n of numbersIn(fs.readFileSync(file, "utf8"))) found.push(`${path.relative(ROOT, file)}: ${n}`);
      }
    }
    expect([...new Set(found)]).toEqual([]);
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

describe("README는 규칙을 다시 적지 않고 기록·코드를 가리킨다", () => {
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

  // README가 시키는 명령이 지금 코드에 있다: 없어진 파일·옵션을 따라 하지 않게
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

describe("전환 뒤로 미룬 일은 결정 기록과 전환 뒤 정리 문서 두 곳에 같은 번호로 있다", () => {
  const cleanup = fs.readFileSync(path.join(ROOT, "docs/after-cutover-cleanup.md"), "utf8");
  // 결정 기록: 내용 칸이 「전환 뒤로 미룸」으로 시작하는 줄(취소선 그은 줄은 끝난 일)의 출처 칸 번호
  const deferred = new Set<string>();
  for (const line of DECISIONS.split("\n")) {
    if (!line.startsWith("| 20")) continue;
    const cells = line.split("|").map((c) => c.trim());
    if (cells[3]?.startsWith("전환 뒤로 미룸")) for (const n of numbersIn(cells[2] ?? "")) deferred.add(n);
  }
  // 정리 문서: 「전환 뒤 바꿀 규칙·자료」 절 표의 첫 칸 번호
  const section = cleanup.slice(cleanup.indexOf("## 전환 뒤 바꿀 규칙·자료"));
  const listed = new Set<string>();
  for (const line of section.split("\n").slice(1)) {
    if (line.startsWith("## ")) break;
    if (line.startsWith("| ")) for (const n of numbersIn(line.split("|")[1] ?? "")) listed.add(n);
  }

  it("절이 있고 비어 있지 않다", () => {
    expect(cleanup).toContain("## 전환 뒤 바꿀 규칙·자료");
    expect(deferred.size).toBeGreaterThan(0);
  });
  it("결정 기록에만 있거나 정리 문서에만 있는 번호가 없다", () => {
    expect({ 결정에만: [...deferred].filter((n) => !listed.has(n)).sort(), 정리에만: [...listed].filter((n) => !deferred.has(n)).sort() })
      .toEqual({ 결정에만: [], 정리에만: [] });
  });
});
