/**
 * 「지금 규칙」(docs/rules-now.md)에 적힌 코드 위치가 실제로 있는지 본다. 함수 이름이나 파일이 바뀌면 여기서 알린다.
 * 규칙 문장이 코드의 동작과 맞는지는 보지 못한다: 규칙을 바꿀 때 사람이 그 줄을 함께 고친다.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const DOC = fs.readFileSync(path.join(ROOT, "docs/rules-now.md"), "utf8");
const MAX = 12;

const groups = DOC.split(/^## /m).slice(1).map((part) => {
  const [name, ...rest] = part.split("\n");
  // 표의 머리 두 줄(칸 이름·구분선)은 뺀다
  return { name: name.trim(), rows: rest.filter((l) => l.startsWith("|")).slice(2) };
});

describe("지금 규칙", () => {
  it("일곱 묶음이고 묶음마다 12줄을 넘지 않는다", () => {
    expect(groups.map((g) => g.name)).toEqual(["결재", "금액", "권한", "날짜", "연차", "저장·동시", "화면 글"]);
    expect(groups.filter((g) => !g.rows.length || g.rows.length > MAX).map((g) => `${g.name}: ${g.rows.length}줄`)).toEqual([]);
  });

  it("줄마다 적힌 코드 위치(파일과 이름)가 있다", () => {
    const wrong: string[] = [];
    for (const row of groups.flatMap((g) => g.rows)) {
      const m = /^\| [^|]+ \| `([^`]+)` `(\w+)` \|$/.exec(row);
      if (!m) { wrong.push(`모양이 다름: ${row}`); continue; }
      const [, file, name] = m, full = path.join(ROOT, file);
      if (!fs.existsSync(full)) wrong.push(`파일 없음: ${file}`);
      else if (!new RegExp(`^(?:export )?(?:async )?(?:function|const) ${name}\\b`, "m").test(fs.readFileSync(full, "utf8"))) wrong.push(`이름 없음: ${file} ${name}`);
    }
    expect(wrong).toEqual([]);
  });

  it("줄표를 쓰지 않는다", () => {
    expect(DOC).not.toContain("—");
  });
});
