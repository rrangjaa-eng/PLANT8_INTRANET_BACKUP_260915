"use server";
import { audit, PASS_CHANGED_NOTE } from "@/lib/audit";
import { UNLOCK_ACTION } from "@/lib/auditLabels";
import { redirect } from "next/navigation";
import { requireAdminTeam, resumeSession } from "@/lib/session";
import { deleteMember, insertMember, unlockLogin, updateMember, getMemberByNo, MEMBER_VER, NEXT_LATER, type Demoted, type ShownLeaders } from "@/lib/repo/members";
import type { Db } from "@/lib/db";
import { backTo, FormError, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { checkSeen } from "@/lib/fresh";
import { keepResult } from "@/lib/once";
import { canLogin, choiceOf, isAdminTeam, leaderKeyForSubteam, sameName, teamChoices, teamOfSubteam, type Member } from "@/lib/roles";
import { readSettingsNow } from "@/lib/settings";
import { futureLeaves } from "@/lib/repo/leave";
import { TEAM_GONE } from "@/lib/repo/teamGate";
import { allSubteamsOf, type Settings } from "@/lib/settingsRules";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** cur = 고치는 직원의 지금 값: 팀 목록에서 뺀 팀이어도 그대로 두는 것은 허용한다 */
function read(fd: FormData, st: Settings, cur?: { neo_subteam: string | null }) {
  // 고르는 칸과 같은 목록(teamChoices)에서 같은 팀(sameName)을 찾아 설정에 적힌 글자로 저장한다
  const keep = cur && sameName(cur.neo_subteam, str(fd, "neo_subteam", 45)) ? [cur.neo_subteam] : [];
  const neo_subteam = choiceOf(teamChoices(allSubteamsOf(st), [...allSubteamsOf(st), ...keep]), str(fd, "neo_subteam", 45));
  // 골랐는데 목록에 없으면 그사이 없어진 팀이다: 고르지 않은 것과 다른 글로 알린다
  if (!neo_subteam) throw new FormError(str(fd, "neo_subteam", 45) ? TEAM_GONE : "팀을 선택해 주세요.");
  // 팀장 여부는 「팀장」(Y)·「팀장 아님」 둘뿐이고, 결재 역할 값은 팀에서 정한다(roles.ts: 자기 팀의 팀장 값만 팀장으로 본다)
  const neo_manager = str(fd, "neo_leader") === "Y" ? leaderKeyForSubteam(neo_subteam) : "";
  const v = {
    neo_name: text(fd, "neo_name", 45, "이름"),
    neo_id: text(fd, "neo_id", 45, "아이디"),
    // 국은 저장할 때 팀에서 계산한다(repo/members.ts stored)
    neo_team: teamOfSubteam(neo_subteam),
    neo_subteam,
    neo_manager,
    neo_auth: str(fd, "neo_auth") === "0" ? 0 : 1,
    neo_mail: text(fd, "neo_mail", 45, "메일"),
  };
  if (!v.neo_name) throw new FormError("이름을 입력해 주세요.");
  if (v.neo_mail && !EMAIL.test(v.neo_mail)) throw new FormError("메일 주소 형식이 올바르지 않습니다. (예: hong@plant8.co.kr)");
  return v;
}

function checkPass(pass: string, min: number) {
  if (pass.length < min) throw new FormError(`비밀번호는 ${min}자 이상으로 해 주세요.`);
  if (Buffer.byteLength(pass, "utf8") > 72) throw new FormError("비밀번호가 너무 깁니다. 72자(한글은 24자) 안으로 해 주세요.");
}

/**
 * 한 팀에 팀장은 한 명: 저장과 같은 트랜잭션에서 「팀장 아님」으로 바뀐 앞 팀장(demoted)을 변경 기록에 남기고 안내 문구를 돌려준다.
 */
async function auditDemoted(me: Member, demoted: Demoted[], c: Db) {
  for (const o of demoted)
    await audit(me, { kind: "member", action: "수정", num: o.neo_no, title: `${o.neo_name} (${o.neo_id})`, before: { neo_manager: o.key }, after: { neo_manager: "" }, note: `${o.key} 팀장을 ${o.to} 님으로 바꾸면서 팀장 해제` }, c);
}
const noteDemoted = (demoted: Demoted[]): string =>
  demoted.map((o) => ` ${o.key} 팀장이 ${o.to} 님으로 바뀌어, ${o.neo_name} 님은 「팀장 아님」이 됐습니다.`).join("");

/** 화면이 확인 창에 보인 팀장(LeaderSave 의 숨은 칸). 못 읽으면 「보인 팀장 없음」: 바뀔 팀장이 있으면 다시 확인하게 한다 */
function shownLeaders(fd: FormData): ShownLeaders {
  try {
    const x: unknown = JSON.parse(str(fd, "_leaders", 20_000) || "{}");
    if (!x || typeof x !== "object") return {};
    return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, Array.isArray(v) ? v.map(Number) : []]));
  } catch {
    return {};
  }
}

