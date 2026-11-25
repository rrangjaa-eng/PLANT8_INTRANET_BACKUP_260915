"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { isAdminTeam } from "@/lib/roles";
import { passwordMatches, setPassword, updateProfile } from "@/lib/repo/members";
import { FormError, text, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { getSettings } from "@/lib/settings";

export async function saveProfile(fd: FormData) {
  return run(fd, async () => {
    const me = await requireUser();
    const name = text(fd, "neo_name", 45, "이름");
    const cur = String(fd.get("current") ?? "");
    const next = String(fd.get("next") ?? "");
    const next2 = String(fd.get("next2") ?? "");
    if (!name) throw new FormError("이름을 입력해 주세요.");
    const changing = !!(next || next2);
    // 화면에서 칸을 뺐어도 요청을 직접 보내 바꾸지 못하게 서버에서도 막는다 (사용자 결정 2026-11-25)
    if ((changing || cur) && !isAdminTeam(me)) throw new FormError("비밀번호는 관리팀에서만 바꿀 수 있습니다. 관리팀에 요청해 주세요.");
    if (changing) {
      if (next !== next2) throw new FormError("새 비밀번호 두 칸이 서로 다릅니다.");
      const min = (await getSettings()).passMin;
      if (next.length < min) throw new FormError(`새 비밀번호는 ${min}자 이상으로 해 주세요.`);
      if (Buffer.byteLength(next, "utf8") > 72) throw new FormError("새 비밀번호가 너무 깁니다. 72자(한글은 24자) 안으로 해 주세요.");
      if (!cur) throw new FormError("비밀번호를 바꾸려면 지금 비밀번호도 적어 주세요.");
      if (!(await passwordMatches(me.neo_id, cur))) throw new FormError("지금 비밀번호가 맞지 않습니다.");
      await setPassword(me.neo_id, next);
    } else if (cur) {
      throw new FormError("새 비밀번호 칸이 비어 있습니다. 비밀번호를 바꾸지 않으려면 지금 비밀번호 칸도 비워 주세요.");
    }
    await updateProfile(me.neo_no, name);
    await audit(me, { kind: "member", action: "수정", num: me.neo_no, title: `${name} (${me.neo_id})`, before: { neo_name: me.neo_name }, after: { neo_name: name }, note: changing ? "본인이 비밀번호를 바꿨습니다(값은 남기지 않음)." : undefined });
    redirect(withMsg("/profile", changing ? "저장했습니다. 비밀번호를 바꿨습니다." : "저장했습니다."));
  }, "/profile");
}
