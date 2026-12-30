import { ActionForm } from "@/components/ActionForm";
import { ConfirmButton } from "@/components/Confirm";
import { daysText, type Grant } from "@/lib/leaveRules";
import { dotDate } from "@/lib/leaveText";
import type { Member } from "@/lib/roles";
import { giveLeave } from "../actions";

/** 부여할 때가 된 연차를 부여하는 단추(직원별 표의 줄, 직원 화면). first: 시작할 때 남은 연차를 아직 입력하지 않은 직원 */
export function GiveButton({ m, due, back, mini, first }: { m: Pick<Member, "neo_no" | "neo_name">; due: (Grant & { key: string })[]; back: string; mini?: boolean; first?: boolean }) {
  const what = due.map((g) => `${g.name} ${daysText(g.q)} (${dotDate(g.to)}까지)`).join("\n");
  return (
    <ActionForm action={giveLeave}>
      <input type="hidden" name="neo_no" value={m.neo_no} />
      <input type="hidden" name="back" value={back} />
      {due.map((g) => <input key={g.key} type="hidden" name="key" value={g.key} />)}
      <ConfirmButton className={`btn primary${mini ? " mini" : ""}`} message={`${m.neo_name ?? ""} 연차를 부여하시겠습니까?\n${what}${first ? "\n부여한 뒤에는 시작할 때 남은 연차를 입력할 수 없습니다." : ""}`}>{`${daysText(due.reduce((n, g) => n + g.q, 0))} 부여`}</ConfirmButton>
    </ActionForm>
  );
}