export async function saveMember(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/members");
    const me = await requireAdminTeam();
    const no = num(fd, "neo_no");
    // 두 번째 전송인지부터 본다: 그사이 팀 이름·비밀번호 규칙이 바뀌었다고 이미 등록된 직원을 거절하지 않게
    if (!no && !(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    // 기억해 둔 설정이 아니라 지금 팀 목록으로 고르고, 저장 트랜잭션 안에서 그 팀이 아직 있는지 다시 본다(repo/teamGate)
    const st = await readSettingsNow();
    const cur = no ? await getMemberByNo(no) : undefined;
    if (no && !cur) redirect(withMsg(back, "이미 삭제된 직원입니다.", "error"));
    // 화면을 연 뒤 바뀌었는지부터 본다: read 가 팀을 지금 저장된 값과 견준다(설정에서 뺀 팀은 저장돼 있던 팀일 때만 받는다)
    if (cur) checkSeen(str(fd, "_ver", 40), cur, MEMBER_VER);
    const v = read(fd, st, cur);
    const pass = String(fd.get("neo_pass") ?? "");
    if (pass) checkPass(pass, st.passMin);
    if (cur) {
      // 직원 현황은 관리팀 계정만 쓴다 (대표 계정도 쓰지 않는다)
      const stays = isAdminTeam({ ...cur, neo_subteam: v.neo_subteam }) && v.neo_auth !== 0;
      // 자기 계정을 막거나 관리팀에서 빼면 저장하자마자 이 화면에서 쫓겨난다 (자기 계정 삭제를 막는 것과 같은 까닭)
      if (!stays && no === me.neo_no)
        throw new FormError("자기 계정은 로그인을 막거나 관리팀 밖의 팀으로 옮길 수 없습니다. 다른 관리팀 직원에게 요청해 주세요.");
      // 「관리팀이 하나는 남는다」는 저장 트랜잭션 안에서 잠근 뒤 센다(updateMember)
      // 직원·비밀번호·팀장 정리·변경 기록을 한 트랜잭션으로, 잠근 뒤 지문을 견주고 저장한다
      const picked = str(fd, "neo_next", 20);
      const { demoted, next, cut } = await updateMember(no, str(fd, "_ver", 40), v, {
        next: picked === NEXT_LATER ? NEXT_LATER : Number(picked) || undefined,
        pass: pass || undefined,
        by: me,
        shown: shownLeaders(fd),
        gapSeen: fd.get("_gap") === "Y",
        alsoDo: async (c, r) => {
          await audit(me, { kind: "member", action: "수정", num: no, title: `${v.neo_name} (${cur.neo_id})`, before: r.before, after: await getMemberByNo(no, c), note: pass ? PASS_CHANGED_NOTE : undefined }, c);
          await auditDemoted(me, r.demoted, c);
          if (r.next) await audit(me, { kind: "member", action: "수정", num: r.next.neo_no, title: `${r.next.neo_name} (${r.next.neo_id})`, before: { neo_manager: "" }, after: { neo_manager: r.next.key }, note: `${v.neo_name} 님이 맡던 ${r.next.key} 팀장을 이어받음` }, c);
        },
      });
      // 내 비밀번호를 바꿨으면 다른 기기의 로그인은 끊기고, 지금 이 기기는 이어 준다
      const relogin = cut !== undefined && no === me.neo_no ? await resumeSession(me.neo_no, cut) : "";
      // 막은 뒤에도 신청은 그대로다: 저장한 뒤에 세어 그사이 들어온 것까지 알린다
      const rests = st.leaveOn && canLogin(cur) && !v.neo_auth ? (await futureLeaves(cur.neo_id)).length : 0;
      const was = (rests ? ` 남은 연차·휴가 신청 ${rests}건은 「연차 > 전체 신청」에서 취소해 주세요.` : "") + (next ? ` ${next.key} 팀장은 ${next.neo_name} 님이 이어받았습니다.` : "") + noteDemoted(demoted);
      redirect(withMsg(back, `${v.neo_name} 직원 정보를 저장했습니다.${pass ? " 비밀번호도 바꿨습니다." : ""}${was}${relogin}`));
    }
    if (!v.neo_id || !pass) throw new FormError("새 직원은 아이디와 비밀번호가 필요합니다.");
    if (!/^[A-Za-z0-9._-]+$/.test(v.neo_id)) throw new FormError("아이디는 영문·숫자와 . _ - 만 사용할 수 있습니다.");
    let msg = "";
    await insertMember(v, pass, async (c, r) => {
      await audit(me, { kind: "member", action: "추가", num: r.no, title: `${v.neo_name} (${v.neo_id})`, after: await getMemberByNo(r.no, c) }, c); // 저장된 모양으로(차단이면 「팀장」을 골랐어도 「팀장 아님」으로 저장된다)
      await auditDemoted(me, r.demoted, c);
      // 바뀐 팀장은 다시 보낸 사람도 알아야 한다: 결과를 저장과 함께 적는다
      msg = keepResult(`${v.neo_name} 직원을 등록했습니다.${noteDemoted(r.demoted)}`, back);
    }, { by: me, shown: shownLeaders(fd) });
    redirect(withMsg(back, msg));
  }, "/members");
}

