"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { getMemberById, LOGIN_TRIES, recentLoginFailures, verifyLogin } from "@/lib/repo/members";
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
    // 비밀번호를 연달아 틀리면 잠시 막는다 (맞는 비밀번호를 넣어도 풀릴 때까지 기다려야 한다)
    const known = await getMemberById(id);
    if ((await recentLoginFailures(known?.neo_id ?? "-")) >= (known ? LOGIN_TRIES.known : LOGIN_TRIES.unknown))
      redirect(back(`로그인을 여러 번 틀려 잠시 막았습니다. ${LOGIN_TRIES.minutes}분 뒤에 다시 해 주세요. 비밀번호를 잊었으면 관리팀에 새 비밀번호를 요청해 주세요.`));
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
    redirect(next || "/projects");
  }, "/login", { duringCutover: true });
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}
