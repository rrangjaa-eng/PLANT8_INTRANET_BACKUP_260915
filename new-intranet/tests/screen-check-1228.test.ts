/** 5차 고침 뒤 화면 확인에서 나온 것이 되풀이되지 않게 본다 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { FormError, GoneForm, StaleForm } from "@/lib/form";
import { STALE_MSG } from "@/lib/staleVersion";
import { STALE_ROW, STALE_SAVE } from "@/lib/ver";

const src = (f: string) => readFileSync(f, "utf8");

describe("지워진 자료의 화면으로 되돌리지 않는다", () => {
  const e = new GoneForm("없는 자료입니다.", "/reserve/7", "/reserve?tab=each");
  it("그 자료의 화면에서 온 저장만 목록으로 보낸다", () => {
    expect(e.backFrom("/reserve/7")).toBe("/reserve?tab=each");
    expect(e.backFrom("/reserve/7?a=1#x")).toBe("/reserve?tab=each");
    expect(e.backFrom("/reserve/bill/3")).toBe("/reserve/bill/3");
    expect(e.backFrom("/reserve/70")).toBe("/reserve/70");
    expect(e).toBeInstanceOf(StaleForm);
    expect(e).toBeInstanceOf(FormError);
  });
  it("주소 조건으로 여는 화면은 그 조건까지 같을 때만 보내고, 보던 달은 그대로 둔다", () => {
    const c = new GoneForm("없는 일정입니다.", "/inbox?tab=cal&open=7", "/inbox?tab=cal");
    expect(c.backFrom("/inbox?tab=cal&ym=2026-11&open=7")).toBe("/inbox?tab=cal&ym=2026-11");
    for (const other of ["/inbox?tab=cal&ym=2026-11&open=8", "/inbox?tab=cal", "/inbox"]) expect(c.backFrom(other)).toBe(other);
  });
  it("run 이 그 규칙을 쓰고, 상세 화면이 목록으로 옮기는 리저브 저장은 모두 GoneForm 을 던진다", () => {
    expect(src("src/lib/action.ts")).toMatch(/e instanceof GoneForm \? e\.backFrom\(back\)/);
    expect(src("src/lib/repo/reserve.ts")).not.toMatch(/"이미 (지운|삭제한|삭제된) (리저브 )?(계산서|PO별 리저브)입니다\."/);
  });
});

it("새 버전 때문에 저장되지 않았으면 다시 저장하라고 알리고, 화면을 말없이 새로 열지 않는다", () => {
  expect(STALE_MSG).toMatch(/새 버전.*다시 저장해 주세요/);
  for (const f of ["RowToasts.tsx", "useAsk.ts"]) expect(src(`src/components/${f}`), f).toContain("staleNotice(e) ||");
  expect(src("src/components/FormKeeper.tsx")).not.toContain("location.reload(");
});

it("겹친 칸이 없을 수도 있으므로 노란 칸이 있다고 잘라 말하지 않는다", () => {
  for (const m of [STALE_SAVE, STALE_ROW]) expect(m).toContain("그사이 다르게 바뀌었으면");
});

describe("이미 지워진 리저브는 적은 값보다 먼저 알린다", () => {
  const s = readFileSync("src/app/(app)/reserve/actions.ts", "utf8");
  it.each([["editBill", "needBill(", "billOf(fd)"], ["saveReserve", "needReserve(", "reserveOf(fd)"], ["saveUse", "needReserve(", "intOf("]])("%s", (fn, need, check) => {
    const at = s.indexOf(`export async function ${fn}(`), b = s.slice(at, s.indexOf("\n}\n", at));
    expect(b.indexOf(need)).toBeGreaterThan(0);
    expect(b.indexOf(need)).toBeLessThan(b.indexOf(check));
  });
});

it("목록 검색 줄은 다 못 들어갈 때 다음 줄로 넘어간다: 줄 바꿈을 막으면 메뉴를 펼친 좁은 창에서 화면 밖으로 나간다", () => {
  const own = [...src("src/app/globals.css").matchAll(/^ *form\.filters\.one(?: > label)? \{([^}]*)\}/gm)].map((m) => m[1]).join(" ");
  expect(own).toContain("min-width: min-content");
  expect(own).not.toContain("flex-wrap: nowrap");
});
