/**
 * 팀·아이디·공통 칸 비교가 공통 규칙(roles.ts 의 teamName·sameName·sameId·isCommon, roleSql.ts 의 teamNameSql 등)을
 * 비켜 가지 않는지 코드 글자로 막는다(K3-17·K3-23). 예전엔 화면·스크립트마다 TRIM(칸) = ? 나 (값 ?? "").trim() === 로 따로 견주어
 * 탭·대소문자가 다른 옛 값에서 목록·권한·결재가 서로 다른 답을 냈다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(e.name) ? [p] : [];
  });
const files = [...walk("src"), ...walk("scripts")].map((f) => f.split(path.sep).join("/"));
const RULE_FILES = ["src/lib/roles.ts", "src/lib/roleSql.ts"];
const COLS = "subteam|neo_subteam|neo_manager|neo_id|writeid|pay_wirteid|writeID|common_project|REQ_MANAGER_ID";

/** 주석을 지운 코드에서 pattern 에 걸리는 줄 */
function hits(pattern: RegExp, skip: string[] = RULE_FILES): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (skip.includes(f)) continue;
    const code = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    code.split("\n").forEach((l, i) => { if (pattern.test(l)) out.push(`${f}:${i + 1}: ${l.trim()}`); });
  }
  return out;
}

describe("팀·아이디 비교는 공통 규칙만 쓴다", () => {
  it("SQL 에서 팀·아이디·공통 칸을 TRIM 으로 직접 다듬어 견주지 않는다 (teamNameSql·idIsSql·sameIdSql·subteamIsSql 를 쓴다)", () => {
    expect(hits(new RegExp(`TRIM\\((COALESCE\\()?[A-Za-z_.]*(${COLS})\\b`))).toEqual([]);
  });
  it("JS 에서 팀·아이디 칸을 === 로 직접 견주지 않는다 (sameName·sameId 를 쓴다)", () => {
    expect(hits(new RegExp(`\\b(${COLS})(\\?\\.|\\))?(\\.trim\\(\\))?\\s*(===|!==)|(===|!==)\\s*[A-Za-z_.?]*\\b(${COLS})\\b`))).toEqual([]);
  });
  it("팀·국·결재 역할·공통 칸 값을 글자로 적지 않는다 (roles.ts 상수·commonValue·teamOfSubteam 을 쓴다)", () => {
    expect(hits(/\b(neo_team|neo_subteam|neo_manager|subteam|common_project|po_gbn)\s*(:|===|!==|==)\s*["'](관리팀|경영관리|기획실|대표|admin|ceo|common|team|Y)["']/)).toEqual([]);
    // 저장된 국 칸(neo_team)으로 권한을 판단하지 않는다(국은 팀에서 계산, 결정 161)
    expect(hits(/neo_team\s*(===|!==)/)).toEqual([]);
    // 공통·PO 칸은 읽는 규칙(isCommon·yes)으로만 본다(K5-02: 「 common」·「y」 같은 옛 값에서 화면마다 답이 갈렸다)
    expect(hits(/\b(common_project|po_gbn)\s*(===|!==)/)).toEqual([]);
  });
  it("법인카드 구분 목록은 lib/cardKinds.ts 한 곳에만 적는다", () => {
    expect(hits(/["']행사관련 사용내역["']|["']야근식대\(일반관리비\)["']/, ["src/lib/cardKinds.ts"])).toEqual([]);
  });
});
