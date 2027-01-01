"use client";
import { useEffect, useRef, useState } from "react";
import { keepsSeat, leaderKeyForSubteam, nameKey, noLeadText, roleTeam, sameName } from "@/lib/roles";
import { FieldName } from "@/components/FieldName";

/**
 * 직원 현황의 「저장」 단추. 팀장으로 지정하려는 팀에 이미 다른 팀장이 있으면 바꿀지 먼저 묻는다.
 * 한 팀에 팀장이 둘이면 결재가 한 명에게만 가므로, 저장하면 서버가 먼저 있던 팀장을 「팀장 아님」으로 바꾼다.
 * leaders: 팀장 값(nameKey) → 그 값이 적힌 직원(repo/members.teamLeaders: 저장 때 「팀장 아님」으로 바뀌는 사람과 같은 목록, 관리팀·대표 제외).
 * 이 목록의 번호를 함께 보내, 화면을 연 뒤 다른 사람이 팀장을 바꿨으면 서버가 저장하지 않고 다시 묻게 한다.
 * selfNo: 고치고 있는 직원 번호(새 직원이면 0).
 */
export function LeaderSave({ leaders, selfNo, edit }: { edit: boolean; leaders: Record<string, { no: number; name: string }[]>; selfNo: number }) {
  return (
    <>
    <input type="hidden" name="_leaders" value={JSON.stringify(Object.fromEntries(Object.entries(leaders).map(([k, v]) => [k, v.map((l) => l.no)])))} />
    <button
      className="btn primary"
      type="submit"
      onClick={(e) => {
        const f = e.currentTarget.form;
        if (!f) return;
        const fd = new FormData(f);
        const team = String(fd.get("neo_subteam") ?? "").trim();
        const blocked = String(fd.get("neo_auth") ?? "") === "0";
        const others = (leaders[nameKey(leaderKeyForSubteam(team))] ?? []).filter((l) => l.no !== selfNo);
        if (fd.get("neo_leader") !== "Y" || blocked || !others.length) return;
        const names = others.map((l) => l.name).join(", ");
        if (!window.confirm(`${team} 팀장은 지금 ${names} 님입니다.\n이 직원으로 바꾸시겠습니까?\n\n저장하면 ${names} 님은 「팀장 아님」이 됩니다.`)) e.preventDefault();
      }}
    >
      {edit ? "저장" : "등록"}
    </button>
    </>
  );
}

/**
 * 지금 팀장인 직원을 차단·팀 옮김·팀장 아님으로 바꾸려 하면, 저장하기 전에 멈출 결재 건수를 보이고 다음 팀장을 고르게 한다(불편-31).
 * 예전에는 저장한 뒤에야 결재 대기에 「팀장 없음」 건이 쌓였다. 서버도 같은 것을 지킨다(repo/members.updateMember 의 NEEDS_NEXT).
 * seat 이 없으면 비울 자리가 없다(다른 팀장·대표가 있거나 관리팀). lead: 관리팀·대표 팀의 하나뿐인 「팀장」이면 그 팀(members.soleLead).
 */
export function LeaderGap({ seat, waits, lead }: { seat: { key: string; team: string; next: { no: number; label: string }[] } | null; waits: { pays: number; projects: number } | null; lead: string | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [leaving, setLeaving] = useState(false);
  /** 자리는 비지 않지만 그 팀의 「팀장」이 없어짐: 관리팀·대표 승인은 그대로지만 그 팀 건의 팀장 결재를 할 사람이 없다 */
  const [noLead, setNoLead] = useState(false);
  useEffect(() => {
    const f = ref.current?.closest("form");
    if (!f) return;
    const look = () => {
      const fd = new FormData(f);
      const team = String(fd.get("neo_subteam") ?? "");
      const [leader, allowed] = [fd.get("neo_leader") === "Y", fd.get("neo_auth") !== "0"];
      const stays = !seat || keepsSeat(seat.key, { subteam: team, leader, allowed });
      setLeaving(!stays);
      setNoLead(stays && !!lead && !(leader && allowed && sameName(roleTeam(team), lead)));
    };
    look();
    f.addEventListener("change", look);
    return () => f.removeEventListener("change", look);
  }, [seat, lead]);
  const n = [waits?.pays ? `페이먼트 ${waits.pays}건` : "", waits?.projects ? `프로젝트 ${waits.projects}건` : ""].filter(Boolean).join(", ");
  return (
    <>
      <span ref={ref} hidden />
      {noLead && lead && (
        <div className="full flash block-note" role="status">
          <p className="m0">{noLeadText(lead)}</p>
        </div>
      )}
      {leaving && seat && (
        <div className="full flash block-note" role="status">
          {/* 이 안내를 보고 누른 저장이라는 표시. 이어받을 직원이 없는 자리는 이것이 있을 때만 비운다(updateMember 의 gapSeen) */}
          <input type="hidden" name="_gap" value="Y" />
          <p className="m0">
            {n ? `이 직원이 승인할 차례인 ${n}이 있습니다.` : "지금 이 직원이 승인할 건은 없습니다."}{" "}
            {seat.next.length ? "다음 팀장을 선택하면 새 팀장이 이어서 결재합니다." : `${seat.team}에 이어받을 직원이 없습니다. 저장하면 새로 정할 때까지 결재가 보류됩니다.`}
          </p>
          {seat.next.length > 0 && (
            <label className="inline mt12">
              <FieldName req>다음 {seat.team} 팀장</FieldName>
              <select name="neo_next" required defaultValue="">
                <option value="" disabled>선택</option>
                {seat.next.map((x) => <option key={x.no} value={x.no}>{x.label}</option>)}
                <option value="later">나중에 정함 (그때까지 결재 보류)</option>
              </select>
            </label>
          )}
        </div>
      )}
    </>
  );
}
