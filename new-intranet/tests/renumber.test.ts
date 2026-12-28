/** 전환 때 바뀐 프로젝트 번호 알림: 기록 글과 읽기가 한 벌인가, 볼 수 있는 사람에게만 30일 보이는가 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dbUp } from "./dbUp";
import { exec, nowKst, pool, tx, type Db } from "@/lib/db";
import { applySchema } from "@/lib/schema";
import { oldCodeText, readRenumber, renumberDetail, RENUMBER_KIND } from "@/lib/renumber";
import { recentRenumbered } from "@/lib/repo/renumber";
import { COMMON, type Member } from "@/lib/roles";

describe("번호부여 기록 글", () => {
  it("쓴 글에서 예전·새 번호를 그대로 읽는다", () => {
    expect(readRenumber(renumberDetail({ oldCode: "27003", newCode: "27015", holder: 12, name: "가 행사" }))).toEqual({ oldCode: "27003", oldKnown: true, newCode: "27015" });
    expect(readRenumber(renumberDetail({ oldCode: "", newCode: "27016", holder: null, name: "나 → 새 번호 1" }))).toEqual({ oldCode: "", oldKnown: true, newCode: "27016" });
    // 여섯 자리로 적힌 옛 번호: 겹친 상대는 없지만 번호는 있었다
    expect(readRenumber(renumberDetail({ oldCode: "270002", newCode: "27017", holder: null, name: "다" }))).toEqual({ oldCode: "270002", oldKnown: true, newCode: "27017" });
    expect(readRenumber("다른 글")).toBeNull();
    expect(renumberDetail({ oldCode: "", newCode: "27018", holder: null, name: "긴 이름", cut: "끝말" })).toContain("「끝말」");
  });
  it("전에 적은 「번호 없음」 기록은 정말 번호가 없었다고 단정하지 않는다", () => {
    const old = readRenumber("번호 없음 → 새 번호 27017: 다")!;
    expect(old).toEqual({ oldCode: "", oldKnown: false, newCode: "27017" });
    expect(oldCodeText(old)).toBe("예전 번호 기록 없음");
    expect(oldCodeText(readRenumber(renumberDetail({ oldCode: "", newCode: "27016", holder: null, name: "나" }))!)).toBe("번호 없음");
    expect(oldCodeText({ oldCode: "27003", oldKnown: true })).toBe("[27003]");
  });
});

let up = false;
beforeAll(async () => {
  up = await dbUp();
  if (up) await applySchema(pool());
});
afterAll(async () => { await pool().end(); });

const who = (neo_subteam: string) => ({ neo_id: "__t_ren", neo_name: "시험", neo_subteam, neo_manager: "" }) as unknown as Member;
const ago = (days: number) => nowKst(new Date(Date.now() - days * 86400_000));

describe("바뀐 번호 알림 (로컬 DB)", () => {
  /** 넣은 자료는 되돌린다 */
  const inTx = async (fn: (c: Db) => Promise<void>) => {
    const undo = new Error("되돌림");
    await tx(async (c) => { await fn(c); throw undo; }).catch((e) => { if (e !== undo) throw e; });
  };
  const project = async (c: Db, name: string, subteam: string, common: string) =>
    (await exec("INSERT INTO fone_project (project_name, subteam, common_project) VALUES (?, ?, ?)", [name, subteam, common], c)).insertId;
  const note = (c: Db, pk: number, detail: string, at: string, kind = RENUMBER_KIND) =>
    exec("INSERT INTO app_sync_log (run_at, kind, tbl, pk, detail) VALUES (?, ?, 'fone_project', ?, ?)", [at, kind, String(pk), detail], c);

  it("내 팀·공통 프로젝트만, 30일 안의 것만, 같은 프로젝트는 마지막 기록만 보인다", async (t) => {
    if (!up) return t.skip();
    await inTx(async (c) => {
      const mine = await project(c, "[27016] 우리 행사", "__시험1팀", "team");
      const other = await project(c, "[27017] 남의 행사", "__시험2팀", "team");
      const common = await project(c, "[27015] 공통 행사", "__시험2팀", COMMON);
      const old = await project(c, "[27018] 오래된 행사", "__시험1팀", "team");
      const d = (oldCode: string, newCode: string) => renumberDetail({ oldCode, newCode, holder: 1, name: "x" });
      await note(c, mine, d("27003", "27014"), ago(5));
      await note(c, mine, d("27003", "27016"), ago(2));
      await note(c, mine, "새 인트라넷에서 지웠던", ago(1), "삭제안함");
      await note(c, other, d("27004", "27017"), ago(2));
      await note(c, common, d("27005", "27015"), ago(29));
      await note(c, old, d("27006", "27018"), ago(31));
      const seen = async (m: Member) => (await recentRenumbered(m, new Date(), c)).filter((r) => [mine, other, common, old].includes(r.pro_num)).map((r) => [r.oldCode, r.newCode, r.project_name]);
      expect(await seen(who("__시험1팀"))).toEqual([["27005", "27015", "[27015] 공통 행사"], ["27003", "27016", "[27016] 우리 행사"]]);
      expect((await seen(who("경영관리"))).map((x) => x[1])).toEqual(["27015", "27016", "27017"]);
    });
  });
});
