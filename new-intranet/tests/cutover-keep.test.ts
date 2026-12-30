/**
 * 「전환 때 그대로 남는 것」은 src/lib/cutover.ts CUTOVER_KEEP_LIST 한 곳에서 정한다.
 * 화면 글·README 표를 따로 적다가 사용 중지 표시(비용 분류·법인카드)가 빠졌다. 새 표를 만들고 남는지 지워지는지 정하지 않은 것도 여기서 걸린다.
 */
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CUTOVER_KEEP, CUTOVER_KEEP_LIST, CUTOVER_WIPE } from "@/lib/cutover";
import { schemaFiles } from "@/lib/schema";

const read = (f: string) => fs.readFileSync(path.resolve(__dirname, "..", f), "utf8");
const keep = CUTOVER_KEEP_LIST.flatMap((x) => x.tables);
const wipe = [...new Set(CUTOVER_WIPE.map((x) => x.table))]; // 한 표에서 칸마다 따로 비우기도 한다(app_file)
/** 사람이 입력한 자료가 아니라 가져오기·전환·로그인이 스스로 쓰는 표. 화면에 「남는 것」으로 보일 까닭이 없다 */
const INNER = [
  "app_cafe24_check", "app_cafe24_row", // cafe24 자료 번호 기록: 전환이 새로 적는다
  "app_cutover", "app_cutover_pass", "app_sync_state", "app_sync_take", "app_partner_account_keep", // 전환·가져오기 상태
  "app_migration", "app_session_cut",
  "app_save_running", "app_saver", // 저장 관문이 쓰는 「지금 저장 중」·「최근 저장한 사람」
];

describe("전환 때 남는 것", () => {
  it("화면 글은 목록에서 만들고, 사용 중지 표시(비용 분류·법인카드)가 들어 있다", () => {
    expect(CUTOVER_KEEP).toBe(CUTOVER_KEEP_LIST.map((x) => x.label).join(", "));
    expect(CUTOVER_KEEP).toContain("비용 분류·법인카드의 사용 중지 표시");
    expect(keep).toEqual(expect.arrayContaining(["app_cate_off", "app_card_off"]));
  });
  it("README 전환 표의 「그대로 남음」 줄이 목록과 같다(이름과 표 모두)", () => {
    const row = read("README.md").split("\n").find((l) => l.startsWith("| 그대로 남음 |"))!;
    for (const x of CUTOVER_KEEP_LIST) expect(row, x.label).toContain(x.label);
    expect([...new Set([...row.matchAll(/`(app_[a-z0-9_]+)`/g)].map((m) => m[1]))].sort()).toEqual([...keep].sort());
  });
  it("전환 명령(deploy/cutover.sh)의 안내도 목록과 같다", () => {
    const say = read("deploy/cutover.sh").split("\n").filter((l) => l.includes("그대로 남"));
    expect(say).toHaveLength(1);
    expect(say[0]).toContain(`그대로 남는 것: ${CUTOVER_KEEP}. 업체의 은행·계좌번호·예금주도 예전 인트라넷 것으로 바뀝니다.`);
  });
  it("새 표(app_*)마다 남음·지움·내부용 가운데 하나로 정해져 있다", () => {
    const now = new Set<string>();
    for (const { statements } of schemaFiles())
      for (const s of statements) {
        const made = s.match(/^\s*CREATE TABLE (?:IF NOT EXISTS )?`?(app_\w+)/im), gone = s.match(/^\s*DROP TABLE (?:IF EXISTS )?`?(app_\w+)/im);
        if (made) now.add(made[1]);
        if (gone) now.delete(gone[1]);
      }
    const said = [...keep, ...wipe, ...INNER];
    expect(new Set(said).size).toBe(said.length); // 두 곳에 함께 적힌 표가 없다
    expect(said.sort()).toEqual([...now].sort());
  });
  it("남는 것을 손으로 다시 적지 않는다: 화면·저장·가져오기 작업은 CUTOVER_KEEP 을 쓴다", () => {
    for (const f of ["src/app/(app)/settings/sync/page.tsx", "src/app/(app)/settings/sync/actions.ts", "scripts/sync-job.ts"]) {
      expect(read(f), f).toContain("${CUTOVER_KEEP}");
      expect(read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ""), f).not.toMatch(/(설정|비밀번호)·(비밀번호·)?변경 기록·업체 계좌/);
    }
  });
});
