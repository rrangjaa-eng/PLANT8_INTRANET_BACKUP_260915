/**
 * 화면 용어집(src/lib/glossary.ts, 사람이 읽는 표 docs/glossary.md)에서 쓰지 않기로 한 말이 화면 문구에 다시 들어오지 않게 막는다.
 * 화면 문구 = src·scripts 코드의 글자열과 JSX 글자, CSS content 글자(주석은 뺀다). 가져오기 작업(scripts)의 안내도 시스템 설정 화면에 보인다.
 * 계기: 2026-12-24 화면 용어 점검, 사용자 지시 「화면에는 업무 용어를 쓴다」.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { GLOSSARY, RESERVE_OLD_WORDS, RESERVE_TERMS, STYLE_TERMS, type Term } from "@/lib/glossary";
import { USE_KINDS } from "@/lib/reserveRules";

const ROOT = path.resolve(__dirname, "..");
function files(dir: string): string[] {
  return fs.readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return fs.statSync(p).isDirectory() ? files(p) : /\.(tsx?|css)$/.test(n) ? [p] : [];
  });
}

/** 주석을 지운 코드(겹친 글을 줄째로 볼 때) */
const noComments = (src: string) =>
  src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

/**
 * 코드에서 글자열·템플릿 조각·JSX 글자만 꺼낸다(주석·정규식은 문법에서 갈린다).
 * 전에는 정규식으로 꺼내 여러 줄에 걸친 안내문, `<b>…</b>` 나 `{값}` 옆의 글, 겹친 템플릿 안의 글을 놓쳤다(2026-12-29).
 */
