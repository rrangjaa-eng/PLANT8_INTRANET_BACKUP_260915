"use server";
import { audit } from "@/lib/audit";
import { redirect } from "next/navigation";
import { requireAdminTeam, startSession } from "@/lib/session";
import { passwordMatches, saveOwnProfile, sessionCut } from "@/lib/repo/members";
import { FormError, str, text, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { getSettings } from "@/lib/settings";

export async function saveProfile(fd: FormData) {
  return run(fd, async () => {
    // 내 정보 수정은 관리팀만. 요청을 직접 보내도 여기서 막힌다.
    const me = await requireAdminTeam();
    const name = text(fd, "neo_name", 45, "이름");
    const cur = String(fd.get("current") ?? "");
    const next = String(fd.get("next") ?? "");
    const next2 = String(fd.get("next2") ?? "");
    if (!name) throw new FormError("이름을 입력해 주세요.");
    const changing = !!(next || next2);
    if (changing) {
      if (next !== next2) throw new FormError("새 비밀번호 두 칸이 서로 다릅니다.");
      const min = (await getSettings()).passMin;
      if (next.length < min) throw new FormError(`새 비밀번호는 ${min}자 이상으로 해 주세요.`);
      if (Buffer.byteLength(next, "utf8") > 72) throw new FormError("새 비밀번호가 너무 깁니다. 72자(한글은 24자) 안으로 해 주세요.");
      if (!cur) throw new FormError("비밀번호를 바꾸려면 지금 비밀번호도 적어 주세요.");
      if (!(await passwordMatches(me.neo_id, cur))) throw new FormError("지금 비밀번호가 맞지 않습니다.");
    } else if (cur) {
      throw new FormError("새 비밀번호 칸이 비어 있습니다. 비밀번호를 바꾸지 않으려면 지금 비밀번호 칸도 비워 주세요.");
    }
    // 이름·비밀번호·변경 기록을 한 트랜잭션으로, 잠근 뒤 화면 지문을 견주고 저장한다 (직원 저장과 같은 규칙)
    let cut = 0;
    await saveOwnProfile(me.neo_no, str(fd, "_ver", 40), name, {
      pass: changing ? next : undefined,
      alsoDo: async (c, before) => {
        cut = await sessionCut(me.neo_id, c);
        await audit(me, { kind: "member", action: "수정", num: me.neo_no, title: `${name} (${me.neo_id})`, before: { neo_name: before.neo_name }, after: { neo_name: name }, note: changing ? "본인이 비밀번호를 바꿨습니다(값은 남기지 않음)." : undefined }, c);
      },
    });
    // 다른 기기의 로그인은 끊기고, 지금 이 기기는 새로 로그인한 것으로 이어 준다
    if (changing) await startSession(me.neo_no, cut);
    redirect(withMsg("/profile", changing ? "저장했습니다. 비밀번호를 바꿨습니다." : "저장했습니다."));
  }, "/profile");
}
