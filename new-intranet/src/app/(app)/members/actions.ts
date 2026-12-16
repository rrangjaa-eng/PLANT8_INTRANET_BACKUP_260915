"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireAdminTeam, startSession } from "@/lib/session";
import { activeAdminCount, deleteMember, demoteOtherLeaders, getMemberById, insertMember, setPassword, updateMember, getMemberByNo } from "@/lib/repo/members";
import { backTo, FormError, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { ADMIN_SUBTEAM, isAdminTeam, leaderKeyForSubteam, managerLabel, ROLE_ADMIN, ROLE_CEO, teamOfSubteam, type Member } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { allSubteamsOf, type Settings } from "@/lib/settingsRules";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** cur = 고치는 직원의 지금 값: 팀 목록에서 뺀 팀·역할이어도 그대로 두는 것은 허용한다 */
function read(fd: FormData, st: Settings, cur?: { neo_subteam: string | null; neo_manager: string | null }) {
  const neo_subteam = str(fd, "neo_subteam", 45);
  if (!allSubteamsOf(st).includes(neo_subteam) && !(cur && neo_subteam && neo_subteam === (cur.neo_subteam ?? "").trim())) throw new FormError("팀을 골라 주세요.");
  const neo_manager = str(fd, "neo_manager", 45);
  if (neo_manager && neo_manager !== ROLE_ADMIN && neo_manager !== ROLE_CEO && !st.teams.includes(neo_manager) && !(cur && neo_manager === (cur.neo_manager ?? "").trim()))
    throw new FormError("결재 역할을 다시 골라 주세요.");
  // 팀장 역할은 자기 팀의 것만 (U-15: 기획3팀 직원에게 「기획2팀 팀장」을 주면 다른 팀 결재가 넘어간다). 예전부터 그렇게 저장된 직원은 고치지 않으면 그대로 둔다
  const unchanged = !!cur && neo_manager === (cur.neo_manager ?? "").trim() && neo_subteam === (cur.neo_subteam ?? "").trim();
  if (neo_manager && neo_manager !== leaderKeyForSubteam(neo_subteam) && !unchanged)
    throw new FormError(`팀이 ${neo_subteam}인 직원에게는 「${managerLabel(leaderKeyForSubteam(neo_subteam))}」 역할만 줄 수 있습니다. 팀장 여부를 그것이나 「팀장아님」으로 골라 주세요.`);
  const v = {
    neo_name: text(fd, "neo_name", 45, "이름"),
    neo_id: text(fd, "neo_id", 45, "아이디"),
    // 국은 팀에서 정해진다: 대표·관리팀은 경영관리, 나머지는 기획실 (국과 팀이 어긋나면 프로젝트가 보이지 않는다)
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

const LAST = `로그인할 수 있는 ${ADMIN_SUBTEAM} 계정이 하나도 남지 않게 됩니다. 직원 관리를 할 사람이 없어지므로 막았습니다. 다른 ${ADMIN_SUBTEAM} 계정을 먼저 만들어 주세요.`;

/**
 * 한 팀에 팀장은 한 명만 둔다: 방금 저장한 직원이 (로그인이 허용된) 팀장이면 그 팀의 먼저 있던 팀장을 「팀장아님」으로 바꾼다.
 * 팀장이 둘이면 결재가 직원 번호가 빠른 한 명에게만 가서, 새로 지정한 팀장에게 승인 단추가 나오지 않는다.
 * 돌려주는 값은 완료 문구 뒤에 붙일 안내.
 */
async function oneLeader(me: Member, v: { neo_name: string; neo_manager: string; neo_auth: number }, no: number): Promise<string> {
  if (!v.neo_manager || v.neo_manager === ROLE_ADMIN || v.neo_manager === ROLE_CEO || v.neo_auth === 0) return "";
  const others = await demoteOtherLeaders(v.neo_manager, no);
  for (const o of others)
    await audit(me, { kind: "member", action: "수정", num: o.neo_no, title: `${o.neo_name} (${o.neo_id})`, before: { neo_manager: v.neo_manager }, after: { neo_manager: "" }, note: `${v.neo_manager} 팀장을 ${v.neo_name} 님으로 바꾸면서 팀장아님으로 바꿈` });
  return others.length ? ` ${v.neo_manager} 팀장이 ${v.neo_name} 님으로 바뀌어, ${others.map((o) => o.neo_name).join(", ")} 님은 「팀장아님」이 됐습니다.` : "";
}

export async function saveMember(fd: FormData) {
  return run(fd, async () => {
    const back = backTo(fd, "/members");
    const me = await requireAdminTeam();
    const no = num(fd, "neo_no");
    const st = await getSettings();
    const cur = no ? await getMemberByNo(no) : undefined;
    const v = read(fd, st, cur);
    const pass = String(fd.get("neo_pass") ?? "");
    if (pass) checkPass(pass, st.passMin);
    if (no) {
      if (!cur) redirect(withMsg(back, "이미 삭제된 직원입니다.", "error"));
      // 직원현황은 관리팀 계정만 쓴다 (사용자 결정 2026-11-26: 대표 계정도 쓰지 않는다)
      const stays = isAdminTeam({ ...cur, neo_subteam: v.neo_subteam }) && v.neo_auth !== 0;
      // 자기 계정을 막거나 관리팀에서 빼면 저장하자마자 이 화면에서 쫓겨난다 (자기 계정 삭제를 막는 것과 같은 까닭)
      if (!stays && no === me.neo_no)
        throw new FormError("자기 계정은 로그인을 막거나 관리팀 밖의 팀으로 옮길 수 없습니다. 다른 관리팀 직원에게 부탁해 주세요.");
      if (!stays && (await activeAdminCount(no)) === 0) throw new FormError(LAST);
      await updateMember(no, v);
      if (pass) await setPassword(cur.neo_id, pass);
      // 내 비밀번호를 바꿨으면 다른 기기의 로그인은 끊기고, 지금 이 기기는 이어 준다
      if (pass && no === me.neo_no) await startSession(me.neo_no);
      await audit(me, { kind: "member", action: "수정", num: no, title: `${v.neo_name} (${cur.neo_id})`, before: cur, after: await getMemberByNo(no), note: pass ? "비밀번호를 바꿨습니다(값은 남기지 않음)." : undefined });
      const was = await oneLeader(me, v, no);
      redirect(withMsg(back, `${v.neo_name} 직원 정보를 저장했습니다.${pass ? " 비밀번호도 바꿨습니다." : ""}${was}`));
    }
    if (!v.neo_id || !pass) throw new FormError("새 직원은 아이디와 비밀번호가 필요합니다.");
    if (!/^[A-Za-z0-9._-]+$/.test(v.neo_id)) throw new FormError("아이디는 영문·숫자와 . _ - 만 쓸 수 있습니다.");
    if (!(await firstTime(fd))) redirect(withMsg(back, "이미 등록되었습니다."));
    if (await getMemberById(v.neo_id)) throw new FormError("이미 있는 아이디입니다. 다른 아이디를 적어 주세요.");
    const madeNo = await insertMember(v, pass);
    await audit(me, { kind: "member", action: "추가", num: madeNo, title: `${v.neo_name} (${v.neo_id})`, after: v });
    const was = await oneLeader(me, v, madeNo);
    redirect(withMsg(back, `${v.neo_name} 직원을 등록했습니다.${was}`));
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
    if ((await activeAdminCount(no)) === 0) throw new FormError(LAST);
    await deleteMember(no);
    await audit(me, { kind: "member", action: "삭제", num: no, title: `${cur.neo_name} (${cur.neo_id})`, before: cur });
    redirect(withMsg(back, `${cur.neo_name} 직원을 삭제했습니다. 이 직원이 등록한 프로젝트·페이먼트는 그대로 남습니다.`));
  }, "/members");
}
