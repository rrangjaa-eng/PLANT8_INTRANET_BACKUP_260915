"use server";
import { redirect } from "next/navigation";
import { requireAdminTeam } from "@/lib/session";
import { str, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { ackOldInput, cancelCutover, CUTOVER_KEEP, requestCutover } from "@/lib/cutover";
import { dumpWhen } from "@/lib/syncDump";

const PAGE = "/settings/sync";

export async function requestCutoverAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    if (str(fd, "confirm") !== "전환") redirect(withMsg(PAGE, "확인 칸에 「전환」이라고 적어야 예약됩니다. 아무것도 바뀌지 않았습니다.", "error"));
    // 화면에 보여 준 마지막 자료(덤프). 그 사이 새 자료가 반영됐으면 requestCutover가 거절한다
    const shown = str(fd, "dump_ref");
    const bad = await requestCutover(me, shown, str(fd, "seen"), (c) =>
      audit(me, { kind: "setting", action: "수정", title: "전환 예약", note: `${dumpWhen(shown)} 예전 인트라넷 자료로. 남기는 것: ${CUTOVER_KEEP}. 시험 자료는 비움` }, c));
    if (bad) redirect(withMsg(PAGE, bad, "error"));
    redirect(withMsg(PAGE, `전환을 예약했습니다. ${dumpWhen(shown)} 예전 인트라넷 자료로 다음 자동 가져오기 때(최대 15분 안) 실행됩니다. 이 화면을 새로 고치면 진행 상태가 보입니다.`));
    // 「멈춤」일 때도 다시 예약할 수 있어야 한다(그동안 다른 저장은 막혀 있다). 예약·진행 중 겹침은 requestCutover가 거른다
  }, PAGE, { duringCutover: true });
}

export async function cancelCutoverAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    // 화면이 본 그 예약만 취소한다. 그 사이 취소하고 새로 잡은 예약이면 cancelCutover 가 거절한다
    const bad = await cancelCutover(str(fd, "seen"), (c) => audit(me, { kind: "setting", action: "수정", title: "전환 예약 취소" }, c));
    if (bad) redirect(withMsg(PAGE, bad, "error"));
    redirect(withMsg(PAGE, "전환 예약을 취소했습니다."));
  }, PAGE, { duringCutover: true });
}

/** 전환 뒤 예전 인트라넷 입력 경고를 확인했다고 적는다(입력한 직원에게 다시 입력하게 한 뒤). 한 달 뒤 정리는 확인하지 않은 경고만 멈춘다 */
export async function ackOldInputAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const r = await ackOldInput(str(fd, "fp"), () => `${me.neo_name} (${me.neo_id})`, (c, note) =>
      audit(me, { kind: "setting", action: "수정", title: "전환 뒤 예전 인트라넷 입력 확인함", note }, c));
    if (r === "already") redirect(withMsg(PAGE, "다른 사람이 먼저 「확인함」으로 적었습니다. 처음 확인한 사람과 시각을 그대로 둡니다."));
    if (r === "waiting") redirect(withMsg(PAGE, "예전 인트라넷 비교를 아직 마치지 못해 확인함으로 적지 않았습니다. 다음 자동 가져오기 뒤에 내용을 보고 다시 눌러 주세요.", "error"));
    if (r === "changed") redirect(withMsg(PAGE, "그사이 예전 인트라넷에 입력이 바뀌어 경고 내용이 달라졌습니다. 새로 보이는 내용을 보고 다시 확인해 주세요.", "error"));
    redirect(withMsg(PAGE, "확인함으로 적었습니다. 이 뒤 새 입력이 들어오면 경고가 다시 보입니다."));
  }, PAGE, { duringCutover: true });
}