const TEXT_KINDS = new Set([
  ts.SyntaxKind.StringLiteral, ts.SyntaxKind.NoSubstitutionTemplateLiteral, ts.SyntaxKind.JsxText,
  ts.SyntaxKind.TemplateHead, ts.SyntaxKind.TemplateMiddle, ts.SyntaxKind.TemplateTail,
]);
export function screenTexts(src: string, tsx = true): string[] {
  const out: string[] = [];
  const visit = (n: ts.Node) => {
    if (TEXT_KINDS.has(n.kind)) {
      const s = (n as ts.LiteralLikeNode).text.replace(/\s+/g, " ").trim();
      if (/[가-힣]/.test(s)) out.push(s);
    }
    ts.forEachChild(n, visit);
  };
  visit(ts.createSourceFile("x", src, ts.ScriptTarget.Latest, true, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return out;
}

/** CSS 가 그리는 글자(content) */
const cssTexts = (src: string) => [...src.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/content:\s*"([^"]*[가-힣][^"]*)"/g)].map((m) => m[1]);

const SOURCES = [...files(path.join(ROOT, "src")), ...files(path.join(ROOT, "scripts"))]
  .map((f) => ({ rel: path.relative(ROOT, f).split(path.sep).join("/"), src: fs.readFileSync(f, "utf8") }))
  .filter((f) => f.rel !== "src/lib/glossary.ts")
  .map((f) => ({ ...f, texts: f.rel.endsWith(".css") ? cssTexts(f.src) : screenTexts(f.src, f.rel.endsWith("x")) }));

const allowed = (t: Term, rel: string) => !!t.allow?.some((a) => (a.endsWith("/") ? rel.startsWith(a) : a === rel));

describe("화면 용어집", () => {
  it("글자열 꺼내기: 주석은 빼고 글자열·JSX 글자만", () => {
    expect(screenTexts(`// 견적 줄\nconst a = "견적 항목"; /* 작성자 */ <b>등록자</b> {/* 차익 */}`)).toEqual(["견적 항목", "등록자"]);
  });

  for (const t of GLOSSARY) {
    it(`「${t.avoidText}」 대신 「${t.use}」`, () => {
      const hits = SOURCES.filter((f) => !allowed(t, f.rel)).flatMap((f) =>
        f.texts.filter((s) => t.avoid.test(s)).map((s) => `${f.rel}: ${s.slice(0, 80)}`),
      );
      expect(hits).toEqual([]);
    });
  }

  it("그대로 두기로 한 파일에는 그 말이 실제로 남아 있다: 화면에서 바꿨으면 glossary.ts 의 allow 에서 빼야 다시 생기지 않게 막는다", () => {
    const left = GLOSSARY.flatMap((t) => (t.allow ?? []).filter((a) => a.endsWith(".tsx")).filter((a) => !SOURCES.find((f) => f.rel === a)?.texts.some((s) => t.avoid.test(s))).map((a) => `${t.avoidText}: ${a}`));
    expect(left).toEqual([]);
  });

  it("말투 규칙이 풀어 쓴 말은 잡고, 같은 글자로 된 다른 뜻은 잡지 않는다", () => {
    const caught = (s: string) => STYLE_TERMS.some((t) => t.avoid.test(s));
    for (const s of ["사유 꼭 적기", "업체를 골라 주세요", "계좌를 고쳐 주세요", "목록에서 빠졌습니다", "잠금이 풀렸습니다", "관리팀에 알려 주세요", "안 쓰는 카드", "새로고치면", "대신 쓰기 시작하는 날", "늘 표시"]) expect(caught(s), s).toBe(true);
    for (const s of ["사유 입력(필수)", "업체를 선택해 주세요", "적어도 1개", "오늘", "하늘", "꼭지", "관리팀에 문의해 주세요"]) expect(caught(s), s).toBe(false);
  });

  // 글자열로 꺼내면 `…${x ? `…` : ""}…` 처럼 겹친 글을 놓쳐, 주석만 뺀 코드를 줄째로 본다
  const hits = (re: RegExp) => SOURCES.flatMap((f) => noComments(f.src).split("\n").filter((s) => re.test(s)).map((s) => `${f.rel}: ${s.trim().slice(0, 120)}`));
  it("조사를 「(으)로」「이(가)」처럼 둘 다 적지 않는다(josa 로 고른다)", () => {
    expect(hits(/\(으\)로|[이은을]\([가는를]\)|[가는를]\([이은을]\)|[과와]\([과와]\)/)).toEqual([]);
  });
  it("지문·잠금은 누가 했는지 모른다: 「다른 사람이」라고 단정하지 않는다", () => {
    expect(hits(/다른 사람|두 사람이/)).toEqual([]);
  });

  it("양식의 저장 단추 이름은 새로 만들 때 「등록」, 고칠 때 「저장」(불편-125. 표의 항목마다 있는 「수정」은 제출 단추가 아니라 그대로)", () => {
    const hits = SOURCES.filter((f) => f.rel.startsWith("src/app/")).flatMap((f) =>
      [...f.src.matchAll(/<button\b[^>]*type="submit"[^>]*>([^<\n]*)<\/button>/g)].filter((m) => /(^|")수정("|$)|추가("|$)/.test(m[1].trim())).map((m) => `${f.rel}: ${m[1]}`),
    );
    expect(hits).toEqual([]);
  });

  it("사람이 읽는 표(docs/glossary.md)에 목록의 말이 모두 있다", () => {
    const doc = fs.readFileSync(path.join(ROOT, "docs/glossary.md"), "utf8");
    const missing = GLOSSARY.filter((t) => !doc.includes(t.use) || !doc.includes(t.avoidText)).map((t) => t.use);
    expect(missing).toEqual([]);
  });
});

/** 리저브 쪽은 옛말이 리저브에서만 쓰던 말이라 주석·DB 값까지 본다 */
const RESERVE_FILES = [
  ...files(path.join(ROOT, "src/app/(app)/reserve")),
  path.join(ROOT, "src/lib/reserveRules.ts"),
  path.join(ROOT, "src/lib/repo/reserve.ts"),
  path.join(ROOT, "sql/080_reserve.sql"),
];
/** 다른 것과 함께 있는 파일에서는 리저브와 닿은 부분만 */
const RESERVE_PARTS = [
  { file: "src/lib/auditLabels.ts", pick: (s: string) => s.slice(s.indexOf("reserve: {"), s.indexOf("}", s.indexOf("reserve: {"))) },
  { file: "src/app/(app)/settings/page.tsx", pick: (s: string) => s.split("\n").filter((l) => /reserve|리저브/.test(l)).join("\n") },
  { file: "src/app/(app)/settings/actions.ts", pick: (s: string) => s.split("\n").filter((l) => /reserve|리저브/.test(l)).join("\n") },
  { file: "docs/decisions.md", pick: (s: string) => s.split("\n").filter((l) => l.includes("리저브")).join("\n") },
];

describe("화면 용어집: 리저브", () => {
  it("처음 지어낸 말이 리저브 파일에 다시 들어오지 않는다", () => {
    const hits: string[] = [];
    for (const f of RESERVE_FILES) {
      const s = fs.readFileSync(f, "utf8");
      for (const w of RESERVE_OLD_WORDS) if (s.includes(w)) hits.push(`${path.relative(ROOT, f)}: ${w}`);
    }
    for (const { file, pick } of RESERVE_PARTS) {
      const s = pick(fs.readFileSync(path.join(ROOT, file), "utf8"));
      for (const w of RESERVE_OLD_WORDS) if (s.includes(w)) hits.push(`${file}: ${w}`);
    }
    expect(hits).toEqual([]);
  });

  it("사용 내역 종류(DB 값)도 업무 용어다", () => {
    expect([...USE_KINDS]).toEqual(["사용", "환불", "조정"]);
  });

  it("용어 표의 새 말에는 옛말이 섞이지 않고, 사람이 읽는 표에도 있다", () => {
    const doc = fs.readFileSync(path.join(ROOT, "docs/glossary.md"), "utf8");
    for (const [old, term] of RESERVE_TERMS) {
      for (const w of RESERVE_OLD_WORDS) expect(term.includes(w), `${term} ⊃ ${w}`).toBe(false);
      expect(doc.includes(`| ${term} | ${old} |`), `docs/glossary.md: ${term}`).toBe(true);
    }
  });
});
