"use server";
import { redirect } from "next/navigation";
import { requireAdminTeam } from "@/lib/session";
import { str, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { audit } from "@/lib/audit";
import { cancelCutover, requestCutover } from "@/lib/cutover";

const PAGE = "/settings/sync";

export async function requestCutoverAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    if (str(fd, "confirm") !== "전환") redirect(withMsg(PAGE, "확인 칸에 「전환」이라고 적어야 예약됩니다. 아무것도 바뀌지 않았습니다.", "error"));
    const o = { keepSettings: fd.get("keepSettings") === "Y", keepPasswords: fd.get("keepPasswords") === "Y", keepLogs: fd.get("keepLogs") === "Y", keepAccounts: fd.get("keepAccounts") === "Y" };
    const bad = await requestCutover(me, o);
    if (bad) redirect(withMsg(PAGE, bad, "error"));
    await audit(me, {
      kind: "setting", action: "수정", title: "전환 예약",
      note: `설정 ${o.keepSettings ? "유지" : "지움"}, 비밀번호 ${o.keepPasswords ? "유지" : "예전 것으로"}, 기록 ${o.keepLogs ? "유지" : "지움"}, 업체 계좌 ${o.keepAccounts ? "유지" : "예전 것으로"}`,
    });
    redirect(withMsg(PAGE, "전환을 예약했습니다. 다음 자동 가져오기 때(최대 15분 안) 실행됩니다. 이 화면을 새로 고치면 진행 상태가 보입니다."));
  }, PAGE);
}

export async function cancelCutoverAction(fd: FormData) {
  return run(fd, async () => {
    const me = await requireAdminTeam();
    const ok = await cancelCutover();
    if (ok) await audit(me, { kind: "setting", action: "수정", title: "전환 예약 취소" });
    redirect(withMsg(PAGE, ok ? "전환 예약을 취소했습니다." : "이미 시작되어 취소할 수 없습니다.", ok ? "msg" : "error"));
  }, PAGE);
}
