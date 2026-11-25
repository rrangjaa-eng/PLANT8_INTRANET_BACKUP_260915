"use server";
import { redirect } from "next/navigation";
import { verifyLogin } from "@/lib/repo/members";
import { endSession, startSession } from "@/lib/session";
import { qs, safePath, str } from "@/lib/form";
import { run } from "@/lib/action";

export async function loginAction(fd: FormData) {
  return run(fd, async () => {
    const id = str(fd, "id", 45);
    const pass = String(fd.get("pass") ?? "");
    const next = safePath(str(fd, "next", 1000), "");
    const back = (error: string) => "/login" + qs({ next, error });
    if (!id || !pass) redirect(back("아이디와 비밀번호를 입력해 주세요."));
    const m = await verifyLogin(id, pass);
    if (!m) redirect(back("아이디 또는 비밀번호가 맞지 않습니다."));
    await startSession(m.neo_no);
    redirect(next || "/projects");
  }, "/login");
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}
