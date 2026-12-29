import { ListCols } from "@/components/ListCols";
import { invoiceItems } from "@/lib/invoices";
import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { qs, sp } from "@/lib/form";
import { won } from "@/lib/money";
import { eventDateOf, kstYear, projectDateLines, showDate, showDates } from "@/lib/dates";
import { advanceOf, baseYearOf, CARRY_FROM, carryAllowed, carryBasis, carryGap, carrySeen, carryUndoTo } from "@/lib/carryRules";
import { listCode, shownName } from "@/lib/projectCode";
import { carriedBy, listCarry, type CarryRow } from "@/lib/repo/carry";
import { projectYears } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { ConfirmButton } from "@/components/Confirm";
import { carryDecide } from "../carryActions";
import { josa } from "@/lib/josa";
import { ActionForm } from "@/components/ActionForm";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { looseHas, parseSort, sortList, sortParams, type SortValue } from "@/lib/sort";
import { FilterFold } from "@/components/FilterFold";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "이월 후보" };

type State = "wait" | "carried" | "kept";
const STATES: { v: string; label: string }[] = [
  { v: "wait", label: "미확인" },
  { v: "carried", label: "이월 확정" },
  { v: "kept", label: "이월 안 함" },
  { v: "all", label: "전체" },
];

/** 화면의 한 줄: 저장된 프로젝트와, 그 해 기준으로 계산한 계산서 금액·상태 */
type Row = { r: CarryRow; state: State; total: number; expect: number; left: number; reason: string; advance: number; basis: string; eventYear: number | null; code: string; rest: string };
/** 목록 머리글 정렬. 금액·사유는 화면이 계산하므로 SQL 이 아니라 여기서 정렬한다(sort.sortList) */
const CARRY_SORT: Record<string, (x: Row) => SortValue> = {
  code: (x) => (x.code ? Number(x.code) : null),
  name: (x) => x.rest.trim(),
  date: (x) => eventDateOf(x.r.project_date),
  expect: (x) => x.expect,
  issued: (x) => x.total,
  left: (x) => Math.max(0, x.left),
  reason: (x) => x.reason,
  advance: (x) => x.advance,
};

