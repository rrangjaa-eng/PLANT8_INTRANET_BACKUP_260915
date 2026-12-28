import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { EMPTY_ATTR, PRINT_BLOCKED, printBlock, STALE_ATTR, UNSAVED_ATTR } from "@/lib/unsaved";
import { REOPEN_NOTE } from "@/lib/rules";
import { Flash } from "@/components/Flash";

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const html = (attrs: Record<string, string>) => ({ hasAttribute: (k: string) => k in attrs, getAttribute: (k: string) => attrs[k] ?? null });

describe("보내는 동안과 보낸 뒤의 화면", () => {
  it("저장 폼은 보내는 동안 폼 안을 잠그고, 끝났다는 알림보다 먼저 푼다", () => {
    const s = src("src/components/ActionForm.tsx");
    expect(s).toMatch(/if \(pending\) \{[\s\S]*?f\.inert = true/);
    expect(s).toMatch(/f\.inert = false;[\s\S]*?dispatchEvent\(new CustomEvent<HTMLFormElement>\(SENT/);
  });
  it("팀장 승인이 풀렸다는 말은 다음 입력에 사라지는 안내(data-flash)에 두지 않는다", () => {
    const els = (Flash({ q: { msg: "삭제했습니다." + REOPEN_NOTE } }).props.children as { props: Record<string, unknown> }[]).filter(Boolean);
    expect(els[0].props.text).toBe(REOPEN_NOTE.trim());
    expect(els[1].props).toMatchObject({ "data-flash": "msg", children: "삭제했습니다." });
  });
  it("업체명 조회는 글자가 아니라 요청으로 최신인지 가린다", () => {
    const s = src("src/components/PartnerNames.tsx");
    expect(s).not.toMatch(/asked === q\)/);
    expect(s.match(/ctl === mine/g)).toHaveLength(3);
  });
  it("찍을 것이 없으면 그 까닭으로 인쇄를 막는다", () => {
    expect(printBlock(html({ [EMPTY_ATTR]: "항목이 없습니다" }) as never)).toBe("항목이 없습니다");
    expect(printBlock(html({ [UNSAVED_ATTR]: "" }) as never)).toBe(PRINT_BLOCKED);
    expect(printBlock(html({ [STALE_ATTR]: "", [UNSAVED_ATTR]: "" }) as never)).not.toBe(PRINT_BLOCKED);
    expect(printBlock(html({}) as never)).toBe("");
  });
});
