"use server";
import { redirect } from "next/navigation";
import { requireAdminTeam } from "@/lib/session";
import { all, str, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { audit, recentEditors } from "@/lib/audit";
import { ackOldInput, cancelCutover, CUTOVER_QUIET_MIN, getSyncState, requestCutover } from "@/lib/cutover";
import { dumpWhen } from "@/lib/syncDump";

const PAGE = "/settings/sync";

export async function requestCutoverAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    if (str(fd, "confirm") !== "전환") redirect(withMsg(PAGE, "확인 칸에 「전환」이라고 적어야 예약됩니다. 아무것도 바뀌지 않았습니다.", "error"));
    // 화면에 보여 준 마지막 자료(덤프). 그 사이 새 자료가 반영됐으면 requestCutover가 거절한다
    const shown = str(fd, "dump_ref");
    // 화면을 연 뒤 저장을 시작한 사람이 있으면 알지 못한 채 막게 된다. 지금 명단으로 다시 보고, 화면에 없던 사람이 있으면 새 명단을 보이고 다시 묻는다
    const seen = all(fd, "editor");
    // 이미 시작한 저장이 모두 끝난 뒤, 새 저장이 들어올 수 없는 상태에서 본다(requestCutover)
    const bad = await requestCutover(me, shown, async (db) => {
      const fresh = (await recentEditors(CUTOVER_QUIET_MIN, db)).filter((e) => !seen.includes(e.id));
      return fresh.length ? `이 화면을 연 뒤 ${fresh.map((e) => e.name).join(", ")}님이 새 인트라넷에서 저장했거나 저장을 시도했습니다. 예약하지 않았습니다. 아래 새 명단을 확인하고, 그대로 예약하려면 다시 눌러 주세요.` : null;
    });
    if (bad) redirect(withMsg(PAGE, bad, "error"));
    await audit(me, { kind: "setting", action: "수정", title: "전환 예약", note: `${dumpWhen(shown)} 예전 인트라넷 자료로. 설정·비밀번호·변경 기록·업체 계좌는 남기고 시험 자료는 비움` });
    redirect(withMsg(PAGE, `전환을 예약했습니다. ${dumpWhen(shown)} 예전 인트라넷 자료로 다음 자동 가져오기 때(보통 15분 안) 시작합니다. 앞 가져오기가 길어지거나 실패하면 늦어질 수 있고, 그동안 저장은 막혀 있습니다. 많이 늦으면 예약을 취소할 수 있습니다. 이 화면을 새로 고치면 진행 상태가 보입니다.`));
    // 「멈춤」일 때도 다시 예약할 수 있어야 한다(그동안 다른 저장은 막혀 있다). 예약·진행 중 겹침은 requestCutover가 거른다
  }, PAGE, { duringCutover: true });
}

export async function cancelCutoverAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const ok = await cancelCutover();
    if (ok) await audit(me, { kind: "setting", action: "수정", title: "전환 예약 취소" });
    redirect(withMsg(PAGE, ok ? "전환 예약을 취소했습니다." : "이미 시작되어 취소할 수 없습니다.", ok ? "msg" : "error"));
  }, PAGE, { duringCutover: true });
}

/** 전환 뒤 예전 인트라넷 입력 경고를 확인했다고 적는다(입력한 직원에게 다시 입력하게 한 뒤). 한 달 뒤 정리는 확인하지 않은 경고만 멈춘다 */
export async function ackOldInputAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const ok = await ackOldInput(str(fd, "ref"), `${me.neo_name} (${me.neo_id})`);
    if (!ok) redirect(withMsg(PAGE, "그사이 예전 인트라넷에 새 입력이 들어와 경고 내용이 바뀌었습니다. 새로 보이는 내용을 보고 다시 확인해 주세요.", "error"));
    await audit(me, { kind: "setting", action: "수정", title: "전환 뒤 예전 인트라넷 입력 확인함", note: (await getSyncState())?.old_input_ack_note ?? undefined });
    redirect(withMsg(PAGE, "확인함으로 적었습니다. 이 뒤 새 입력이 들어오면 경고가 다시 보입니다."));
  }, PAGE, { duringCutover: true });
}
