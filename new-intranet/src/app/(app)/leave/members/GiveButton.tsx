import { ActionForm } from "@/components/ActionForm";
import { ConfirmButton } from "@/components/Confirm";
import { daysText, type Grant } from "@/lib/leaveRules";
import { dotDate } from "@/lib/leaveText";
import type { Member } from "@/lib/roles";
import { giveLeave } from "../actions";

/** 부여할 때가 된 연차를 부여하는 단추(직원별 표의 줄, 직원 화면). first: 시작할 때 남은 연차를 아직 입력하지 않은 직원(먼저 할 일은 그 입력이라 보조 단추로 둔다), ver: 확인한 장부의 지문(bookVer). 그사이 바뀌었으면 저장하지 않는다 */
export function GiveButton({ m, due, ver, back, mini, first }: { m: Pick<Member, "neo_no" | "neo_name">; due: (Grant & { key: string })[]; ver: string; back: string; mini?: boolean; first?: boolean }) {
  const what = due.map((g) => `${g.name} ${daysText(g.q)} (${dotDate(g.to)}까지)`).join("\n"), total = daysText(due.reduce((n, g) => n + g.q, 0));
  return (
    <ActionForm action={giveLeave} ver={ver} data-keep={`leave-give:${m.neo_no}`}>
      <input type="hidden" name="neo_no" value={m.neo_no} />
      <input type="hidden" name="back" value={back} />
      {due.map((g) => <input key={g.key} type="hidden" name="key" value={g.key} />)}
      <ConfirmButton className={`btn${first ? "" : " primary"}${mini ? " mini" : ""}`} ariaLabel={`${m.neo_name ?? ""} ${total} 부여`} message={`${m.neo_name ?? ""} 연차를 부여하시겠습니까?\n${what}${first ? "\n부여한 뒤에는 시작할 때 남은 연차를 입력할 수 없습니다." : ""}`}>{`${total} 부여`}</ConfirmButton>
    </ActionForm>
  );
}
