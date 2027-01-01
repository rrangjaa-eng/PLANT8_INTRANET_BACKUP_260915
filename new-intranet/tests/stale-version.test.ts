/**
 * 배포 뒤 옛 화면에서 누른 저장 알아보기(src/lib/staleVersion.ts, 2026-12-28 사용자 결정).
 * 설치된 Next.js 가 실제로 그 글을 쓰는지 본다: Next.js 를 올려 글이 바뀌면 여기서 실패해 안내가 조용히 사라지지 않는다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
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
    // 두 오류 화면은 같은 안내·같은 「적던 내용 다시 채우기」 표시를 쓴다. data-oops 가 있어야 FormKeeper 가 오류 화면인지 안다
    for (const f of ["src/app/error.tsx", "src/app/global-error.tsx"]) expect(src(f), f).toMatch(/ data-oops="">\s*<OopsBody error=\{error\} \/>/);
    const oops = src("src/components/OopsBody.tsx");
    expect(oops).toMatch(/isStaleVersion\(error\)/);
    // 폼을 보내지 않는 저장이 오류를 받는 곳은 둘이다: 표의 줄(RowToasts.useRowAct)과 작은 창(useAsk)
    for (const f of ["RowToasts.tsx", "useAsk.ts"]) expect(src(`src/components/${f}`), f).toMatch(/staleNotice\(e\) \|\|/);
    for (const f of ["LineCells", "NewLineRows", "LineOrder"]) {
      expect(src(`src/components/${f}.tsx`), f).toMatch(/useRowAct\(\)/);
      expect(src(`src/components/${f}.tsx`), f).not.toMatch(/catch \(/);
    }
    // 새 버전인지 가리는 규칙은 lib/staleVersion 하나
    expect(src("src/components/FormKeeper.tsx")).not.toMatch(/unstable_isUnrecognizedActionError/);
    // 로그인이 풀리면 이동이 오류로 던져진다: 삼키면 로그인 화면으로 가지 못하고 연결 오류로 알린다(FormKeeper.movedAway)
    expect(next("client/components/router-reducer/reducers/server-action-reducer.js")).toMatch(/reject\(\(0, _redirect\.getRedirectError\)/);
    // 오류 화면은 적던 내용 다시 채우기 표시를 그대로 남긴다(FormKeeper)
    expect(oops).toMatch(/markRetry\(\);\s+setKept\(keptForm\(\)\);/); // 정말 적혀 있을 때만 「다시 채워집니다」라고 한다
    // 저장됐는지 모를 때(화면 조각 못 받음)는 다시 저장하라고 먼저 말하지 않는다. 보관하지 않는 칸도 알린다
    expect(oops.match(/\{STALE_DO\}/g)).toHaveLength(1);
    expect(oops).toContain("비밀번호와 첨부 파일은 보관하지 않으니");
  });
});

/** 새 버전 안내 뒤 적던 내용은 FormKeeper 한 곳이 새로고침 너머로 넘긴다(2026-12-28 사용자 결정 「새 버전 안내 + 입력 유지」) */
describe("새 버전이 나와 저장이 안 됐을 때 적던 내용", () => {
  const src = (f: string) => fs.readFileSync(path.join(process.cwd(), "src", f), "utf8");
  const fk = src("components/FormKeeper.tsx");
  it("새 버전 탓일 때만 새 버전 안내를 한다. 보낸 저장이 없는 화면은 떠날 때 적어 두지 않는다", async () => {
    vi.stubGlobal("document", { querySelector: () => null });
    vi.stubGlobal("location", { pathname: "/projects/1/lines" });
    const box: Record<string, string> = {};
    vi.stubGlobal("sessionStorage", { getItem: (k: string) => box[k] ?? null, setItem: (k: string, v: string) => void (box[k] = v), removeItem: (k: string) => void delete box[k] });
    const { keptForReload, staleNotice } = await import("@/components/FormKeeper");
    expect(staleNotice(new Error("Failed to fetch"))).toBe("");
    expect(keptForReload()).toBe(false);
    expect(staleNotice(new Error(NEXT_ACTION_NOT_FOUND))).toBe(STALE_MSG);
    expect(keptForReload()).toBe(false); // 적던 것이 없으면 적을 것도 없다
    expect(box).toEqual({});
    vi.unstubAllGlobals();
  });
  it("답이 끊겼으면 적어 두고도 「떠날까요?」를 묻는다: 창을 닫으면 적어 둔 것을 다시 열 수 없다. 새 버전 안내를 본 뒤에는 묻지 않는다", () => {
    const back = /return !!p && store\(KEY, [^;]*\) && ([^;]+);/.exec(fk)![1];
    const ask = (old: boolean, cuts: { size: number }) => !new Function("old", "cuts", `return ${back}`)(old, cuts);
    expect([ask(false, { size: 1 }), ask(true, { size: 1 }), ask(false, { size: 0 })]).toEqual([true, false, false]);
  });
  it("스스로 새로 열지 않고, 떠나는 순간의 것(안내 뒤에 더 적은 것까지)을 적는다. 적었을 때만 「떠날까요?」를 묻지 않는다", () => {
    expect(fk).not.toMatch(/location\.reload/);
    expect(fk).toMatch(/\[window, "pagehide", keptForReload\]/);
    expect(fk).toMatch(/if \(!\(old \|\| unsure\(\)\) \|\| location\.pathname === "\/login" \|\| document\.querySelector\("\[data-oops\]"\)\) return false;\s*const p = pack\(waiting && sentRec\?\.path !== "\/login" \? sentRec : null\);\s*return !!p && store\(/);
    expect(src("components/InputGuard.tsx")).toMatch(/if \(!leaveHeld\(\) && \(!isDirty\(\) \|\| keptForReload\(\)\)\) return;/);
    expect(src("components/tabStore.ts")).toMatch(/memory\.set\(key, JSON\.stringify\(value\)\);\s*return false;/); // 못 적는 브라우저에서는 그대로 묻는다
  });
  it("표의 줄은 줄 번호로 찾고 고치기 전 내용도 함께 넘긴다. 새 항목은 한 번용 표까지 넘기고 이미 등록된 것은 되살리지 않는다", () => {
    expect(src("components/LineCells.tsx")).toMatch(/key: `line:\$\{props\.num\}`,[\s\S]{0,200}orig: base\.vals, mine: v/);
    expect(src("components/NewLineRows.tsx")).toMatch(/key: "new-lines"[\s\S]{0,600}filter\(\(k\) => !registered\.has\(k\.once\)\)/);
  });
  it("표의 칸은 부품만 채운다(FormKeeper 의 칸별 채우기에 들지 않는다): 고치지 않은 줄이 옛 값으로 채워지지 않게", () => {
    for (const f of ["LineCells", "NewLineRows"]) expect(src(`components/${f}.tsx`), f).toMatch(/<tr [^>]*data-keep-own=""/);
    expect(fk).toMatch(/if \(el\.closest\("\[data-keep-own\]"\)\) continue;/);
  });
  it("저장된 것·버리기로 한 것·두 시간 지난 것·다른 화면의 것은 채우지 않는다", () => {
    expect(fk).toMatch(/KEY_LOGIN : KEY, null\);\s*keep\(\);/); // 보낼 때마다 새로 적는다
    expect(fk).toMatch(/how !== "saved" && \(hasErr \|\| back\)/);
    expect(fk).toMatch(/\[window, DROPPED, \(\) => held\.clear\(\)\]/);
    expect(fs.readFileSync("src/lib/keepForm.ts", "utf8")).toMatch(/MAX_AGE = 2 \* 60 \* 60 \* 1000/);
    expect(fk).toMatch(/inTime\(/);
    expect(fk).toMatch(/if \(r\.path !== pathname\) leaveOf\(r, /);
  });
});
