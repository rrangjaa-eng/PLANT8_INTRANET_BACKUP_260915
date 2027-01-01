/** 프로젝트 양식: 고른 클라이언트의 지난 담당자·장소 추천(A-24). 로컬 DB에 닿지 않으면 건너뛴다 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { dbUp } from "./dbUp";
import { exec, pool } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { clientPast } from "@/lib/repo/projects";
import { likeStart } from "./likeStart";

const who = vi.hoisted(() => ({ me: undefined as unknown }));
vi.mock("@/lib/session", () => ({ requireUser: async () => who.me }));

const m = (id: string, sub: string, o: Partial<Member> = {}): Member => ({ neo_no: 0, neo_id: id, neo_name: "시험", neo_team: "기획실", neo_subteam: sub, neo_manager: "", neo_auth: 1, neo_mail: null, ...o });
const mine = m("__tA24a", "__t팀A"), other = m("__tA24b", "__t팀B"), admin = m("__tA24c", "관리팀", { neo_team: "경영관리", neo_manager: "admin" });
let up = false;
const clear = () => exec("DELETE FROM fone_project WHERE writeid LIKE ?", [likeStart("__tA24")]);
beforeAll(async () => {
  up = await dbUp();
  if (!up) return;
  await clear();
  const add = (client: string, day: string, staff: string | null, place: string | null, team = "__t팀A") => exec(
    "INSERT INTO fone_project (project_name, client, client_kor, client_name, project_place, project_edate, writeid, subteam, common_project, project_date) VALUES ('__t', ?, '__t', ?, ?, ?, '__tA24a', ?, 'team', '2026.01.01')", [client, staff, place, day, team]);
  await add("__tC1", "2026-05-01", "시험가 과장", "시험홀 1층");
  await add("__tC1", "2026-07-01", "시험나 대리", "");
  await add("__tC1 ", "2026-06-01", "시험가과장 ", "시험 센터"); // 코드 끝 빈칸, 띄어쓰기만 다른 담당자
  await add("__tC1", "2026-08-01", null, "  ");
  await add("__tC1", "2026-09-01", "다른 팀 담당", "다른 팀 장소", "__t팀B");
  await add("__tC2", "2026-09-01", "다른 클라이언트 담당", "다른 곳");
});
afterAll(async () => { if (up) await clear(); await pool().end(); });

describe("지난 담당자·장소", () => {
  it("그 클라이언트의 것만, 최근 행사부터, 띄어쓰기만 다른 것은 하나로, 빈 것은 빼고", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await clientPast(mine, "__tC1")).toEqual({ staff: ["시험나 대리", "시험가과장"], places: ["시험 센터", "시험홀 1층"] });
  });
  it("볼 수 있는 프로젝트에서만 가져온다", async (ctx) => {
    if (!up) return ctx.skip();
    expect(await clientPast(other, "__tC1")).toEqual({ staff: ["다른 팀 담당"], places: ["다른 팀 장소"] });
    expect((await clientPast(admin, "__tC1")).staff).toEqual(["다른 팀 담당", "시험나 대리", "시험가과장"]);
  });
  it("클라이언트를 고르지 않았으면 비어 있다: 클라이언트 없는 프로젝트를 모두 모으지 않는다", async () => {
    expect(await clientPast(mine, " ")).toEqual({ staff: [], places: [] });
  });
  it("주소로도 같은 것을 준다. 다른 물음(업체명)은 그대로 배열이다", async (ctx) => {
    if (!up) return ctx.skip();
    who.me = mine;
    const { GET } = await import("@/app/(app)/partners/names/route");
    const ask = async (q: string) => (await GET(new Request(`http://in.app/partners/names?${q}`))).json();
    expect(await ask("client=__tC1")).toEqual(await clientPast(mine, "__tC1"));
    expect(await ask("q=")).toEqual([]);
  });
});
