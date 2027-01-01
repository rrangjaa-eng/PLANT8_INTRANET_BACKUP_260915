/**
 * 화면 코드의 시간 짐작(setTimeout·setInterval)을 허용 목록과 비교한다 (와 같은 원인).
 * 「칸이 그려질 때까지 몇 ms 기다리기」는 느린 기기에서 빠진다. 그릴 때를 알아야 하면 MutationObserver·ResizeObserver·이벤트를 쓴다.
 * 시간 자체가 목적인 곳(안내를 몇 초 보이고 숨기기 등)만 까닭과 함께 여기 적는다.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..");
const ALLOW: Record<string, { count: number; why: string }> = {
  "src/components/useNoticeLife.ts": { count: 1, why: "잘된 결과 안내를 몇 초 보이고 숨긴다(화면 위 안내·실행가 화면 아래 자리·팝업이 넘긴 안내가 함께 쓴다)" },
  "src/components/PrintButton.tsx": { count: 1, why: "되살아난 인쇄 화면은 Next 가 옛 화면을 놓은 다음 차례에 새로 받는다(시간을 재지 않는 0초)" },
  "src/components/RowToasts.tsx": { count: 1, why: "거절된 줄의 틀린 칸은 줄의 잠금(inert)이 풀린 다음 차례에 표시한다(시간을 재지 않는 0초)" },
  "src/components/FormKeeper.tsx": { count: 1, why: "다른 화면에 두고 온 입력은 두 시간 동안만 다시 채운다. 화면을 그대로 두어도 그때 「다시 열면 채웁니다」를 거둔다" },
  "src/app/login/actions.ts": { count: 1, why: "로그아웃은 다른 기기를 끊는 저장을 4초만 기다린다. DB 가 답하지 않아도 이 기기에서는 나가야 한다(서버 코드)" },
  "src/components/CopyButton.tsx": { count: 1, why: "「복사했습니다」를 2.5초 보이고 숨긴다" },
  "src/components/SiteNotes.tsx": { count: 1, why: "저장 막힘·공지·예전 인트라넷 자료 시각이 바뀐 것을 서버가 열어 둔 화면에 알려 주는 길이 없어, 보고 있는 동안 1분마다 묻는다" },
  "src/components/CutoverWatch.tsx": { count: 1, why: "전환이 끝난 것을 서버가 열어 둔 화면에 알려 주는 길이 없어, 기다리는 동안만 30초마다 묻는다" },
};

function files(dir: string): string[] {
  return fs.readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return fs.statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe("화면 코드의 시간 짐작", () => {
  it("setTimeout·setInterval은 허용 목록의 곳에만 있다", () => {
    const found: Record<string, number> = {};
    for (const f of [...files(path.join(ROOT, "src/components")), ...files(path.join(ROOT, "src/app"))]) {
      const src = fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      const n = (src.match(/\bset(?:Timeout|Interval)\s*\(/g) ?? []).length;
      if (n) found[path.relative(ROOT, f)] = n;
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(ALLOW).map(([k, v]) => [k, v.count])));
  });
});
