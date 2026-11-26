"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { getMemberById, verifyLogin } from "@/lib/repo/members";
import { endSession, startSession } from "@/lib/session";
import { qs, safePath, str } from "@/lib/form";
import { run } from "@/lib/action";
import { homePath } from "@/lib/device";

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
    redirect(next || (await homePath()));
  }, "/login", { duringCutover: true });
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}
