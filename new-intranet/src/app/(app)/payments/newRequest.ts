import "server-only";
import { withMsg } from "@/lib/form";
import { sameId, type Member } from "@/lib/roles";
import { groupPickProblem, isOpenLine, lineStatusOf, projectLocked } from "@/lib/rules";
import { QUO_NUM_LEN } from "@/lib/schema";
import type { getLines } from "@/lib/repo/lines";
import { payeesOf } from "@/lib/repo/accounts";
import { getMemberById } from "@/lib/repo/members";
import { paymentForLine, paymentVisible } from "@/lib/repo/payments";

/**
 * 고른 항목으로 새 페이먼트를 쓸 수 없으면 보낼 곳(까닭을 단 주소), 쓸 수 있으면 null.
 * 요청서를 열 때와 저장할 때가 이 함수 하나를 쓴다. 예전엔 저장이 거절되면 쓰던 요청서로 돌려보내고 그 화면이 다시 다른 곳으로 보내,
 * 두 번 옮기는 사이 적던 내용을 알리는 글이 지워졌다(5차 검토 6). 저장도 마지막 갈 곳으로 바로 보낸다.
 * typed: 적던 내용이 있다(저장하려다 막혔다). 완료 안내(msg)로 보내면 되채우기(FormKeeper)가 저장된 줄 알고 적던 것을 버리므로 늘 오류로 보낸다.
 */
export async function newRequestStop(o: {
  me: Member; project: Parameters<typeof projectLocked>[0]; proNum: number; lineNums: number[]; lines: Awaited<ReturnType<typeof getLines>>; typed: boolean;
}): Promise<string | null> {
  const { me, proNum, lineNums, lines } = o;
  const unsaved = o.typed ? " 적던 페이먼트는 저장하지 않았습니다." : "";
  const toLines = (why: string) => withMsg(`/projects/${proNum}/lines`, why + unsaved, "error");
  if (lines.length !== lineNums.length) return toLines("고른 항목을 찾을 수 없습니다. 이미 지워졌을 수 있습니다. 다시 골라 주세요.");
  for (const l of lines) {
    const made = await paymentForLine(proNum, l.num);
    if (made) {
      // 고른 항목이 모두 그 한 장에 묶여 있으면 그 페이먼트를 연다
      if (lineNums.every((n) => made.line_nums.includes(n)) && (await paymentVisible(me, made))) {
        const to = `/payments/request?num=${made.num}`;
        const own = sameId(made.pay_wirteid, me.neo_id);
        if (own && !o.typed) return withMsg(to, "이 항목은 이미 페이먼트가 있어 그 페이먼트를 열었습니다.");
        const by = own ? "이미 만든" : `${((await getMemberById((made.pay_wirteid ?? "").trim()))?.neo_name ?? "").trim() || "다른 사람"} 님이 먼저 만든`;
        return withMsg(to, `고른 항목은 ${by} 페이먼트가 있어 그 페이먼트를 열었습니다.${unsaved}`, "error");
      }
      if (lines.length === 1) return toLines(`이 항목은 이미 다른 사람이 올린 페이먼트(P.NO ${made.num})가 있습니다.`);
      return toLines(`고른 항목 가운데 이미 페이먼트(P.NO ${made.num})가 있는 항목이 있습니다. 그 항목을 빼고 다시 골라 주세요.`);
    }
    if (!isOpenLine(l)) return toLines(`고른 항목 가운데 페이먼트로 올릴 수 없는 항목(${lineStatusOf(l)})이 있습니다.`);
  }
  const why = groupPickProblem(lines.map((l) => l.quo_company));
  if (why) return toLines(why + (projectLocked(o.project) && lines.some((l) => !(l.quo_company ?? "").trim()) ? " 관리팀·대표 승인이 끝난 프로젝트라 항목을 고칠 수 없습니다." : ""));
  if (lineNums.join(",").length > QUO_NUM_LEN) return toLines(`한 페이먼트에 묶은 항목이 너무 많습니다(${lineNums.length}건). 항목을 나눠 두 장으로 요청해 주세요.`);
  const { problem } = await payeesOf(lines[lines.length - 1]?.quo_company ?? "");
  return problem ? toLines(problem) : null;
}
