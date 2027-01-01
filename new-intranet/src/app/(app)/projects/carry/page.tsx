import { EventName } from "@/components/EventName";
import { EmptyActs } from "@/components/EmptyList";
import { ListCols } from "@/components/ListCols";
import Link from "next/link";
import { requireAdminTeam } from "@/lib/session";
import { qs, sp } from "@/lib/form";
import { won, cases } from "@/lib/money";
import { eventDateOf, kstYear, projectDateLines, showDate, yearInRange } from "@/lib/dates";
import { CARRY_FROM, carryAllowed, carrySeen } from "@/lib/carryRules";
import { listCode, shownName } from "@/lib/projectCode";
import { carriedBy, carryItems, carryStartYear, type CarryItem, type CarryRow, type CarryState } from "@/lib/repo/carry";
import { projectYears } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { SteadyBody } from "@/components/SteadyBody";
import { carryDecide } from "../carryActions";
import { ActionForm } from "@/components/ActionForm";
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { looseHas, parseSort, sortList, sortParams, type SortValue } from "@/lib/sort";
import { FilterFold } from "@/components/FilterFold";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "이월 후보" };

const STATES: { v: string; label: string }[] = [
  { v: "wait", label: "미확인" },
  { v: "carried", label: "이월 확정" },
  { v: "kept", label: "이월 안 함" },
  { v: "all", label: "전체" },
];

