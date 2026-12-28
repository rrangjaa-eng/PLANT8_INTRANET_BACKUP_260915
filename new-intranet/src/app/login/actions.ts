"use server";
import { audit, LOGIN_FAIL, LOGIN_LOCKED, pruneAudit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { cutSessions, LOGIN_LOCK_AT, verifyLogin } from "@/lib/repo/members";
import { endSession, requireUser, startSession } from "@/lib/session";
import { qs, safePath, str } from "@/lib/form";
import { run } from "@/lib/action";
import { tx } from "@/lib/db";
import { headers } from "next/headers";
import { homePath } from "@/lib/device";
import { deviceName } from "@/lib/deviceName";
import { logError } from "@/lib/log";

const WRONG_MSG = `아이디 또는 비밀번호가 맞지 않습니다. 같은 아이디로 ${LOGIN_LOCK_AT}번 연달아 틀리면 계정이 잠깁니다.`;
const LOCKED_MSG = `비밀번호를 ${LOGIN_LOCK_AT}번 연달아 틀려 이 계정이 잠겼습니다. 관리팀에 잠금 풀기를 부탁해 주세요.`;

export async function loginAction(fd: FormData) {
  return run(fd, async () => {
    const id = str(fd, "id", 45);
    const pass = String(fd.get("pass") ?? "");
    const next = safePath(str(fd, "next", 1000), "");
    const back = (error: string) => "/login" + qs({ next, error });
    if (!id || !pass) redirect(back("아이디와 비밀번호를 입력해 주세요."));
    // 어느 기기에서 로그인했는지 기록에 함께 남긴다(불편-34)
    const device = `기기: ${deviceName((await headers()).get("user-agent"))}`;
    // 기록은 실패 횟수·마지막 로그인 시각과 한 트랜잭션으로 남긴다(verifyLogin)
    const r = await verifyLogin(id, pass, (r, c, known) =>
      r.ok
        ? audit(r.member, { kind: "login", action: "로그인", num: r.member.neo_no, title: `${r.member.neo_name} (${r.member.neo_id})`, note: device }, c)
        : // 아이디 칸에 비밀번호를 잘못 적는 일이 있어, 등록된 아이디일 때만 아이디를 남긴다
          audit(
            known ? known : { neo_id: "-" },
            {
              kind: "login", action: r.locked ? LOGIN_LOCKED : LOGIN_FAIL, num: known?.neo_no,
              title: known ? `${known.neo_name} (${known.neo_id})` : "등록되지 않은 아이디",
              note: `${r.locked ? `비밀번호를 ${LOGIN_LOCK_AT}번 연달아 틀려 잠긴 계정` : known ? "비밀번호가 맞지 않거나 로그인이 막힌 계정" : "없는 아이디로 로그인 시도"} (${device})`,
            },
            c,
          ));
    // 잠기지 않은 실패는 아이디가 있는지 없는지 드러내지 않는 같은 글로 답한다
    if (!r.ok) redirect(back(r.locked ? LOCKED_MSG : WRONG_MSG));
    await startSession(r.member.neo_no, r.cut);
    // 보관 기간이 지난 변경 기록을 지운다(열람 1년·나머지 5년, lib/audit KEEP). 못 지워도 로그인은 그대로
    await pruneAudit().catch((e) => logError("audit", "지난 변경 기록을 지우지 못함", e));
    // 첫 화면은 화면 모양과 같은 기준(폭 760px)으로: 좁으면 결재 대기, 넓으면 프로젝트 목록. 폭을 모르면 기기 종류로 정한다
    const narrow = str(fd, "narrow", 1);
    redirect(next || (narrow === "1" ? "/inbox" : narrow === "0" ? "/projects" : await homePath()));
  }, "/login", { duringCutover: true });
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}

/**
 * 모든 기기에서 로그아웃 (결정 2026-12-28 동시-20). 이 직원이 받은 로그인을 모두 끊는다(비밀번호를 바꿀 때와 같은 cutSessions).
 * 다른 PC·휴대폰에 로그인을 켜 둔 채 왔을 때 쓴다. 동시 로그인 자체는 그대로 허용한다.
 */
export async function logoutAllAction() {
  const me = await requireUser();
  // 끊기와 기록을 한 트랜잭션으로
  await tx(async (c) => {
    await cutSessions(me.neo_id, c);
    await audit(me, { kind: "login", action: "모든 기기 로그아웃", num: me.neo_no, title: `${me.neo_name} (${me.neo_id})` }, c);
  });
  await endSession();
  redirect("/login");
}
