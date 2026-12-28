"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { FormError, num, safePath, str, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { isAdminTeam } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { baseYearOf, CARRY_FROM, carryAllowed, carryUndoTo } from "@/lib/carryRules";
import { carryState, setCarry, setKept, withCarry } from "@/lib/repo/carry";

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
    const p = await projectFor(me, num(fd, "pro_num"));
    const back = safePath(str(fd, "back", 1000), `/projects/${p.pro_num}/edit`);
    // 읽기·판단·쓰기·변경 기록을 한 트랜잭션에서 한다(withCarry). 옮겨 가기(redirect)는 끝난 뒤에
    const said = await withCarry(p.pro_num, async (c, now) => {
      const name = now.project_name ?? "";
      const cur = now.carry;
      const eventYear = baseYearOf(now.project_edate, now.project_name);
      const nowYear = now.year ?? eventYear;
      const log = (x: { before?: object; after?: object; note: string }) =>
        audit(me, { kind: "project", action: "수정", num: p.pro_num, pro: p.pro_num, title: name, ...x }, c);
      // 화면에서 보던 해. 지금 해와 다르면(그사이 다른 사람이나 다른 창에서 정함) 한 번 더 하거나 엉뚱한 해에 적용하지 않는다
      const seen = num(fd, "from_year");
      const already = "이미 처리된 이월입니다. 화면을 새로 불러왔습니다.";

      if (act === "carry") {
        if (!nowYear) throw new FormError("행사 시작일도 프로젝트 번호도 없어 어느 해 프로젝트인지 알 수 없습니다. 행사일을 먼저 적어 주세요.");
        if (!carryAllowed(nowYear)) throw new FormError(`이월은 ${CARRY_FROM}년 프로젝트부터 씁니다. ${nowYear}년 프로젝트의 기록은 그대로 둡니다.`);
        if (seen && seen !== nowYear) return already;
        await setCarry(p.pro_num, nowYear + 1, me, c);
        await log({ before: carryState(cur), after: carryState({ to_year: nowYear + 1, kept_year: null }), note: `${nowYear}년에서 ${nowYear + 1}년으로 이월 확정` });
        return `${nowYear + 1}년으로 이월했습니다. 이제 ${nowYear + 1}년 프로젝트 목록과 합계에 나옵니다. (${name})`;
      }
      if (act === "undo") {
        if (!cur?.to_year) return "이월되지 않은 프로젝트입니다. 화면을 새로 불러왔습니다.";
        if (seen && seen !== cur.to_year) return already;
        const prev = carryUndoTo(cur.to_year, eventYear);
        await setCarry(p.pro_num, prev, me, c);
        await log({ before: carryState(cur), after: carryState({ to_year: prev, kept_year: null }), note: `이월 되돌림 (${cur.to_year}년 → ${prev ?? eventYear ?? "행사한 해"}년)` });
        return `이월을 되돌렸습니다. 다시 ${prev ?? eventYear ?? "행사한 해"}년 프로젝트 목록에 나옵니다. (${name})`;
      }
      if (act === "keep") {
        if (!nowYear) throw new FormError("행사 시작일도 프로젝트 번호도 없어 어느 해 프로젝트인지 알 수 없습니다.");
        if (seen && seen !== nowYear) return "그사이 다른 사람이 이 프로젝트를 이월했습니다. 화면을 새로 불러왔습니다.";
        await setKept(p.pro_num, nowYear, me, c);
        await log({ before: carryState(cur), after: carryState({ to_year: cur?.to_year ?? null, kept_year: nowYear }), note: `이월 후보 확인: 이월 안 함(${nowYear}년 매출)` });
        return `${nowYear}년에 두기로 했습니다. (${name})`;
      }
      if (act === "unkeep") {
        if (seen && cur?.kept_year !== seen) return "이미 처리되었습니다. 화면을 새로 불러왔습니다.";
        await setKept(p.pro_num, null, me, c);
        await log({ before: carryState(cur), after: carryState({ to_year: cur?.to_year ?? null, kept_year: null }), note: "이월 후보 확인을 취소(미확인)" });
        return `미확인으로 되돌렸습니다. (${name})`;
      }
      throw new FormError("알 수 없는 동작입니다.");
    });
    redirect(withMsg(back, said));
  }, "/projects/carry");
}
