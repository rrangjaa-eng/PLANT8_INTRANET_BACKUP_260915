/**
 * 리저브 화면의 단추를 누른 뒤 돌아갈 곳. backTo(fd, 기준)은 기준 화면(과 그 ?검색) 밖이면 기준으로 보낸다(form.ts).
 * 그래서 기준을 「/reserve」(현황)로 두면 「/reserve/7」(PO별 리저브) 화면의 「확정」·삭제가 늘 현황으로 튕겼다(12-25 설명서 화면 찍다 찾음).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { backTo } from "@/lib/form";

const src = readFileSync("src/app/(app)/reserve/actions.ts", "utf8");
const fd = (o: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) f.set(k, v); return f; };

describe("리저브 단추 뒤 돌아갈 곳", () => {
  it("기준이 그 화면이면 그 화면으로 돌아간다", () => {
    expect(backTo(fd({ back: "/reserve/7" }), "/reserve/7")).toBe("/reserve/7");
    expect(backTo(fd({ back: "/reserve/7" }), "/reserve")).toBe("/reserve"); // 기준이 다르면 튕긴다: 그래서 아래 검사
  });
  it("리저브 쓰기 동작은 현황(「/reserve」)을 기준으로 두지 않는다", () => {
    const bases = [...src.matchAll(/backTo\(fd, ([^)]*)\)/g)].map((m) => m[1]);
    expect(bases.length).toBeGreaterThan(0);
    expect(bases.filter((b) => b === '"/reserve"')).toEqual([]);
  });
  it("PO별 리저브 화면의 확정·삭제 폼은 reserve_id 를 보낸다", () => {
    const page = readFileSync("src/app/(app)/reserve/[id]/page.tsx", "utf8");
    for (const act of ["toggleUse", "removeUse", "correctUse"]) {
      const form = page.slice(page.indexOf(`action={${act}}`), page.indexOf("</ActionForm>", page.indexOf(`action={${act}}`)));
      expect(form).toContain('name="reserve_id"');
    }
  });
});
