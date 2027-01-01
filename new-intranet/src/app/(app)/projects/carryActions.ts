"use server";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { backOf, FormError, num, str, withMsg } from "@/lib/form";
import { run, sameVer } from "@/lib/action";
import { isAdminTeam } from "@/lib/roles";
import { audit } from "@/lib/audit";
import { baseYearOf, CARRY_FROM, carryAllowed, carryBasis, carrySeen, carryUndoTo } from "@/lib/carryRules";
import { carryLog, carryNow, expectTotal, getCarry, setCarry, setKept, withCarry } from "@/lib/repo/carry";
import { invoiceItems } from "@/lib/invoices";
import { YEAR_MAX } from "@/lib/dates";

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
    const back = backOf(fd, `/projects/${p.pro_num}/edit`);
    // 읽기·판단·쓰기·변경 기록을 한 트랜잭션에서 한다(withCarry). 옮겨 가기(redirect)는 끝난 뒤에
    /** 방금 정한 것(이월 확정·이월 안 함). 이미 정해져 있던 것을 다시 누른 답이면 false */
    let decided = false;
    const said = await withCarry(p.pro_num, async (c, now) => {
      const name = now.project_name ?? "";
      const cur = now.carry;
      const eventYear = baseYearOf(now.project_edate, now.project_name);
      const nowYear = now.year ?? eventYear;
      // 바꾼 뒤의 이월 상태를 같은 트랜잭션에서 다시 읽어, 함께 지워진 「이월 안 함」까지 앞뒤 값을 적는다
      const log = async (note: string) =>
        audit(me, { kind: "project", action: "수정", num: p.pro_num, pro: p.pro_num, title: name, before: carryLog(cur), after: carryLog(await getCarry(p.pro_num, c)), note }, c);
      const nowSays = carryNow(cur, nowYear);
      const already = (what: string) => `이미 ${what} ${nowSays} (${name})`;
      const stop = (why: string, how: string): never => {
        throw new FormError(`${why} ${nowSays} 아무것도 바꾸지 않았습니다. ${how} (${name})`);
      };
      // 화면에서 보던 해(이월·이월 안 함은 지금 속한 해, 되돌리기는 이월된 해, 미확인으로 되돌리기는 「이월 안 함」의 해)
      const seen = num(fd, "from_year");
      const MISSING = "화면 정보가 누락되어 처리하지 않았습니다. 화면을 새로 불러와 다시 눌러 주세요.";
      /**
       * 본 해가 지금과 같고, 화면이 본 이월 상태(_carry_seen)가 지금 상태 그대로일 때만 바꾼다(빈 값은 「같음」이 아니다).
       * 해만 견주던 때는 「이월 안 함」이 해를 바꾸지 않아, 옛 화면의 이월 확정이 그 결정을 말없이 지웠다.
       */
      const fresh = (year: number | null | undefined) => {
        if (!str(fd, "_carry_seen", 200)) throw new FormError(MISSING);
        if (seen !== year || !sameVer(str(fd, "_carry_seen", 200), carrySeen(cur)))
          stop("이 화면을 연 뒤에 이월 상태가 바뀌었습니다.", "지금 상태를 확인하고 다시 눌러 주세요.");
      };
      /** 이월 후보 화면의 단추: 보고 판단한 금액이 그대로일 때만. 수정 화면의 단추는 후보인지와 상관없이 이월하므로 보내지 않는다 */
      const sameBasis = async (year: number) => {
        const sent = fd.get("_basis");
        if (sent === null) return;
        if (!sameVer(String(sent), carryBasis(await expectTotal(p.pro_num, c), invoiceItems(now), year, eventYear, now.reserve)))
          stop("이 화면을 연 뒤에 견적금액이나 계산서가 바뀌었습니다.", "지금 금액을 확인하고 그래도 정하려면 다시 눌러 주세요. 계산서가 모두 발행되었으면 이월 후보 목록에서 제외됩니다.");
      };
      // 「이월 안 함」 결정은 그 결정을 되돌리는 단추로만 바뀐다. 수정 화면은 이 결정을 보여 주지 않으므로 거기서 눌러도 지우지 않는다
      const notKept = () => {
        if (nowYear && cur?.kept_year === nowYear)
          stop("「이월 안 함」으로 정한 프로젝트입니다.", `바꾸려면 이월 후보 화면에서 연도 ${nowYear}년, 상태 「이월 안 함」으로 검색해 「미확인으로 되돌리기」을 먼저 눌러 주세요.`);
      };

      if (act === "carry") {
        if (!nowYear) throw new FormError("행사 시작일도 프로젝트 번호도 없어 어느 해 프로젝트인지 알 수 없습니다. 행사일을 먼저 입력해 주세요.");
        if (!seen) throw new FormError(MISSING);
        if (cur?.to_year === seen + 1) return already("이월된 프로젝트입니다.");
        notKept();
        fresh(nowYear);
        if (nowYear >= YEAR_MAX) throw new FormError(`${YEAR_MAX}년 뒤로는 이월할 수 없습니다.`);
        if (!carryAllowed(nowYear)) throw new FormError(`이월은 ${CARRY_FROM}년 프로젝트부터 적용합니다. ${nowYear}년 프로젝트의 기록은 그대로 둡니다.`);
        await sameBasis(nowYear);
        await setCarry(p.pro_num, nowYear + 1, me, c);
        await log(`${nowYear}년에서 ${nowYear + 1}년으로 이월 확정`);
        decided = true;
        return `${nowYear + 1}년으로 이월했습니다. 이제 ${nowYear + 1}년 프로젝트 목록과 합계에 표시됩니다. (${name})`;
      }
      if (act === "undo") {
        if (!seen) throw new FormError(MISSING);
        if (!cur?.to_year || cur.to_year < seen) return already("이월을 되돌린 프로젝트입니다.");
        notKept();
        fresh(cur.to_year);
        const prev = carryUndoTo(cur.to_year, eventYear);
        await setCarry(p.pro_num, prev, me, c);
        await log(`이월 되돌림 (${cur.to_year}년 → ${prev ?? eventYear ?? "행사한 해"}년)`);
        return `이월을 되돌렸습니다. 다시 ${prev ?? eventYear ?? "행사한 해"}년 프로젝트 목록에 표시됩니다. (${name})`;
      }
      if (act === "keep") {
        if (!nowYear) throw new FormError("행사 시작일도 프로젝트 번호도 없어 어느 해 프로젝트인지 알 수 없습니다.");
        if (seen === nowYear && cur?.kept_year === nowYear) return already("「이월 안 함」으로 정한 프로젝트입니다.");
        fresh(nowYear);
        await sameBasis(nowYear);
        await setKept(p.pro_num, nowYear, me, c);
        await log(`이월 후보 확인: 이월 안 함(${nowYear}년 매출)`);
        decided = true;
        return `${nowYear}년 매출로 유지합니다. (${name})`;
      }
      if (act === "unkeep") {
        if (!cur?.kept_year && (!cur?.to_year || cur.to_year <= seen)) return already("미확인으로 되돌린 프로젝트입니다.");
        fresh(cur?.kept_year);
        await setKept(p.pro_num, null, me, c);
        await log("이월 후보 확인을 취소(미확인)");
        return `미확인으로 되돌렸습니다. (${name})`;
      }
      throw new FormError("알 수 없는 동작입니다.");
    });
    // 이월 후보 화면은 묻지 않고 처리하므로 안내 줄에 「되돌리기」를 낸다(projects/carry/page.tsx). 안내 칸은 결과 뒤에 붙인다(withMsg)
    redirect(withMsg(back, said) + (decided && back.startsWith("/projects/carry") ? `&undo=${p.pro_num}` : ""));
  }, "/projects/carry");
}