/** 이월 후보 (관리팀만): 그 해에 계산서가 덜 발행된 프로젝트를 골라 보여 주고, 관리팀이 줄마다 확정한다 */
export default async function CarryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireAdminTeam();
  const q = sp(await searchParams);
  const thisYear = kstYear();
  // 연도 칸은 프로젝트 목록과 같은 목록을 쓴다(이월을 쓰기 시작한 해부터). 설정의 마지막 해도 같이 따른다
  const picked = Number(q.year) >= CARRY_FROM ? q.year : undefined;
  const years = (await projectYears(thisYear, picked ?? Math.max(CARRY_FROM, thisYear))).map(Number).filter((y) => y >= CARRY_FROM);
  const year = years.includes(Number(q.year)) ? Number(q.year) : Math.max(CARRY_FROM, thisYear);
  const view = STATES.some((s) => s.v === q.state) ? q.state : "wait";
  const stateOf = (r: CarryRow): State => (r.to_year !== null && r.to_year > year ? "carried" : r.kept_year === year ? "kept" : "wait");
  const all = (await listCarry(year)).map((r): Row => {
    const inv = invoiceItems(r);
    const eventYear = baseYearOf(r.project_edate, r.project_name);
    // 그 해 말까지 발행한 금액만 센다 (다음 해 발행분을 미리 적어 두어도 후보에서 빠지지 않게). 수정 화면의 「미발행」과 같은 함수
    const expect = Number(r.expect_total ?? 0);
    const gap = carryGap(expect, inv, year, eventYear);
    const state = stateOf(r);
    // 보이는 글과 정렬이 같은 값을 쓴다
    const reason = gap.reason || (state === "kept" ? "" : "관리팀이 직접 이월");
    return { r, state, total: gap.issued, expect, left: gap.left, reason, basis: carryBasis(expect, inv, year, eventYear), eventYear, advance: advanceOf(inv, year + 1, eventYear), ...listCode(r.project_name) };
  })
    // 이미 정한 것(이월 확정·이월 안 함)은 계산서를 모두 발행한 뒤에도 남긴다: 빠지면 「미확인으로 되돌리기」를 누를 곳이 없다
    .filter((x) => x.state !== "wait" || x.left > 0);
  const search = (q.search ?? "").trim().slice(0, 100);
  const sort = parseSort(q, CARRY_SORT);
  const list = sortList(all.filter((x) => (view === "all" || x.state === view) && looseHas(x.r.project_name, search)), sort, CARRY_SORT);
  const deciders = await carriedBy(list.filter((x) => x.state === "carried").map((x) => x.r.pro_num), year);
  /** 이 해에서 이월을 확정한 사람. 변경 기록이 없으면(보관 기간이 지남) 표의 마지막 결정이 이 해의 이월일 때만 그 이름을 쓴다 */
  const decider = (r: CarryRow) => deciders.get(r.pro_num) ?? (r.to_year === year + 1 && r.kept_year === null && r.updated_at ? r : null);
  const canCarry = carryAllowed(year);
  const params = { year, state: view, search, ...sortParams(sort) };
  const sc: SortCtx = { base: "/projects/carry", params, sort };
  const sumOf = (s: State) => all.filter((x) => x.state === s).reduce((a, x) => a + x.advance, 0);
  const back = "/projects/carry" + qs(params);
  const act = (x: (typeof all)[number], a: string, label: string, message: string, cls = "btn mini", from = year) => (
    // 지문: 이 화면이 보여 준 결정. 그사이 다른 사람이 정했으면 저장이 멈춘다(carryActions)
    <ActionForm action={carryDecide}>
      <input type="hidden" name="pro_num" value={x.r.pro_num} />
      <input type="hidden" name="carry_act" value={a} />
      <input type="hidden" name="from_year" value={from} />
      <input type="hidden" name="_carry_seen" value={carrySeen(x.r)} />
      {(a === "carry" || a === "keep") && <input type="hidden" name="_basis" value={x.basis} />}
      <input type="hidden" name="back" value={back} />
      <ConfirmButton message={message} className={cls} ariaLabel={`${shownName(x.r.project_name)} ${label}`}>{label}</ConfirmButton>
    </ActionForm>
  );

  /** 「이월 되돌리기」: 두 해 넘긴 프로젝트는 한 해만 되돌아간다(carryUndoTo). 어느 해로 가는지 묻기 전에 알린다 */
  const undo = (x: Row) => {
    const to = Number(x.r.to_year);
    const prev = carryUndoTo(to, x.eventYear) ?? x.eventYear;
    return act(x, "undo", "이월 되돌리기", `「${x.rest}」의 이월을 되돌리시겠습니까?\n${to}년 목록과 합계에서 제외되고 ${prev ? `${prev}년` : "행사한 해"} 프로젝트 목록과 합계로 돌아갑니다.`, "btn mini", to);
  };

  return (
    <div className="m-page">
      <div className="head"><h1>이월 후보 <small className="muted">관리팀에만 표시</small></h1></div>
      <Flash q={q} />
      <FilterFold on={!!search || view !== "wait"}>
      <form className="panel filters one" method="get">
        <label>연도
          <select name="year" defaultValue={year}>{years.map((y) => <option key={y}>{y}</option>)}</select>
        </label>
        <label>상태
          <select name="state" defaultValue={view}>{STATES.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}</select>
        </label>
        <label>행사명<input name="search" defaultValue={search} size={16} maxLength={100} placeholder="행사명 또는 번호 일부" /></label>
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href={"/projects/carry" + qs({ year })}>초기화</Link>
        <span className="f-count"><b>{list.length.toLocaleString()}건</b></span>
      </form>
      </FilterFold>
      <p className="muted">{year}년 프로젝트 가운데 그해 말까지 발행한 계산서가 견적금액보다 적은 프로젝트입니다. {canCarry ? `「이월 확정」하면 ${year + 1}년 프로젝트 목록과 합계로 옮겨집니다. 프로젝트 번호와 행사일은 바뀌지 않습니다.` : `${year}년 뒤로는 이월할 수 없습니다.`}</p>
      <p className="muted f-count-m">{list.length.toLocaleString()}건</p>
      <div className="tbl-wrap m-cards m-carry">
        <table className="cols-carry">
          <ListCols of="carry" />
          <thead>
            <tr>
              <SortTh k="code" ctx={sc} rowSpan={2}>번호</SortTh><SortTh k="name" ctx={sc} rowSpan={2}>행사명</SortTh><SortTh k="date" ctx={sc} rowSpan={2}>행사일</SortTh><SortTh k="expect" ctx={sc} rowSpan={2} className="gold">견적금액</SortTh>
              <th colSpan={2} className="grp">계산서</th><SortTh k="reason" ctx={sc} rowSpan={2}>이월 사유</SortTh><SortTh k="advance" ctx={sc} rowSpan={2} className="gold">이월하면 선수금</SortTh><th rowSpan={2}>확인</th>
            </tr>
            <tr><SortTh k="issued" ctx={sc}><span className="sr grp-of">계산서 </span>발행</SortTh><SortTh k="left" ctx={sc}>미발행 잔액</SortTh></tr>
          </thead>
          <tbody>
            {list.map((x) => (
              <tr key={x.r.pro_num} className={x.state === "wait" ? undefined : "done"}>
                <td className="nowrap code m-no">{x.code || "-"}</td>
                <td className="wrap name m-title"><Link href={`/projects/${x.r.pro_num}/edit`}>{shownName(x.r.project_name)}</Link></td>
                <td className="dates m-date">{projectDateLines(x.r.project_date).map((d, i) => <span key={i}>{d}</span>)}</td>
                <td className="n" data-l="견적금액">{won(x.expect)}</td>
                <td className="n" data-l="계산서 발행">{won(x.total)}</td>
                <td className="n" data-l="미발행 잔액">{won(Math.max(0, x.left))}</td>
                <td data-l="이월 사유">{x.reason || "-"}</td>
                <td className="n" data-l="이월하면 선수금">{won(x.advance)}</td>
                <td className="row-actions m-acts">
                  {x.state === "wait" && (
                    <>
                      {canCarry && act(x, "carry", "이월 확정", `「${x.rest}」${josa(String(x.rest), "을를")} ${year + 1}년으로 이월하시겠습니까?\n${year + 1}년 프로젝트 목록과 합계로 옮겨집니다.`, "btn mini primary")}
                      {act(x, "keep", "이월 안 함", `「${x.rest}」${josa(String(x.rest), "을를")} 이월하지 않고 ${year}년 매출로 유지하시겠습니까?`)}
                    </>
                  )}
                  {x.state === "carried" && (
                    <>
                      <span className="chip yes">이월 확정{x.r.to_year && x.r.to_year > year + 1 ? ` (${x.r.to_year}년까지)` : ""}</span>
                      {decider(x.r) ? <span className="sub">{showDate(decider(x.r)!.updated_at)} {decider(x.r)!.by_name}</span> : null}
                      {undo(x)}
                    </>
                  )}
                  {x.state === "kept" && (
                    <>
                      <span className="chip no">이월 안 함</span>
                      {act(x, "unkeep", "미확인으로 되돌리기", `「${x.rest}」${josa(String(x.rest), "을를")} 미확인으로 되돌리시겠습니까?`)}
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={9} className="c muted m-full">{search ? `「${search}」에 맞는 프로젝트가 없습니다. 「초기화」를 눌러 검색 조건을 해제해 보세요.` : view === "all" ? `${year}년에는 이월 후보가 없습니다.` : `${year}년에 「${STATES.find((s) => s.v === view)?.label}」 상태인 프로젝트가 없습니다. 상태를 「전체」로 바꿔 보세요.`}</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted">{year}년 말 선수금 합계: 이월 확정 {won(sumOf("carried"))}원 · 미확인 후보를 모두 이월하면 {won(sumOf("carried") + sumOf("wait"))}원</p>
      {canCarry && <p className="muted">계산서는 모두 발행했고 비용만 다음 해에 나오는 프로젝트는 여기에 자동으로 표시되지 않습니다. 그 프로젝트의 수정 화면 「계산서 발행」 칸에서 「{year + 1}년으로 이월」을 눌러 주세요. 이미 한 번 이월한 프로젝트의 수정 화면에는 이 단추가 없습니다.</p>}
      <p className="muted">이월 확정을 되돌리려면 상태를 「이월 확정」으로 바꿔 검색한 뒤 「이월 되돌리기」를 눌러 주세요. 프로젝트 수정 화면의 「계산서 발행」 칸에도 같은 단추가 있습니다.</p>
    </div>
  );
}
