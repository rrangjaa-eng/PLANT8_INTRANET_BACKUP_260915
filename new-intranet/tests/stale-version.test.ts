/**
 * 배포 뒤 옛 화면에서 누른 저장 알아보기(src/lib/staleVersion.ts, 2026-12-28 사용자 결정).
 * 설치된 Next.js 가 실제로 그 글을 쓰는지 본다: Next.js 를 올려 글이 바뀌면 여기서 실패해 안내가 조용히 사라지지 않는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { NEXT_ACTION_NOT_FOUND, NEXT_UNRECOGNIZED_ACTION, STALE_MSG, isNotRun, isStaleVersion } from "@/lib/staleVersion";

const next = (f: string) => fs.readFileSync(path.join(process.cwd(), "node_modules/next/dist", f), "utf8");

describe("옛 화면 저장 알아보기", () => {
  it("설치된 Next.js 가 모르는 저장 함수에 이 글로 답하고, 화면은 그 글을 오류로 던진다", () => {
    expect(next("server/app-render/action-handler.js")).toContain(`fromStatic('${NEXT_ACTION_NOT_FOUND}', 'text/plain')`);
    const reducer = next("client/components/router-reducer/reducers/server-action-reducer.js");
    expect(reducer).toMatch(/unrecognizedActionHeader === '1'\) \{\s*throw [^\n]*new _unrecognizedactionerror\.UnrecognizedActionError/);
    expect(next("client/components/unrecognized-action-error.js")).toContain(`this.name = '${NEXT_UNRECOGNIZED_ACTION}'`);
    expect(reducer).toMatch(/contentType === 'text\/plain' \? await res\.text\(\)/);
  });
  it("모르는 저장 함수·화면 조각 못 받음만 새 버전으로 본다", () => {
    const un = new Error('Server Action "40ab" was not found on the server.');
    un.name = NEXT_UNRECOGNIZED_ACTION;
    expect(isStaleVersion(un)).toBe(true);
    expect(isStaleVersion(new Error(NEXT_ACTION_NOT_FOUND))).toBe(true);
    const chunk = new Error("Loading chunk 123 failed.");
    expect(isStaleVersion(chunk)).toBe(true);
    // 저장되지 않은 것이 확실한 것은 앞의 둘뿐이다: 화면 조각은 저장이 끝난 뒤 새 화면을 그리다 못 받기도 한다
    expect([un, new Error(NEXT_ACTION_NOT_FOUND), chunk].map(isNotRun)).toEqual([true, true, false]);
    const named = new Error("x");
    named.name = "ChunkLoadError";
    expect(isStaleVersion(named)).toBe(true);
    expect(isStaleVersion(new Error("Failed to fetch"))).toBe(false);
    expect(isStaleVersion(new Error("An unexpected response was received from the server."))).toBe(false);
    expect(isStaleVersion("Server action not found.")).toBe(false);
  });
  it("안내는 사용자가 정한 글, 오류 화면·줄 저장·줄 추가가 함께 쓴다", () => {
    expect(STALE_MSG).toBe("새 버전이 나왔습니다. 새로고침 뒤 다시 저장해 주세요.");
    const src = (f: string) => fs.readFileSync(path.join(process.cwd(), f), "utf8");
    // 두 오류 화면은 같은 안내·같은 「적던 내용 다시 채우기」 표시를 쓴다
    for (const f of ["src/app/error.tsx", "src/app/global-error.tsx"]) expect(src(f)).toContain("<OopsBody error={error} />");
    const oops = src("src/components/OopsBody.tsx");
    expect(oops).toMatch(/isStaleVersion\(error\)/);
    const cells = src("src/components/LineCells.tsx");
    expect(cells).toMatch(/if \(isStaleVersion\(e\)\) markStaleRows\(\)/); // 적던 내용을 새로고침 너머로 넘긴다(tests/row-keep.test.ts)
    // 돌지 않은 것이 확실할 때만 「다시 저장」을 안내하고, 나머지는 저장됐는지 서버에 묻는다. 수정·등록·업체명 저장이 이 길 하나를 쓴다
    expect(cells).toMatch(/isNotRun\(e\) \? \{ ok: false, msg: STALE_MSG \} : undefined/);
    // 로그인이 풀리면 이동이 오류로 던져진다: 삼키면 로그인 화면으로 가지 못하고 연결 오류로 알린다
    expect(next("client/components/router-reducer/reducers/server-action-reducer.js")).toMatch(/reject\(\(0, _redirect\.getRedirectError\)/);
    expect(cells).toMatch(/if \(isRedirectError\(e\)\) \{\s*s\.away\(\);\s*throw e;/);
    expect(cells.match(/await sendOne\(/g)).toHaveLength(2);
    expect(src("src/components/NewLineRows.tsx").match(/await sendOne\(/g)).toHaveLength(1);
    // 오류 화면은 적던 내용 다시 채우기 표시를 그대로 남긴다(FormKeeper)
    expect(oops).toMatch(/markRetry\(\);\s+if \(stale\) markStale\(\);/);
    // 저장됐는지 모를 때(화면 조각 못 받음)는 다시 저장하라고 먼저 말하지 않는다. 보관하지 않는 칸도 알린다
    expect(oops.match(/\{STALE_DO\}/g)).toHaveLength(1);
    expect(oops).toContain("비밀번호와 첨부 파일은 보관하지 않으니");
  });
});
