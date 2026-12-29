"use client";
import { ClashNote } from "./ClashNote";
import { GoneOption } from "./GoneOption";
import { useKeptValue } from "./keepGroup";
import { MGMT_SUBTEAMS } from "@/lib/roles";
import { sameTeamPick, type TeamPick } from "@/lib/sameSaved";

/**
 * 직원 양식의 팀·팀장 여부. 「팀장」은 고른 팀의 팀장이라는 뜻이라 한 덩어리로 합친다:
 * 따로 합치면 한 사람이 팀을 옮기고 다른 사람이 팀장으로 정했을 때 아무도 정하지 않은 팀의 팀장이 됐다(5차 검토 19).
 */
export function TeamFields({ teams, ...now }: TeamPick & { teams: string[] }) {
  const say = (v: TeamPick) => `${v.team || "팀 고르지 않음"} · ${v.leader ? "팀장" : "팀장아님"}`;
  const { box, val, setVal, clash, take } = useKeptValue<TeamPick>({ key: "team", now, same: sameTeamPick, tell: (v) => `팀·팀장 여부: ${say(v)}` });
  const own = { "data-keep-own": "", "data-clash": clash ? "1" : undefined };
  return (
    <>
      <label className="label" htmlFor="mb-team">팀</label>
      <span {...own}>
        <input type="hidden" ref={box as React.Ref<HTMLInputElement>} />
        <select id="mb-team" name="neo_subteam" value={val.team} onChange={(e) => setVal({ ...val, team: e.target.value })} required>
          <option value="">선택</option>
          <GoneOption value={val.team} list={teams} name={val.team} />
          {teams.map((t) => <option key={t}>{t}</option>)}
        </select>
        <small className="muted"> 국은 팀에 따라 정해집니다 (대표·관리팀은 경영관리, 나머지는 기획실).</small>
      </span>
      <label className="label" htmlFor="mb-role">팀장 여부</label>
      <span {...own}>
        <select id="mb-role" name="neo_leader" value={val.leader} onChange={(e) => setVal({ ...val, leader: e.target.value })}>
          <option value="">팀장아님</option>
          <option value="Y">팀장</option>
        </select>
        <small className="muted"> 고른 팀의 팀장이 됩니다. {MGMT_SUBTEAMS.join("·")}은 「팀장」이면 자기 건이 그 단계까지 바로 넘어갑니다.</small>
      </span>
      {clash && <div className="full"><ClashNote box={box} label="팀·팀장 여부" other={say(clash)} onTake={take} /></div>}
    </>
  );
}
