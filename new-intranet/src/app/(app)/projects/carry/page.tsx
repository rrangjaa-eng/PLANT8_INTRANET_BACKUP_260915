import { invoiceItems } from "@/lib/invoices";
import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { qs, sp } from "@/lib/form";
import { won } from "@/lib/money";
import { kstYear, showDate, showDates } from "@/lib/dates";
import { advanceOf, baseYearOf, CARRY_FROM, carryGap } from "@/lib/carryRules";
import { listCode, shownName } from "@/lib/projectCode";
import { listCarry, type CarryRow } from "@/lib/repo/carry";
import { projectYears } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { ConfirmButton } from "@/components/Confirm";
import { carryDecide } from "../carryActions";
import { josa } from "@/lib/josa";
import { ActionForm } from "@/components/ActionForm";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "이월 후보" };

type State = "wait" | "carried" | "kept";
const STATES: { v: string; label: string }[] = [
  { v: "wait", label: "확인 전" },
  { v: "carried", label: "이월 확정" },
  { v: "kept", label: "그 해에 둠" }, // 화면에서는 「2026년에 둠」처럼 해 숫자로 보여 준다
  { v: "all", label: "전체" },
];

/** 이월 후보 (관리팀만): 그 해에 계산서가 덜 발행된 프로젝트를 골라 보여 주고, 관리팀이 줄마다 확정한다 */
export default async function CarryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminTeam();
  const q = sp(await searchParams);
  const thisYear = kstYear();
  // 년도 칸은 프로젝트 목록과 같은 목록을 쓴다(이월을 쓰기 시작한 해부터). 설정의 마지막 해도 같이 따른다
  const picked = Number(q.year) >= CARRY_FROM ? q.year : undefined;
  const years = (await projectYears(thisYear, picked ?? Math.max(CARRY_FROM, thisYear))).map(Number).filter((y) => y >= CARRY_FROM);
  const year = years.includes(Number(q.year)) ? Number(q.year) : Math.max(CARRY_FROM, thisYear);
  const view = STATES.some((s) => s.v === q.state) ? q.state : "wait";
  const stateOf = (r: CarryRow): State => (r.to_year !== null && r.to_year > year ? "carried" : r.kept_year === year ? "kept" : "wait");
  const all = (await listCarry(year)).map((r) => {
    const inv = invoiceItems(r);
    const eventYear = baseYearOf(r.project_edate, r.project_name);
    // 그 해 말까지 발행한 금액만 센다 (다음 해 발행분을 미리 적어 두어도 후보에서 빠지지 않게). 수정 화면의 「미발행」과 같은 함수
    const expect = Number(r.expect_total ?? 0);
    const gap = carryGap(expect, inv, year, eventYear);
    return { r, state: stateOf(r), total: gap.issued, expect, left: gap.left, reason: gap.reason, advance: advanceOf(inv, year + 1, eventYear), ...listCode(r.project_name) };
  }).filter((x) => x.state === "carried" || x.left > 0);
  const list = all.filter((x) => view === "all" || x.state === view);
  const sumOf = (s: State) => all.filter((x) => x.state === s).reduce((a, x) => a + x.advance, 0);
  const back = "/projects/carry" + qs({ year, state: view });
  const act = (x: (typeof all)[number], a: string, label: string, message: string, cls = "btn mini") => (
    <ActionForm action={carryDecide}>
      <input type="hidden" name="pro_num" value={x.r.pro_num} />
      <input type="hidden" name="carry_act" value={a} />
      <input type="hidden" name="from_year" value={year} />
      <input type="hidden" name="back" value={back} />
      <ConfirmButton message={message} className={cls}>{label}</ConfirmButton>
    </ActionForm>
  );

  return (
    <>
      <div className="head"><h1>이월 후보 <small className="muted">관리팀만 보임</small></h1></div>
      <Flash q={q} />
      <form className="panel filters" method="get">
        <label>년도
          <select name="year" defaultValue={year}>{years.map((y) => <option key={y}>{y}</option>)}</select>
        </label>
        <label>상태
          <select name="state" defaultValue={view}>{STATES.map((s) => <option key={s.v} value={s.v}>{s.v === "kept" ? `${year}년에 둠` : s.label}</option>)}</select>
        </label>
        <button className="btn primary" type="submit">검색</button>
      </form>
      <p className="muted">{year}년 프로젝트 가운데 그해 말까지 발행한 계산서가 견적금액보다 적은 프로젝트입니다. 「이월 확정」하면 {year + 1}년 프로젝트 목록과 합계로 옮겨집니다. 프로젝트 번호와 행사일은 바뀌지 않습니다.</p>
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th rowSpan={2}>번호</th><th rowSpan={2}>행사명</th><th rowSpan={2}>행사일</th><th rowSpan={2} className="gold">견적금액</th>
              <th colSpan={2} className="grp">계산서</th><th rowSpan={2}>이월 사유</th><th rowSpan={2} className="gold">이월하면 선수금</th><th rowSpan={2}>확인</th>
            </tr>
            <tr><th>발행</th><th>남음</th></tr>
          </thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.r.pro_num} className={x.state === "wait" ? undefined : "done"}>
                <td className="nowrap code">{x.code || "-"}</td>
                <td className="wrap name"><Link href={`/projects/${x.r.pro_num}/edit`}>{shownName(x.r.project_name)}</Link></td>
                <td className="nowrap">{showDates(x.r.project_date)}</td>
                <td className="n">{won(x.expect)}</td>
                <td className="n">{won(x.total)}</td>
                <td className="n">{won(Math.max(0, x.left))}</td>
                <td>{x.reason || "관리팀이 직접 이월"}</td>
                <td className="n">{won(x.advance)}</td>
                <td className="row-actions">
                  {x.state === "wait" && (
                    <>
                      {act(x, "carry", "이월 확정", `「${x.rest}」${josa(String(x.rest), "을를")} ${year + 1}년으로 이월하시겠습니까?\n${year + 1}년 프로젝트 목록과 합계로 옮겨집니다.`, "btn mini primary")}
                      {act(x, "keep", `${year}년에 둠`, `「${x.rest}」${josa(String(x.rest), "을를")} ${year}년에 두시겠습니까?`)}
                    </>
                  )}
                  {x.state === "carried" && (
                    <>
                      <span className="chip yes">이월 확정{x.r.to_year && x.r.to_year > year + 1 ? ` (${x.r.to_year}년까지)` : ""}</span>
                      {x.r.updated_at ? <span className="sub">{showDate(x.r.updated_at)} {x.r.by_name}</span> : null}
                    </>
                  )}
                  {x.state === "kept" && (
                    <>
                      <span className="chip no">{year}년에 둠</span>
                      {act(x, "unkeep", "다시 확인 전으로", `「${x.rest}」${josa(String(x.rest), "을를")} 다시 확인 전으로 돌리시겠습니까?`)}
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={9} className="c muted">{view === "all" ? `${year}년에는 이월 후보가 없습니다.` : `${year}년에 「${view === "kept" ? `${year}년에 둠` : STATES.find((s) => s.v === view)?.label}」 상태인 프로젝트가 없습니다. 상태를 「전체」로 바꿔 보세요.`}</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted">{year}년 말 선수금 합계: 이월 확정 {won(sumOf("carried"))}원 · 확인 전 후보를 모두 이월하면 {won(sumOf("carried") + sumOf("wait"))}원</p>
      <p className="muted">계산서는 모두 발행했고 비용만 다음 해에 나오는 프로젝트는 여기에 자동으로 나오지 않습니다. 그 프로젝트의 수정 화면 「계산서 발행」 칸에서 「{year + 1}년으로 이월」을 눌러 주세요.</p>
      <p className="muted">이월 확정을 되돌리려면 행사명을 눌러 수정 화면의 「계산서 발행」 칸에서 「이월 되돌리기」를 눌러 주세요.</p>
    </>
  );
}
