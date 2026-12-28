"use server";
import { audit, pruneAudit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { cutSessions, getMemberById, LOGIN_LOCK_AT, verifyLogin } from "@/lib/repo/members";
import { endSession, requireUser, startSession } from "@/lib/session";
import { qs, safePath, str } from "@/lib/form";
import { run } from "@/lib/action";
import { tx } from "@/lib/db";
import { homePath } from "@/lib/device";
import { logError } from "@/lib/log";
import { restoreHeld } from "@/lib/restoreHold";

const WRONG_MSG = `아이디 또는 비밀번호가 맞지 않습니다. 같은 아이디로 ${LOGIN_LOCK_AT}번 연달아 틀리면 계정이 잠깁니다.`;
const LOCKED_MSG = `비밀번호를 ${LOGIN_LOCK_AT}번 연달아 틀려 이 계정이 잠겼습니다. 관리팀에 잠금 풀기를 부탁해 주세요.`;
const HELD_MSG = `자료를 되살리는 중에 비밀번호를 ${LOGIN_LOCK_AT}번 연달아 틀려, 되살리기가 끝날 때까지 로그인할 수 없습니다.`;

/** 첫 화면은 화면 모양과 같은 기준(폭 760px)으로: 좁으면 결재 대기, 넓으면 프로젝트 목록. 폭을 모르면 기기 종류로 정한다 */
async function firstPage(fd: FormData) {
  const narrow = str(fd, "narrow", 1);
  return narrow === "1" ? "/inbox" : narrow === "0" ? "/projects" : homePath();
}

export async function loginAction(fd: FormData) {
  return run(fd, async () => {
    const id = str(fd, "id", 45);
    const pass = String(fd.get("pass") ?? "");
    const next = safePath(String(fd.get("next") ?? ""), "");
    const back = (error: string) => "/login" + qs({ next, error });
    if (!id || !pass) redirect(back("아이디와 비밀번호를 입력해 주세요."));
    // DB 를 되살리는 동안에도 보려면 로그인은 되어야 한다. 다만 적은 것은 곧 사라지므로 아무것도 적지 않는다(셈은 서버 기억에, 기록은 서버 로그에)
    if (await restoreHeld()) {
      const h = await verifyLogin(id, pass, true);
      console.log(`[login] 되살리는 중 로그인 ${h.ok ? `직원 번호 ${h.member.neo_no}` : "실패"}`);
      if (!h.ok) redirect(back(h.locked ? HELD_MSG : WRONG_MSG));
      await startSession(h.member.neo_no, h.since);
      redirect(next || (await firstPage(fd)));
    }
    const known = await getMemberById(id);
    const r = await verifyLogin(id, pass);
    if (!r.ok) {
      // 아이디 칸에 비밀번호를 잘못 적는 일이 있어, 등록된 아이디일 때만 아이디를 남긴다
      await audit(
        known ? known : { neo_id: "-" },
        {
          kind: "login", action: r.locked ? "로그인 잠김" : "로그인 실패", num: known?.neo_no,
          title: known ? `${known.neo_name} (${known.neo_id})` : "등록되지 않은 아이디",
          note: r.locked ? `비밀번호를 ${LOGIN_LOCK_AT}번 연달아 틀려 잠긴 계정` : known ? "비밀번호가 맞지 않거나 로그인이 막힌 계정" : "없는 아이디로 로그인 시도",
        },
      );
      // 잠기지 않은 실패는 아이디가 있는지 없는지 드러내지 않는 같은 글로 답한다
      redirect(back(r.locked ? LOCKED_MSG : WRONG_MSG));
    }
    const m = r.member;
    // 기록을 먼저 적는다: 로그인을 내준 뒤 적으면 그 사이 끊겼을 때 기록 없는 로그인이 남는다
    await audit(m, { kind: "login", action: "로그인", num: m.neo_no, title: `${m.neo_name} (${m.neo_id})` });
    await startSession(m.neo_no, r.since);
    // 보관 기간이 지난 변경 기록을 지운다(열람 1년·나머지 5년, lib/audit KEEP). 못 지워도 로그인은 그대로
    await pruneAudit().catch((e) => logError("audit", "지난 변경 기록을 지우지 못함", e));
    redirect(next || (await firstPage(fd)));
  }, "/login", { duringCutover: true, duringRestore: true });
}

export async function logoutAction() {
  await endSession();
  redirect("/login");
}

/**
 * 모든 기기에서 로그아웃 (결정 2026-12-28 동시-20). 이 직원이 받은 로그인을 모두 끊는다(비밀번호를 바꿀 때와 같은 cutSessions).
 * 다른 PC·휴대폰에 로그인을 켜 둔 채 왔을 때 쓴다. 동시 로그인 자체는 그대로 허용한다.
 * DB 를 되살리는 동안은 받지 않는다: 끊은 기록이 되살리기와 함께 사라져 다른 기기의 로그인이 도로 살아난다.
 */
export async function logoutAllAction() {
  return run(null, async () => {
    const me = await requireUser();
    // 끊기와 변경 기록은 한 트랜잭션: 기록이 실패하면 끊긴 채 오류 화면만 보였다
    await tx(async (c) => {
      await cutSessions(me.neo_id, c);
      await audit(me, { kind: "login", action: "모든 기기 로그아웃", num: me.neo_no, title: `${me.neo_name} (${me.neo_id})` }, c);
    });
    await endSession();
    redirect("/login");
  }, "/projects", { duringCutover: true });
}
