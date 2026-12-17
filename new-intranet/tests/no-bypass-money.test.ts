/**
 * 돈·해 계산을 공통 함수 밖에서 다시 하지 못하게 막는 검사 (2026-12-17 공통 코드 빈틈 K6-01, 돈 계산·계산서 몫).
 * 「이 글자가 허용한 파일 밖에 있으면 실패」 표 하나다. 공통 함수를 비켜 간 곳이 생기면 여기서 잡힌다.
 * 새로 막을 것은 표에 한 줄 더한다. 허용 파일을 늘릴 때는 그 까닭을 why 에 적는다.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOTS = ["src", "scripts"];
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.(ts|tsx)$/.test(e.name) ? [p.split(path.sep).join("/")] : [];
  });
const ALL = ROOTS.flatMap(files);

type Rule = { what: string; re: RegExp; allow: string[]; why: string };
const RULES: Rule[] = [
  {
    what: "견적가·실행가 합계를 직접 더하기 (rules.lineTotals / lineSumSql 을 쓴다, K3-14)",
    re: /\.reduce\([^\n]*quo_(expect|execute)|SUM\(\s*(COALESCE\()?[\w.]*quo_(expect|execute)/,
    allow: ["src/lib/rules.ts", "src/lib/repo/payments.ts"],
    why: "repo/payments.ts execSum 은 페이먼트 금액 합계 정리(K3-10, 다른 작업 몫)에서 다룬다",
  },
  {
    what: "줄 견적가 식 단가×수량×일수를 다시 적기 (rules.lineAmounts / lineExpectSql, K3-13·14)",
    re: /quo_price\s*\*|\*\s*[\w.]*quo_soo|\bprice\s*\*\s*qty/,
    allow: ["src/lib/rules.ts"],
    why: "",
  },
  {
    what: "카드 줄 차익을 손으로 계산 (rules.lineAmounts)",
    re: /-\s*it\.money\b|benefit\s*[:=][^\n]*-\s*\w+\.money/,
    allow: [],
    why: "",
  },
  {
    what: "견적금액에서 계산서 합계를 직접 빼기 (carryRules.carryGap — 그 해 말까지 발행 기준, K1-04)",
    re: /expect\s*-\s*\w*[iI]nvoice|[iI]nvoice\w*(Total|total)\w*\s*-\s*\w*[eE]xpect/,
    allow: [],
    why: "",
  },
  {
    what: "날짜 글자에서 해를 잘라 읽기 (dates.yearOfDate / yearOfDateSql / kstYear, K3-15·16)",
    re: /\.slice\(0,\s*4\)|\bYEAR\(|LEFT\(TRIM\([^)]*\),\s*4\)|SUBSTRING\([^)]*,\s*1,\s*4\)/,
    allow: [],
    why: "",
  },
  {
    what: "계산서 줄 칸이 비었는지 직접 판단 (invoices.invoiceEmptySql / readInvoices, K3-11)",
    re: /invoice_(money|date)[^\n]*(REPLACE\(|'\[\]'|'\[""\]'|JSON_LENGTH)/,
    allow: ["src/lib/invoices.ts"],
    why: "",
  },
  {
    what: "선수금을 화면 부품이 연도로 판단 (carryRules.advanceFlags, K3-12)",
    re: /advanceBefore|Number\([^)]*\.date\.slice/,
    allow: [],
    why: "",
  },
  {
    what: "저장된 지급 금액을 화면 부품이 글자로 다시 읽기 (서버가 money.storedAmount 로 읽어 숫자로 넘긴다, K3-09)",
    re: /props\.pay\.|pay_money\s*\?\?\s*""\}원/,
    allow: [],
    why: "",
  },
  {
    what: "금액 칸 상한을 money.ts 밖 숫자로 (MAX_INVOICE·MAX_CARD 등 money.ts 상수, K3-16)",
    re: /intOf\([^)]*금액[^)]*INT_MAX|[iI]nvoice[^\n]*INT_MAX|INT_MAX[^\n]*계산서/,
    allow: [],
    why: "INT_MAX 는 수량·일수 같은 셈 칸에만 쓴다",
  },
  {
    what: "확정 공급가·세액이 지금 지급 금액에 맞는지 따로 판단 (paymentTables.amountMatchSql, K2-06)",
    re: /app_payment_amount[^\n]*pay_money\s*(=|<=>)/,
    allow: ["src/lib/paymentTables.ts"],
    why: "",
  },
  {
    what: "인쇄본 계좌를 입력 칸의 받을 곳(acc)에서 읽기 — 인쇄본은 저장된 업체 이름·계좌(savedAcc) 한 묶음만 (K8-02)",
    re: /^(?!.*PayeeFields).*(bank|account|holder)=\{acc\./,
    allow: [],
    why: "업체를 바꾼 저장 전 화면에서 「옛 업체 이름 + 새 업체 계좌」가 함께 찍혔다",
  },
];

describe("돈·해 계산은 공통 함수로만 (비켜 가기 금지)", () => {
  it("검사할 파일이 있다", () => expect(ALL.length).toBeGreaterThan(50));
  for (const r of RULES)
    it(r.what, () => {
      const hits: string[] = [];
      for (const f of ALL) {
        if (r.allow.includes(f)) continue;
        fs.readFileSync(f, "utf8").split("\n").forEach((line, i) => {
          if (r.re.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 120)}`);
        });
      }
      expect(hits).toEqual([]);
    });
  it("허용 파일은 모두 있는 파일이다 (이름이 바뀌면 검사가 빈 채로 통과하지 않게)", () => {
    for (const r of RULES) for (const f of r.allow) expect([r.what, fs.existsSync(f)]).toEqual([r.what, true]);
  });
});
