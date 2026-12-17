"use server";
import { redirect } from "next/navigation";
import { requireAdminTeam } from "@/lib/session";
import { str, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { cancelCutover, requestCutover } from "@/lib/cutover";
import { dumpWhen } from "@/lib/syncDump";

const PAGE = "/settings/sync";

export async function requestCutoverAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    if (str(fd, "confirm") !== "전환") redirect(withMsg(PAGE, "확인 칸에 「전환」이라고 적어야 예약됩니다. 아무것도 바뀌지 않았습니다.", "error"));
    // 화면에 보여 준 마지막 자료(덤프). 그 사이 새 자료가 반영됐으면 requestCutover가 거절한다
    const shown = str(fd, "dump_ref");
    const bad = await requestCutover(me, shown);
    if (bad) redirect(withMsg(PAGE, bad, "error"));
    await audit(me, { kind: "setting", action: "수정", title: "전환 예약", note: `${dumpWhen(shown)} 예전 인트라넷 자료로. 설정·비밀번호·변경 기록·업체 계좌는 남기고 시험 자료는 비움` });
    redirect(withMsg(PAGE, `전환을 예약했습니다. ${dumpWhen(shown)} 예전 인트라넷 자료로 다음 자동 가져오기 때(최대 15분 안) 실행됩니다. 이 화면을 새로 고치면 진행 상태가 보입니다.`));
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
