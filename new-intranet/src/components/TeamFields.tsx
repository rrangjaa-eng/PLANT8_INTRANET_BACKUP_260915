"use client";
import { MGMT_SUBTEAMS } from "@/lib/roles";
import { FieldName } from "@/components/FieldName";
import { ClashNote } from "./ClashNote";
import { GoneOption } from "./GoneOption";
import { useKeptValue } from "./keepGroup";
import { sameTeamPick, type TeamPick } from "@/lib/sameSaved";

/**
 * 직원 양식의 팀·팀장 여부. 「팀장」은 고른 팀의 팀장이라는 뜻이라 한 덩어리로 합친다:
 * 따로 합치면 한 사람이 팀을 옮기고 다른 사람이 팀장으로 정했을 때 아무도 정하지 않은 팀의 팀장이 됐다(5차 검토 19).
 */
export function TeamFields({ teams, shut, ...now }: TeamPick & { teams: string[]; /** 고를 수 없는 팀 */ shut: string[] }) {
  const say = (v: TeamPick) => `${v.team || "팀 미선택"} · ${v.leader ? "팀장" : "팀장 아님"}`;
  const { box, val, setVal, clash, take } = useKeptValue<TeamPick>({ key: "team", now, same: sameTeamPick, tell: (v) => `팀·팀장 여부: ${say(v)}` });
  const own = { "data-keep-own": "", "data-clash": clash ? "1" : undefined };
  return (
    <>
      <label className="label" htmlFor="mb-team"><FieldName req>팀</FieldName></label>
      <span {...own}>
        <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
        <select id="mb-team" name="neo_subteam" value={val.team} onChange={(e) => setVal({ ...val, team: e.target.value })} required>
          <option value="">선택</option>
          <GoneOption value={val.team} list={teams} name={val.team} />
          {teams.map((t) => <option key={t} disabled={shut.includes(t)}>{t}</option>)}
        </select>
      </span>
      <label className="label" htmlFor="mb-role">팀장 여부</label>
      <span {...own}>
        <select id="mb-role" name="neo_leader" value={val.leader} onChange={(e) => setVal({ ...val, leader: e.target.value })}>
          <option value="">팀장 아님</option>
          <option value="Y">팀장</option>
        </select>
        {val.leader === "Y" && (MGMT_SUBTEAMS as readonly string[]).includes(val.team) && <small className="muted"> {val.team === "대표" ? "자기 페이먼트는 관리팀이 승인하면 대표 승인까지 끝납니다." : "자기 페이먼트는 관리팀 단계까지 자동으로 승인됩니다."}</small>}
      </span>
      {clash && <div className="full"><ClashNote box={box} label="팀·팀장 여부" other={say(clash)} onTake={take} /></div>}
    </>
  );
}
