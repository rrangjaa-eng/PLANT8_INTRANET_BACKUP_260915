"use client";
import { useEffect, useRef, useState } from "react";
import { CEO_SUBTEAM, keepsSeat, leaderKeyForSubteam, nameKey, ROLE_CEO, sameName } from "@/lib/roles";

/**
 * 직원 현황의 「저장」 단추. 팀장으로 지정하려는 팀에 이미 다른 팀장이 있으면 바꿀지 먼저 묻는다.
 * 한 팀에 팀장이 둘이면 결재가 한 명에게만 가므로, 저장하면 서버가 먼저 있던 팀장을 「팀장아님」으로 바꾼다.
 * leaders: 팀장 값(nameKey) → 그 값이 적힌 직원(repo/members.teamLeaders: 저장 때 「팀장아님」으로 바뀌는 사람과 같은 목록, 관리팀·대표 제외).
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
        if (!window.confirm(`${team} 팀장은 지금 ${names} 님입니다.\n이 직원으로 바꾸시겠습니까?\n\n저장하면 ${names} 님은 「팀장아님」이 됩니다.`)) e.preventDefault();
      }}
    >
      {edit ? "저장" : "등록"}
    </button>
    </>
  );
}

/**
 * 지금 팀장인 직원을 차단·팀 옮김·팀장아님으로 바꾸려 하면, 저장하기 전에 멈출 결재 건수를 보이고 다음 팀장을 고르게 한다(불편-31).
 * 예전에는 저장한 뒤에야 결재 대기에 「팀장 없음」 건이 쌓였다. 서버도 같은 것을 지킨다(repo/members.updateMember 의 NEEDS_NEXT).
 */
export function LeaderGap({ seat, waits }: { seat: { key: string; team: string; next: { no: number; label: string }[] }; waits: { pays: number; projects: number } }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [leaving, setLeaving] = useState(false);
  /** 대표가 자리는 지키면서 「팀장아님」이 됨: 대표 승인은 그대로지만 대표 팀 건의 팀장 결재를 할 사람이 없다 */
  const [noLead, setNoLead] = useState(false);
  useEffect(() => {
    const f = ref.current?.closest("form");
    if (!f) return;
    const look = () => {
      const fd = new FormData(f);
      const leader = fd.get("neo_leader") === "Y";
      const stays = keepsSeat(seat.key, { subteam: String(fd.get("neo_subteam") ?? ""), leader, allowed: fd.get("neo_auth") !== "0" });
      setLeaving(!stays);
      setNoLead(stays && !leader && sameName(seat.key, ROLE_CEO));
    };
    look();
    f.addEventListener("change", look);
    return () => f.removeEventListener("change", look);
  }, [seat.key]);
  const n = [waits.pays ? `페이먼트 ${waits.pays}건` : "", waits.projects ? `프로젝트 ${waits.projects}건` : ""].filter(Boolean).join(", ");
  return (
    <>
      <span ref={ref} hidden />
      {noLead && (
        <div className="full flash block-note" role="status">
          <p className="m0">대표 승인은 그대로 할 수 있습니다. 다만 「{CEO_SUBTEAM}」 팀에 팀장 결재를 할 사람이 없어져, 담당 팀이 「{CEO_SUBTEAM}」인 프로젝트와 그 페이먼트는 승인요청할 수 없게 됩니다.</p>
        </div>
      )}
      {leaving && (
        <div className="full flash block-note" role="status">
          {/* 이 안내를 보고 누른 저장이라는 표시. 이어받을 직원이 없는 자리는 이것이 있을 때만 비운다(updateMember 의 gapSeen) */}
          <input type="hidden" name="_gap" value="Y" />
          <p className="m0">
            {n ? `이 직원의 승인을 기다리는 ${n}이 있습니다.` : "지금 이 직원의 승인을 기다리는 건은 없습니다."}{" "}
            {seat.next.length ? "다음 팀장을 고르면 새 팀장이 이어서 결재합니다." : `${seat.team}에 이어받을 직원이 없습니다. 저장하면 새로 정할 때까지 결재가 멈춥니다.`}
          </p>
          {seat.next.length > 0 && (
            <label className="inline mt12">
              다음 {seat.team} 팀장
              <select name="neo_next" required defaultValue="">
                <option value="" disabled>선택</option>
                {seat.next.map((x) => <option key={x.no} value={x.no}>{x.label}</option>)}
                <option value="later">나중에 정함 (그때까지 결재가 멈춤)</option>
              </select>
            </label>
          )}
        </div>
      )}
    </>
  );
}
