"use client";

/**
 * 직원현황의 「저장」 단추. 팀장으로 지정하려는 팀에 이미 다른 팀장이 있으면 바꿀지 먼저 묻는다.
 * 한 팀에 팀장이 둘이면 결재가 한 명에게만 가므로, 저장하면 서버가 먼저 있던 팀장을 「팀장아님」으로 바꾼다.
 * leaders: 팀 이름 → 지금 팀장(로그인이 허용된 사람, 관리팀·대표 제외). selfNo: 고치고 있는 직원 번호(새 직원이면 0).
 */
export function LeaderSave({ leaders, selfNo }: { leaders: Record<string, { no: number; name: string }[]>; selfNo: number }) {
  return (
    <button
      className="btn primary"
      type="submit"
      onClick={(e) => {
        const f = e.currentTarget.form;
        if (!f) return;
        const fd = new FormData(f);
        const team = String(fd.get("neo_subteam") ?? "").trim();
        const blocked = String(fd.get("neo_auth") ?? "") === "0";
        const others = (leaders[team] ?? []).filter((l) => l.no !== selfNo);
        if (fd.get("neo_leader") !== "Y" || blocked || !others.length) return;
        const names = others.map((l) => l.name).join(", ");
        if (!window.confirm(`${team} 팀장은 지금 ${names} 님입니다.\n이 직원으로 바꾸시겠습니까?\n\n저장하면 ${names} 님은 「팀장아님」이 됩니다.`)) e.preventDefault();
      }}
    >
      저장
    </button>
  );
}
