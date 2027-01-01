/**
 * 비켜 가기 금지 검사 (2026-12-17 공통 코드 빈틈 전수조사  일부).
 * 공통 규칙(rules.ts·flags.ts)이 있는 판단을 다른 파일이 손으로 다시 적으면 실패한다. 같은 판단이 두 벌로 갈라져 어긋나는 것을 막는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..");
function files(dir: string): string[] {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(path.join(dir, e.name)) : /\.(ts|tsx)$/.test(e.name) ? [path.join(dir, e.name)] : [],
  );
}
const CODE = [...files("src"), ...files("scripts")].map((f) => ({ f, text: fs.readFileSync(path.join(ROOT, f), "utf8") }));
/** 규칙에 걸린 줄을 「파일:줄 내용」으로 */
function hits(re: RegExp, allow: string[]) {
  const out: string[] = [];
  for (const { f, text } of CODE) {
    if (allow.includes(f.replaceAll("\\", "/"))) continue;
    text.split("\n").forEach((l, i) => {
      if (re.test(l)) out.push(`${f}:${i + 1} ${l.trim()}`);
    });
  }
  return out;
}

describe("비켜 가기 금지", () => {
  it("견적 줄 번호 목록(quo_num)은 rules.ts 의 parseQuoNums·quoNumHasSql·firstQuoNumSql 로만 읽는다", () => {
    expect(hits(/FIND_IN_SET|SUBSTRING_INDEX\([^)]*quo_num|quo_num[^\n]*\.split\(/i, ["src/lib/rules.ts"])).toEqual([]);
  });
  it("승인 칸의 Y 판단은 flags.ts 의 yes·yesSql·notYesSql 로만 한다", () => {
    const col = "(confirm_(manager|kuckjang|admin|ceo)|REQ_(MANAGER|ADMIN|CEO)|PAY_STATUS)";
    // 읽기만 본다: JS 비교(=== "Y")와 SQL 의 TRIM(...)='Y'. 저장(SET 칸='Y')은 쓰기라 괜찮다
    expect(hits(new RegExp(`${col}[^\\n]{0,40}[!=]==? ?["']Y["']|TRIM\\([^)]*${col}[^)]*\\)[^\\n]{0,10}= ?'Y'`), ["src/lib/flags.ts"])).toEqual([]);
  });
  it("페이먼트 진행 상태(PAY_STATUS)의 반려 R 판단은 rules.ts payStatusKind·payStatusKindSql 로만 한다", () => {
    expect(hits(/(?<!payStatusKind(Sql)?\([\w.`${}]*)PAY_STATUS[^\n]{0,60}[!=]==? ?["']R["']|(?<!payStatusKind(Sql)?\([\w.`${}]*)PAY_STATUS[^\n]{0,40}\) ?= ?'R'/, ["src/lib/rules.ts"])).toEqual([]);
  });
  it("줄이 페이먼트에 묶였는지는 줄 상태 칸만으로 정하지 않는다: 줄 수정 판단은 묶인 페이먼트를 함께 넘긴다", () => {
    // lineEditable 는 페이먼트를 셋째 값으로 받는다(타입이 강제). 줄 화면·줄 저장이 isOpenLine·isAdjustLine 으로 묶임을 짐작하지 않는다
    const own = CODE.filter((c) => /projects\/(lineActions\.ts|\[id\]\/(lines|quotation)\/page\.tsx)$/.test(c.f.replaceAll("\\", "/")));
    expect(own.length).toBe(3);
    for (const { f, text } of own) expect(text, f).not.toMatch(/\b(isOpenLine|isAdjustLine|lineStatusOf)\(/);
  });
  it("「팀장 없음」 안내는 rules.ts noLeaderText 한 벌로만 쓴다", () => {
    // 팀을 짐작해 「작성자 팀」·「담당 팀(…)에 …팀장이 없어」라고 손으로 적지 않는다
    expect(hits(/(작성자|등록자) 팀에|팀장이 없어 (승인요청할 수 없|팀장 (승인|결재)에서 멈춰)/, ["src/lib/rules.ts"])).toEqual([]);
  });
  it("반려 이름표는 rules.ts(PAYMENT_ACTION_LABEL·rejectLabel) 한 곳, 페이먼트 표 칸은 PayCells 로만 그린다", () => {
    expect(hits(/\} 반려`|["'](팀장|관리팀|대표) 반려["']/, ["src/lib/rules.ts"])).toEqual([]);
    // 페이먼트 표(목록·결재 대기)가 행사명·업체를 손으로 다시 그리지 않는다
    const tables = ["src/app/(app)/payments/page.tsx", "src/app/(app)/inbox/parts.tsx"];
    const own = CODE.filter((c) => tables.includes(c.f.replaceAll("\\", "/")));
    expect(own.length).toBe(2);
    for (const { f, text } of own) expect(text, f).not.toMatch(/(?<!EventName name=\{)p\.project_name\}|kind="pay"/);
  });
  it("프로젝트 계산서 합계는 리저브 사용을 더한 billedTotalOf·billedTotalSql 로만 센다", () => {
    // invoiceTotalOf·invoiceTotalSql 은 계산서 칸만 센다: 화면·목록이 바로 쓰면 리저브로 받은 매출이 빠진다. 프로젝트 삭제 확인 글(계산서 발행 내역 N건)만 칸을 센다
    expect(hits(/\binvoiceTotal(Of|Sql)\(/, ["src/lib/invoices.ts"]).map((x) => x.replace(/:.*/, ""))).toEqual(["src/lib/repo/projects.ts"]);
  });
});
