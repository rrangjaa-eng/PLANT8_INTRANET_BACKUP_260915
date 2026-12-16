"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { FormError, num, safePath, str, withMsg } from "@/lib/form";
import { run } from "@/lib/action";
import { isAdminTeam } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { baseYearOf, CARRY_FROM } from "@/lib/carryRules";
import { getCarry, projectYearOf, setCarry, setKept } from "@/lib/repo/carry";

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
    const name = p.project_name ?? "";
    const cur = await getCarry(p.pro_num);
    const eventYear = baseYearOf(p.project_edate, p.project_name);
    const nowYear = (await projectYearOf(p.pro_num)) ?? eventYear;
    const log = (note: string, after: number | null) =>
      audit(me, { kind: "project", action: "수정", num: p.pro_num, pro: p.pro_num, title: name, before: { carry_year: cur?.to_year ?? "" }, after: { carry_year: after ?? "" }, note });

    if (act === "carry") {
      if (!nowYear) throw new FormError("행사 시작일도 프로젝트 번호도 없어 어느 해 프로젝트인지 알 수 없습니다. 행사일을 먼저 적어 주세요.");
      if (nowYear < CARRY_FROM) throw new FormError(`이월은 ${CARRY_FROM}년 프로젝트부터 씁니다. ${nowYear}년 프로젝트의 기록은 그대로 둡니다.`);
      // 이월 후보 화면에서 보던 해와 지금 해가 다르면(다른 창에서 이미 확정) 한 번 더 넘기지 않는다
      const from = num(fd, "from_year");
      if (from && from !== nowYear) redirect(withMsg(back, "이미 처리된 이월입니다. 화면을 새로 불러왔습니다."));
      await setCarry(p.pro_num, nowYear + 1, me);
      await log(`${nowYear}년에서 ${nowYear + 1}년으로 이월 확정`, nowYear + 1);
      redirect(withMsg(back, `${nowYear + 1}년으로 이월했습니다. 이제 ${nowYear + 1}년 프로젝트 목록과 합계에 나옵니다. (${name})`));
    }
    if (act === "undo") {
      if (!cur?.to_year) redirect(withMsg(back, "이월되지 않은 프로젝트입니다. 화면을 새로 불러왔습니다."));
      const seen = num(fd, "from_year");
      if (seen && seen !== cur.to_year) redirect(withMsg(back, "이미 처리된 이월입니다. 화면을 새로 불러왔습니다."));
      // 두 해 이상 넘긴 프로젝트는 한 해씩 되돌린다
      const prev = eventYear && cur.to_year - 1 > eventYear ? cur.to_year - 1 : null;
      await setCarry(p.pro_num, prev, me);
      await log(`이월 되돌림 (${cur.to_year}년 → ${prev ?? eventYear ?? "행사한 해"}년)`, prev);
      redirect(withMsg(back, `이월을 되돌렸습니다. 다시 ${prev ?? eventYear ?? "행사한 해"}년 프로젝트 목록에 나옵니다. (${name})`));
    }
    // 이월 후보 화면에서 보던 해와 지금 해가 다르면(그사이 다른 사람이 이월) 엉뚱한 해에 적용하지 않는다
    const seenYear = num(fd, "from_year");
    if (act === "keep") {
      if (!nowYear) throw new FormError("행사 시작일도 프로젝트 번호도 없어 어느 해 프로젝트인지 알 수 없습니다.");
      if (seenYear && seenYear !== nowYear) redirect(withMsg(back, "그사이 다른 사람이 이 프로젝트를 이월했습니다. 화면을 새로 불러왔습니다."));
      await setKept(p.pro_num, nowYear, me);
      await audit(me, { kind: "project", action: "수정", num: p.pro_num, pro: p.pro_num, title: name, note: `이월 후보 확인: ${nowYear}년에 둠` });
      redirect(withMsg(back, `${nowYear}년에 두기로 했습니다. (${name})`));
    }
    if (act === "unkeep") {
      if (seenYear && cur?.kept_year !== seenYear) redirect(withMsg(back, "이미 처리되었습니다. 화면을 새로 불러왔습니다."));
      await setKept(p.pro_num, null, me);
      await audit(me, { kind: "project", action: "수정", num: p.pro_num, pro: p.pro_num, title: name, note: "이월 후보 확인을 취소(다시 확인 전)" });
      redirect(withMsg(back, `다시 확인 전으로 돌렸습니다. (${name})`));
    }
    throw new FormError("알 수 없는 동작입니다.");
  }, "/projects/carry");
}
