/**
 * 시험 방법 검사.
 *  - DB 를 쓰는 시험 파일은 모두 공통 도우미(tests/dbUp.ts)로 「DB에 닿는가」를 묻는다. 파일마다 확인 코드를 베끼지 않는다.
 *  - 단언이 하나도 돌지 않은 시험은 실패로 본다(vitest 설정 expect.requireAssertions). 설정이 빠지지 않게 여기서 본다.
 *  - 옛 화면 거절 안내(lib/ver.ts)는 시험에 손으로 적지 않고 그 상수와 견준다. 손으로 적으면 글을 고친 갈래와 시험이 어긋나 배포가 멈춘다.
 *  - DB 가 없을 때 시험 안에서 그냥 return 하면 DB 없는 곳에서는 「실패」로 보인다. 건너뛰기는 vitest 의 건너뛰기 함수 한 가지로 한다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { offWhyText, STALE_DELETE, STALE_ROW, STALE_SAVE } from "@/lib/ver";

const dir = path.join(process.cwd(), "tests");
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".test.ts"));
const code = (f: string) => fs.readFileSync(path.join(dir, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("DB 시험 공통 도우미", () => {
  it("DB 를 쓰는 시험 파일은 tests/dbUp.ts 로 묻고, 확인 코드·설정 읽기를 따로 두지 않는다", () => {
    // DB 를 부르는 함수(exec·one·rows·pool·tx)를 가져오거나, mysql2 로 직접 잇거나, 건너뛰기(ctx.skip)가 있는 파일
    const usesDb = (s: string) =>
      /import \{[^}]*\b(exec|one|rows|pool|tx)\b[^}]*\} from "@\/lib\/db"/.test(s) || /^import mysql\b/m.test(s) || /ctx\.skip\(\)/.test(s);
    const bad: string[] = [];
    for (const f of files) {
      const s = code(f);
      if (!usesDb(s)) continue;
      if (!s.includes('from "./dbUp"')) bad.push(`${f}: tests/dbUp.ts 를 쓰지 않음`);
      if (/loadEnvFile|SELECT 1["'`]/.test(s)) bad.push(`${f}: DB 확인·설정 읽기를 따로 함`);
      if (/createConnection\((?!connectionOptions)/.test(s)) bad.push(`${f}: 접속 설정을 따로 만듦(connectionOptions 를 쓸 것)`);
    }
    expect(bad).toEqual([]);
  });
  it("시험 도우미(tests/*.ts, 시험 시작 전 운영 DB 막기 포함)도 connectionOptions 로만 잇는다", () => {
    // 도우미만 다른 설정으로 이으면, 도우미는 못 붙어 막기를 건너뛰고 시험은 붙어 도는 일이 생긴다(MySQL 8 로그인 방식 차이로 실제로 겪음)
    const bad = fs.readdirSync(dir).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
      .filter((f) => /\.create(Connection|Pool)\((?!connectionOptions\()/.test(code(f)));
    expect(bad).toEqual([]);
  });
  it("src·scripts 의 DB 연결은 모두 db.ts connectionOptions 로 만든다", () => {
    const walk = (d: string): string[] =>
      fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []));
    const bad = [...walk(path.join(process.cwd(), "src")), ...walk(path.join(process.cwd(), "scripts"))]
      .filter((f) => !f.endsWith(path.join("src", "lib", "db.ts")))
      .filter((f) => /\.create(Connection|Pool)\((?!connectionOptions\()/.test(fs.readFileSync(f, "utf8")))
      .map((f) => path.relative(process.cwd(), f));
    expect(bad).toEqual([]);
  });
  it("DB 가 없을 때 시험은 건너뛰기 함수로 건너뛴다(그냥 return 하지 않는다)", () => {
    const bad = files.filter((f) => /\bit\([^\n]*=> \{\n\s*if \(!up\) return;/.test(code(f)));
    expect(bad).toEqual([]);
  });
  it("옛 화면 거절 안내는 손으로 적지 않고 lib/ver.ts 의 상수와 견준다", () => {
    const said = [...[STALE_SAVE, STALE_DELETE, STALE_ROW].flatMap((m) => m.split(/(?<=\.) /)), ...(["locked", "card", "stuck"] as const).map((w) => offWhyText(w, { confirm_admin: "Y", confirm_ceo: "N" }))];
    expect(files.flatMap((f) => said.filter((x) => code(f).includes(x.replace(/\.$/, ""))).map((x) => `${f}: ${x}`))).toEqual([]);
  });
  it("단언이 돌지 않은 시험은 실패로 본다(설정)", () => {
    expect(fs.readFileSync(path.join(process.cwd(), "vitest.config.ts"), "utf8")).toMatch(/requireAssertions:\s*true/);
  });
});
