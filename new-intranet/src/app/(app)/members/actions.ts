"use server";
import { redirect } from "next/navigation";
import { requireMgmt } from "@/lib/session";
import { activeMgmtCount, deleteMember, getMemberById, insertMember, setPassword, updateMember, getMemberByNo } from "@/lib/repo/members";
import { FormError, num, str, text, withMsg } from "@/lib/form";
import { firstTime, run } from "@/lib/action";
import { ALL_SUBTEAMS, SUBTEAMS, teamOfSubteam } from "@/lib/roles";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function read(fd: FormData) {
  const neo_subteam = str(fd, "neo_subteam", 45);
  if (!(ALL_SUBTEAMS as readonly string[]).includes(neo_subteam)) throw new FormError("팀을 골라 주세요.");
  const neo_manager = str(fd, "neo_manager", 45);
  if (neo_manager && neo_manager !== "admin" && neo_manager !== "ceo" && !(SUBTEAMS as readonly string[]).includes(neo_manager))
    throw new FormError("결재 역할을 다시 골라 주세요.");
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

function checkPass(pass: string) {
  if (pass.length < 4) throw new FormError("비밀번호는 4자 이상으로 해 주세요.");
  if (Buffer.byteLength(pass, "utf8") > 72) throw new FormError("비밀번호가 너무 깁니다. 72자(한글은 24자) 안으로 해 주세요.");
}

const LAST = "로그인할 수 있는 경영관리 계정이 하나도 남지 않게 됩니다. 직원 관리를 할 사람이 없어지므로 막았습니다. 다른 경영관리 계정을 먼저 만들어 주세요.";

export async function saveMember(fd: FormData) {
  return run(fd, async () => {
    const me = await requireMgmt();
    const no = num(fd, "neo_no");
    const v = read(fd);
    const pass = String(fd.get("neo_pass") ?? "");
    if (pass) checkPass(pass);
    if (no) {
      const cur = await getMemberByNo(no);
      if (!cur) redirect(withMsg("/members", "이미 삭제된 직원입니다.", "error"));
      const stays = v.neo_team === "경영관리" && v.neo_auth !== 0;
      // 자기 계정을 막거나 경영관리에서 빼면 저장하자마자 이 화면에서 쫓겨난다 (자기 계정 삭제를 막는 것과 같은 까닭)
      if (!stays && no === me.neo_no)
        throw new FormError("자기 계정은 로그인을 막거나 경영관리 밖의 팀으로 옮길 수 없습니다. 다른 경영관리 직원에게 부탁해 주세요.");
      if (!stays && (await activeMgmtCount(no)) === 0) throw new FormError(LAST);
      await updateMember(no, v);
      if (pass) await setPassword(cur.neo_id, pass);
      redirect(withMsg("/members", `${v.neo_name} 직원 정보를 저장했습니다.${pass ? " 비밀번호도 바꿨습니다." : ""}`));
    }
    if (!v.neo_id || !pass) throw new FormError("새 직원은 아이디와 비밀번호가 필요합니다.");
    if (!/^[A-Za-z0-9._-]+$/.test(v.neo_id)) throw new FormError("아이디는 영문·숫자와 . _ - 만 쓸 수 있습니다.");
    if (!(await firstTime(fd))) redirect(withMsg("/members", "이미 등록되었습니다."));
    if (await getMemberById(v.neo_id)) throw new FormError("이미 있는 아이디입니다. 다른 아이디를 적어 주세요.");
    await insertMember(v, pass);
    redirect(withMsg("/members", `${v.neo_name} 직원을 등록했습니다.`));
  }, "/members");
}

export async function removeMember(fd: FormData) {
  return run(fd, async () => {
    const me = await requireMgmt();
    const no = num(fd, "neo_no");
    if (no === me.neo_no) throw new FormError("자기 계정은 삭제할 수 없습니다.");
    const cur = await getMemberByNo(no);
    if (!cur) redirect(withMsg("/members", "이미 삭제된 직원입니다."));
    if ((await activeMgmtCount(no)) === 0) throw new FormError(LAST);
    await deleteMember(no);
    redirect(withMsg("/members", `${cur.neo_name} 직원을 삭제했습니다. 이 직원이 등록한 프로젝트·지급요청은 그대로 남습니다.`));
  }, "/members");
}