type Row = CarryItem & { code: string; rest: string };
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
  const picked = Number(q.year) >= CARRY_FROM && yearInRange(Number(q.year)) ? q.year : undefined;
  const start = picked ? Number(picked) : await carryStartYear(thisYear);
  const years = (await projectYears(thisYear, start)).map(Number).filter((y) => y >= CARRY_FROM);
  const year = years.includes(Number(q.year)) ? Number(q.year) : start;
  const view = STATES.some((s) => s.v === q.state) ? q.state : "wait";
  const all = (await carryItems(year)).map((x): Row => ({ ...x, ...listCode(x.r.project_name) }));
  const search = (q.search ?? "").trim().slice(0, 100);
  const sort = parseSort(q, CARRY_SORT);
  const list = sortList(all.filter((x) => (view === "all" || x.state === view) && looseHas(x.r.project_name, search)), sort, CARRY_SORT);
  const deciders = await carriedBy(list.filter((x) => x.state === "carried").map((x) => x.r.pro_num), year);
  /** 이 해에서 이월을 확정한 사람. 변경 기록이 없으면(보관 기간이 지남) 표의 마지막 결정이 이 해의 이월일 때만 그 이름을 쓴다 */
  const decider = (r: CarryRow) => deciders.get(r.pro_num) ?? (r.to_year === year + 1 && r.kept_year === null && r.updated_at ? r : null);
  const canCarry = carryAllowed(year);
  const params = { year, state: view, search, ...sortParams(sort) };
  const sc: SortCtx = { base: "/projects/carry", params, sort };
  const sumOf = (s: CarryState) => all.filter((x) => x.state === s).reduce((a, x) => a + x.advance, 0);
  const back = "/projects/carry" + qs(params);
  const act = (x: (typeof all)[number], a: string, label: string, cls = "btn mini", from = year, off = false, name = label) => (
    // 지문: 이 화면이 보여 준 결정. 그사이 다른 사람이 정했으면 저장이 멈춘다(carryActions)
    <ActionForm action={carryDecide}>
      <input type="hidden" name="pro_num" value={x.r.pro_num} />
      <input type="hidden" name="carry_act" value={a} />
      <input type="hidden" name="from_year" value={from} />
      <input type="hidden" name="_carry_seen" value={carrySeen(x.r)} />
      {(a === "carry" || a === "keep") && <input type="hidden" name="_basis" value={x.basis} />}
      <input type="hidden" name="back" value={back} />
      <button type="submit" className={cls} aria-label={`${shownName(x.r.project_name)} ${name}`} disabled={off}>{label}</button>
    </ActionForm>
  );

  /** 「이월 되돌리기」: 두 해 넘긴 프로젝트는 한 해만 되돌아간다(carryUndoTo). 어느 해로 갔는지는 처리한 뒤 안내가 알린다 */
  const undo = (x: Row, label = "이월 되돌리기") => act(x, "undo", label, "btn mini", Number(x.r.to_year), x.r.kept_year === x.r.to_year, "이월 되돌리기");
  const unkeep = (x: Row, label = "미확인으로 되돌리기") => act(x, "unkeep", label, "btn mini", year, false, "미확인으로 되돌리기");
  /** 방금 정한 프로젝트(carryActions): 묻지 않고 처리했으므로 안내 줄에서 바로 되돌릴 수 있게. 지금 상태를 보고 낸다 */
  const just = q.msg ? all.find((x) => String(x.r.pro_num) === q.undo) : undefined;

  return (
    <div className="m-page">
      <div className="head"><h1>이월 후보 <small className="muted">관리팀에만 표시</small></h1></div>
      <Flash stick q={q} act={just?.state === "carried" ? undo(just, "되돌리기") : just?.state === "kept" ? unkeep(just, "되돌리기") : undefined} />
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
        <span className="f-count"><b>{cases(list.length)}</b></span>
      </form>
      </FilterFold>
      <p className="muted">{canCarry ? `${year}년 말까지 발행한 계산서가 견적금액보다 적은 프로젝트입니다.` : `${year}년 뒤로는 이월할 수 없습니다.`}</p>
      <p className="muted f-count-m">{cases(list.length)}</p>
      <div className="tbl-wrap m-cards m-carry">
        <table className="cols-carry">
          <ListCols of="carry" />
          <SortHead ctx={sc}>
            <tr>
              <SortTh k="code" ctx={sc} rowSpan={2}>번호</SortTh><SortTh k="name" ctx={sc} rowSpan={2} className="l">행사명</SortTh><SortTh k="date" ctx={sc} rowSpan={2}>행사일</SortTh><SortTh k="expect" ctx={sc} rowSpan={2} className="n">견적금액</SortTh>
              <th colSpan={2} className="grp">계산서</th><SortTh k="reason" ctx={sc} rowSpan={2} className="l">이월 사유</SortTh><SortTh k="advance" ctx={sc} rowSpan={2} className="n">이월하면 선수금</SortTh><th rowSpan={2} className="l">확인</th>
            </tr>
            <tr><SortTh k="issued" ctx={sc} className="n"><span className="sr grp-of">계산서 </span>발행</SortTh><SortTh k="left" ctx={sc} className="n">미발행 잔액</SortTh></tr>
          </SortHead>
          <SteadyBody sig={list.map((x) => `${x.r.pro_num}${x.state}`).join()}>
            {list.map((x) => (
              <tr key={x.r.pro_num} className={x.state === "wait" ? undefined : "done"}>
                <td className="nowrap code m-no">{x.code || "-"}</td>
                <td className="wrap name m-title"><Link href={`/projects/${x.r.pro_num}/edit`}><EventName name={x.r.project_name} /></Link></td>
                <td className="dates m-date">{projectDateLines(x.r.project_date).map((d, i) => <span key={i}>{d}</span>)}</td>
                <td className="n" data-l="견적금액">{won(x.expect)}</td>
                <td className="n" data-l="계산서 발행">{won(x.total)}</td>
                <td className="n k" data-l="미발행 잔액">{won(Math.max(0, x.left))}</td>
                <td className="l" data-l="이월 사유">{x.reason || "-"}</td>
                <td className="n" data-l="이월하면 선수금">{won(x.advance)}</td>
                <td className="row-actions m-acts">
                  {x.state === "wait" && (
                    <>
                      {canCarry && act(x, "carry", "이월 확정", "btn mini primary")}
                      {act(x, "keep", "이월 안 함")}
                    </>
                  )}
                  {x.state === "carried" && (
                    <>
                      <span className="chip yes">이월 확정{x.r.to_year && x.r.to_year > year + 1 ? ` (${x.r.to_year}년까지)` : ""}</span>
                      {decider(x.r) ? <span className="sub">{showDate(decider(x.r)!.updated_at)} {decider(x.r)!.by_name}</span> : null}
                      {x.r.kept_year === x.r.to_year && <span className="sub">{x.r.kept_year}년 이월 안 함</span>}
                      {undo(x)}
                    </>
                  )}
                  {x.state === "kept" && (
                    <>
                      <span className="chip no">이월 안 함</span>
                      {unkeep(x)}
                    </>
                  )}
                </td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan={9} className="c muted m-full">
              <EmptyActs text={search ? "맞는 프로젝트가 없습니다." : view === "wait" ? `${year}년에는 확인할 이월 후보가 없습니다.` : view === "all" ? `${year}년에는 이월 후보가 없습니다.` : "맞는 프로젝트가 없습니다."}
                acts={[view !== "all" && ["모든 상태 보기", "/projects/carry" + qs({ year, state: "all", search })], (!!search || (view !== "wait" && view !== "all")) && ["초기화", "/projects/carry" + qs({ year })]]} />
            </td></tr>}
          </SteadyBody>
        </table>
      </div>
      <p className="muted">{year}년 말 선수금 합계: 이월 확정 {won(sumOf("carried"))}원 · 미확인 후보를 모두 이월하면 {won(sumOf("carried") + sumOf("wait"))}원</p>
      {canCarry && <p className="muted">비용만 {year + 1}년에 나오는 프로젝트는 그 프로젝트의 수정 화면 「계산서 발행」 칸에서 이월합니다.</p>}
    </div>
  );
}
