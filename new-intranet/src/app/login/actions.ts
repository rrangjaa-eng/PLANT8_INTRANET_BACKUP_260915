"use server";
import { audit, pruneAudit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { getMemberById, verifyLogin } from "@/lib/repo/members";
import { endSession, startSession } from "@/lib/session";
import { qs, safePath, str } from "@/lib/form";
import { run } from "@/lib/action";
import { homePath } from "@/lib/device";
import { logError } from "@/lib/log";
import { pruneSoon } from "@/lib/repo/paymentFiles";

export async function loginAction(fd: FormData) {
  return run(fd, async () => {
    const id = str(fd, "id", 45);
    const pass = String(fd.get("pass") ?? "");
    const next = safePath(str(fd, "next", 1000), "");
    const back = (error: string) => "/login" + qs({ next, error });
    if (!id || !pass) redirect(back("아이디와 비밀번호를 입력해 주세요."));
    const known = await getMemberById(id);
    const m = await verifyLogin(id, pass);
    if (!m) {
      // 아이디 칸에 비밀번호를 잘못 적는 일이 있어, 등록된 아이디일 때만 아이디를 남긴다
      await audit(
        known ? known : { neo_id: "-" },
        { kind: "login", action: "로그인 실패", num: known?.neo_no, title: known ? `${known.neo_name} (${known.neo_id})` : "등록되지 않은 아이디", note: known ? "비밀번호가 맞지 않거나 로그인이 막힌 계정" : "없는 아이디로 로그인 시도" },
      );
      redirect(back("아이디 또는 비밀번호가 맞지 않습니다."));
    }
    await startSession(m.neo_no);
    await audit(m, { kind: "login", action: "로그인", num: m.neo_no, title: `${m.neo_name} (${m.neo_id})` });
    // 보관 기간이 지난 변경 기록을 지운다(열람 1년·나머지 5년, lib/audit KEEP). 못 지워도 로그인은 그대로
    await pruneAudit().catch((e) => logError("audit", "지난 변경 기록을 지우지 못함", e));
    // 지난 첨부 파일은 보관 공간이 느릴 수 있어 로그인 응답을 보낸 뒤 지운다
    after(pruneSoon);
    // 첫 화면은 화면 모양과 같은 기준(폭 760px)으로: 좁으면 결재 대기, 넓으면 프로젝트 목록. 폭을 모르면 기기 종류로 정한다
    const narrow = str(fd, "narrow", 1);
    redirect(next || (narrow === "1" ? "/inbox" : narrow === "0" ? "/projects" : await homePath()));
  }, "/login", { duringCutover: true });
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}