export async function removeMember(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/members");
    const me = await requireAdminTeam();
    const no = num(fd, "neo_no");
    if (no === me.neo_no) throw new FormError("자기 계정은 삭제할 수 없습니다.");
    const cur = await getMemberByNo(no);
    if (!cur) redirect(withMsg(back, "이미 삭제된 직원입니다."));
    // 직원 줄·비밀번호·로그인 끊기·변경 기록을 한 트랜잭션으로
    const gone = await deleteMember(no, str(fd, "_ver", 40), (c, m) => audit(me, { kind: "member", action: "삭제", num: no, title: `${m.neo_name} (${m.neo_id})`, before: m }, c), me);
    if (!gone) redirect(withMsg(back, "이미 삭제된 직원입니다."));
    redirect(withMsg(back, `${gone.neo_name} 직원을 삭제했습니다.`));
  }, "/members");
}

/**
 * 로그인 잠금 풀기 (결정 2026-12-28 동시-22). 비밀번호를 5번 연달아 틀려 잠긴 계정을 관리팀이 푼다.
 * 비밀번호는 그대로다(잊었으면 「수정」에서 새 비밀번호를 정하면 함께 풀린다).
 */
export async function unlockLoginAction(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/members");
    const me = await requireAdminTeam();
    const no = num(fd, "neo_no");
    const cur = await getMemberByNo(no);
    if (!cur) redirect(withMsg(back, "이미 삭제된 직원입니다.", "error"));
    let blocked = false;
    const r = await unlockLogin(cur.neo_id, str(fd, "_ver", 40), async (c, who = cur) => {
      blocked = !canLogin(who);
      await audit(me, { kind: "member", action: UNLOCK_ACTION, num: who.neo_no, title: `${who.neo_name} (${who.neo_id})`, note: "비밀번호를 연속으로 잘못 입력해 잠긴 로그인을 해제했습니다." }, c);
    });
    if (r === "again") throw new FormError(`이 화면을 연 뒤에 ${cur.neo_name} 직원의 로그인이 다시 잠겼습니다. 그래서 해제하지 않았습니다. 잠긴 시각을 확인하고, 그래도 해제하려면 다시 눌러 주세요.`);
    redirect(withMsg(back, r === "free" ? `${cur.neo_name} 직원은 이미 잠금이 해제되어 있습니다.`
      : `${cur.neo_name} 직원의 로그인 잠금을 해제했습니다. ${blocked ? "로그인이 「차단」된 계정이라, 「수정」에서 「허용」으로 바꿔야 로그인할 수 있습니다." : "현재 비밀번호로 다시 로그인할 수 있습니다."}`));
  }, "/members");
}
