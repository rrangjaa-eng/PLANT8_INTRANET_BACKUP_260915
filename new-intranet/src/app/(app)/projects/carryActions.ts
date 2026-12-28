"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { FormError, num, safePath, str, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { isAdminTeam } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { tx } from "@/lib/db";
import { baseYearOf, CARRY_FROM, carryAllowed, carryUndoTo } from "@/lib/carryRules";
import { getCarry, projectYearOf, setCarry, setKept } from "@/lib/repo/carry";
import { actingMember, lockSeenProject, ROLE_MOVED } from "@/lib/repo/projects";

const DONE = "이미 처리되었습니다. 화면을 새로 불러왔습니다.";

/**
 * 이월 확정·되돌리기, 그 해에 둠·다시 후보로 (관리팀만).
 * 이월 후보 화면의 단추와, 프로젝트 수정 화면 「계산서 발행」 칸의 「○○년으로 이월」「이월 되돌리기」 단추가 함께 쓴다.
 */
export async function carryDecide(fd: FormData) {
  return decide(fd, str(fd, "carry_act", 10));
}

async function decide(fd: FormData, act: string) {
  return run(fd, async () => {
    const me = await requireUser();
    if (!isAdminTeam(me)) throw new FormError("이월은 관리팀만 정할 수 있습니다.");
    const { pro_num } = await projectFor(me, num(fd, "pro_num"));
    const back = safePath(str(fd, "back", 1000), `/projects/${pro_num}/edit`);
    // 화면이 본 해. 프로젝트를 잠근 뒤 지금 해와 견줘, 그사이 이월됐으면 엉뚱한 해에 적용하지 않는다
    const seen = num(fd, "from_year");
    // 읽기·판단·저장·변경 기록을 한 묶음으로 한다. 돌려주는 값: 화면에 보일 안내
    const msg = await tx(async (c) => {
      const p = await lockSeenProject(pro_num, me, c);
      if (!isAdminTeam(await actingMember(me, c))) throw new FormError(ROLE_MOVED);
      const name = p.project_name ?? "";
      const cur = await getCarry(pro_num, c);
      const eventYear = baseYearOf(p.project_edate, p.project_name);
      const nowYear = (await projectYearOf(pro_num, c)) ?? eventYear;
      const log = (e: { before?: object; after?: object; note: string }) =>
        audit(me, { kind: "project", action: "수정", num: pro_num, pro: pro_num, title: name, ...e } as Parameters<typeof audit>[1], c);
      const years = (after: number | null) => ({ before: { carry_year: cur?.to_year ?? "" }, after: { carry_year: after ?? "" } });

      if (act === "carry") {
        if (!nowYear) throw new FormError("행사 시작일도 프로젝트 번호도 없어 어느 해 프로젝트인지 알 수 없습니다. 행사일을 먼저 적어 주세요.");
        if (!carryAllowed(nowYear)) throw new FormError(`이월은 ${CARRY_FROM}년 프로젝트부터 씁니다. ${nowYear}년 프로젝트의 기록은 그대로 둡니다.`);
        if (seen && seen !== nowYear) return DONE;
        await setCarry(pro_num, nowYear + 1, me, c);
        await log({ ...years(nowYear + 1), note: `${nowYear}년에서 ${nowYear + 1}년으로 이월 확정` });
        return `${nowYear + 1}년으로 이월했습니다. 이제 ${nowYear + 1}년 프로젝트 목록과 합계에 나옵니다. (${name})`;
      }
      if (act === "undo") {
        if (!cur?.to_year) return "이월되지 않은 프로젝트입니다. 화면을 새로 불러왔습니다.";
        if (seen && seen !== cur.to_year) return DONE;
        const prev = carryUndoTo(cur.to_year, eventYear);
        await setCarry(pro_num, prev, me, c);
        await log({ ...years(prev), note: `이월 되돌림 (${cur.to_year}년 → ${prev ?? eventYear ?? "행사한 해"}년)` });
        return `이월을 되돌렸습니다. 다시 ${prev ?? eventYear ?? "행사한 해"}년 프로젝트 목록에 나옵니다. (${name})`;
      }
      if (act === "keep") {
        if (!nowYear) throw new FormError("행사 시작일도 프로젝트 번호도 없어 어느 해 프로젝트인지 알 수 없습니다.");
        if (seen && seen !== nowYear) return "그사이 이 프로젝트가 이월되었습니다. 화면을 새로 불러왔습니다.";
        await setKept(pro_num, nowYear, me, c);
        await log({ note: `이월 후보 확인: 이월 안 함(${nowYear}년 매출)` });
        return `${nowYear}년에 두기로 했습니다. (${name})`;
      }
      if (act === "unkeep") {
        if (seen && cur?.kept_year !== seen) return DONE;
        await setKept(pro_num, null, me, c);
        await log({ note: "이월 후보 확인을 취소(미확인)" });
        return `미확인으로 되돌렸습니다. (${name})`;
      }
      throw new FormError("알 수 없는 동작입니다.");
    });
    redirect(withMsg(back, msg));
  }, "/projects/carry");
}
