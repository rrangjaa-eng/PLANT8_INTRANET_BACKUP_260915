"use server";
import { redirect } from "next/navigation";
import { verifyLogin } from "@/lib/repo/members";
import { endSession, startSession } from "@/lib/session";
import { str } from "@/lib/form";

export async function loginAction(fd: FormData) {
  const id = str(fd, "id", 45);
  const pass = String(fd.get("pass") ?? "");
  if (!id || !pass) redirect("/login?error=" + encodeURIComponent("아이디와 비밀번호를 입력해 주세요."));
  const m = await verifyLogin(id, pass);
  if (!m) redirect("/login?error=" + encodeURIComponent("아이디 또는 비밀번호가 맞지 않습니다."));
  await startSession(m.neo_no);
  redirect("/projects");
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}
