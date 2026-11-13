"use server";
import { redirect } from "next/navigation";
import { requireMgmt } from "@/lib/session";
import { deleteMember, getMemberById, insertMember, setPassword, updateMember, getMemberByNo } from "@/lib/repo/members";
import { num, str, withMsg } from "@/lib/form";
import { ALL_SUBTEAMS, TEAMS } from "@/lib/roles";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function read(fd: FormData) {
  return {
    neo_name: str(fd, "neo_name", 45),
    neo_id: str(fd, "neo_id", 45),
    neo_team: str(fd, "neo_team", 45),
    neo_subteam: str(fd, "neo_subteam", 45),
    neo_manager: str(fd, "neo_manager", 45),
    neo_auth: str(fd, "neo_auth") === "0" ? 0 : 1,
    neo_mail: str(fd, "neo_mail", 45),
  };
}

export async function saveMember(fd: FormData) {
  await requireMgmt();
  const no = num(fd, "neo_no");
  const v = read(fd);
  const pass = String(fd.get("neo_pass") ?? "");
  const back = no ? `/members?edit=${no}` : "/members?new=1";
  if (!v.neo_name || !v.neo_team || !v.neo_subteam) redirect(withMsg(back, "이름·국·팀을 입력해 주세요.", "error"));
  if (!(TEAMS as readonly string[]).includes(v.neo_team) || !(ALL_SUBTEAMS as readonly string[]).includes(v.neo_subteam))
    redirect(withMsg(back, "국·팀 값이 올바르지 않습니다.", "error"));
  if (v.neo_mail && !EMAIL.test(v.neo_mail)) redirect(withMsg(back, "메일 주소 형식이 올바르지 않습니다.", "error"));
  if (no) {
    const cur = await getMemberByNo(no);
    if (!cur) redirect(withMsg("/members", "직원을 찾을 수 없습니다.", "error"));
    await updateMember(no, v);
    if (pass) await setPassword(cur.neo_id, pass);
  } else {
    if (!v.neo_id || !pass) redirect(withMsg(back, "새 직원은 아이디와 비밀번호가 필요합니다.", "error"));
    if (await getMemberById(v.neo_id)) redirect(withMsg(back, "이미 있는 아이디입니다.", "error"));
    await insertMember(v, pass);
  }
  redirect(withMsg("/members", "저장했습니다."));
}

export async function removeMember(fd: FormData) {
  const me = await requireMgmt();
  const no = num(fd, "neo_no");
  if (no === me.neo_no) redirect(withMsg("/members", "자기 계정은 삭제할 수 없습니다.", "error"));
  await deleteMember(no);
  redirect(withMsg("/members", "삭제했습니다."));
}
