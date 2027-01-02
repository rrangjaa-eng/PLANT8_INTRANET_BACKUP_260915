import { EventName } from "@/components/EventName";
import { logoOf } from "@/lib/siteLogo";
import { ListCols } from "@/components/ListCols";
import { invoiceItems } from "@/lib/invoices";
import Link from "next/link";
import { Once } from "@/components/Once";
import { requireMgmt } from "@/lib/session";
import { qs, sp } from "@/lib/form";
import { signedAmount, won, cases, hugeTotal } from "@/lib/money";
import { eventDateOf, kstYear, projectDateLines, yearInRange } from "@/lib/dates";
import { isAdminTeam } from "@/lib/roles";
import { getSettings } from "@/lib/settings";
import { PrintFoot, PrintHead } from "@/components/PrintHead";
import { baseYearOf, ledgerCalc, ledgerStartYear, REASON_ADVANCE_MISSING, REASON_RESERVE_MISSING, REASON_UNEXPLAINED, ledgerTotals, type LedgerCalc, type LedgerTotals } from "@/lib/carryRules";
import { ROOM, roomy } from "@/lib/payPrint";
import { listCode, shownName } from "@/lib/projectCode";
import { basisOf, findForLedger, GAP_SORT, LEDGER_FIND_MAX, MISMATCH_SORT, issuedOutside, ledgerSig, listLedger, type LedgerRow } from "@/lib/repo/ledger";
import { projectYears } from "@/lib/repo/projects";
import { Flash } from "@/components/Flash";
import { MoneyInput } from "@/components/AmountInput";
import { PrintButton, PrintUnsaved } from "@/components/PrintButton";
import { SegTabs } from "@/components/SegTabs";
import { LinkWait } from "@/components/LinkWait";
import { DelButton } from "@/components/DelButton";
import { addLedger, removeLedger, saveLedgerAll } from "./actions";
import { josa } from "@/lib/josa";
import { personName } from "@/lib/personName";
import { ActionForm } from "@/components/ActionForm";
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortList, sortParams, type SortValue } from "@/lib/sort";
import { FilterFold } from "@/components/FilterFold";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "회계 원장 대조표" };

type Line = { r: LedgerRow; c: LedgerCalc; code: string; rest: string };

/** 대조표 머리글 정렬. 인트라넷 금액·차이는 화면이 계산하므로 여기서 정렬한다(sort.sortList). 출력도 화면과 같은 순서로 찍힌다 */
const LEDGER_SORT: Record<string, (l: Line) => SortValue> = {
  code: (l) => (l.code ? Number(l.code) : null),
  name: (l) => l.rest.trim(),
  date: (l) => eventDateOf(l.r.project_date),
  sysSales: (l) => l.c.sysSales,
  sales: (l) => (l.r.sales === null ? null : Number(l.r.sales)),
  salesDiff: (l) => l.c.salesDiff,
  sysCost: (l) => l.c.sysCost,
  cost: (l) => (l.r.cost === null ? null : Number(l.r.cost)),
  costDiff: (l) => l.c.costDiff,
};

const calcOf = (r: LedgerRow, year: number): LedgerCalc =>
  ledgerCalc({
    year,
    projYear: r.proj_year === null ? null : Number(r.proj_year),
    eventYear: baseYearOf(r.project_edate, r.project_name),
    carried: r.carry_year !== null,
    invoices: invoiceItems(r),
    reserve: r.reserve,
    execute: Number(r.execute_total ?? 0),
    sales: r.sales === null ? null : Number(r.sales),
    cost: r.cost === null ? null : Number(r.cost),
  });

/** 회계 원장이나 인트라넷에서 고칠 것이 있는 까닭: 경고 색 */
const WARN_REASONS = new Set<string>([REASON_UNEXPLAINED, REASON_ADVANCE_MISSING, REASON_RESERVE_MISSING]);

/** 줄의 지문. 아직 입력하지 않은 줄은 「입력 전」 표시가 된다 */
const sigOf = (r: LedgerRow) => ledgerSig(r.entered ? r : undefined);

const diffCls = (n: number | null) => (n ? (n < 0 ? "n minus" : "n plus") : "n");
const amt = (n: number | null) => (n === null ? "" : won(Number(n)));

/**
 * 대조표 화면의 인쇄 쪽 설정: A4 가로. 이 화면이 열려 있을 때만 문서에 들어가므로 이름 붙은 쪽(@page 이름)이 필요 없다.
 * 쪽 크기 지정을 모르는 브라우저는 세로로 찍고, 그때는 globals.css 「세로로 찍힐 때」 규칙이 칸을 맞춘다.
 */
const LEDGER_PAGE = "@media print { @page { size: A4 landscape; margin: 12mm; } }";

/** 합계 줄 (화면·A4 출력이 같이 쓴다). 회계 원장 칸이 빈 줄은 합계에서 빠지므로 몇 건, 얼마인지 적는다 */
function TotalRow({ t, print }: { t: LedgerTotals; print: boolean }) {
  // 출력 양식은 줄과 같이 색 없이 (화면만 +·− 색)
  const diff = (n: number) => (print ? "n" : diffCls(n));
  const blank = [t.salesBlank ? `매출 빈 칸 ${t.salesBlank}건(${won(t.salesBlankSys)}원)` : "", t.costBlank ? `비용 빈 칸 ${t.costBlank}건(${won(t.costBlankSys)}원)` : ""].filter(Boolean).join(" · ");
  return (
    <tfoot>
      <tr className={`total ${hugeTotal(t.sysSales, t.sales, t.sysCost, t.cost)}`}>
        <td colSpan={3} className="m-title">합계 ({cases(t.count)})</td>
        <td className="n" data-l="인트라넷 매출">{won(t.sysSales)}</td><td className="n" data-l="회계 원장 매출">{won(t.sales)}</td><td className={`${diff(t.salesDiff)} m-full`} data-l="매출 차이">{signedAmount(t.salesDiff)}</td>
        <td className="n" data-l="인트라넷 비용">{won(t.sysCost)}</td><td className="n" data-l="회계 원장 비용">{won(t.cost)}</td><td className={`${diff(t.costDiff)} m-full`} data-l="비용 차이">{signedAmount(t.costDiff)}</td>
        <td className={print ? "l" : "wrap why m-full"}>{blank ? `${blank}은 합계에서 제외` : ""}</td>
      </tr>
    </tfoot>
  );
}

/** 다른 해 프로젝트면 시스템 금액 0 아래에 어느 해 프로젝트인지 적는다 */
function Sys({ v, l }: { v: number; l: Line }) {
  return <>{won(v)}{!l.c.own && l.r.proj_year ? <span className="sub">{l.r.proj_year}년 프로젝트</span> : null}</>;
}

/** 회계 원장 대조표 (관리팀·대표만): 그 해 프로젝트마다 시스템 금액과 회계 원장 금액을 나란히 놓고 매출·비용의 차이와 이유를 보여 준다 */
export default async function LedgerPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const me = await requireMgmt();
  const canEdit = isAdminTeam(me);
  const q = sp(await searchParams);
  const start = ledgerStartYear();
  // 주소로 들어온 해는 연도 칸에 없어도 그 해를 보여 준다 (말없이 처음 여는 해로 돌아가지 않게)
  const [years, st] = await Promise.all([projectYears(kstYear(), yearInRange(Number(q.year)) ? q.year : start), getSettings()]);
  const year = years.includes(q.year) ? Number(q.year) : start;
  const tab = q.tab === "basis" ? "basis" : "ledger";
  const search = (q.search ?? "").trim().slice(0, 100);
  const find = canEdit ? (q.find ?? "").trim().slice(0, 100) : "";
  const tabs = (
    <SegTabs>
      <Link href={"/ledger" + qs({ year })} aria-current={tab === "ledger" ? "page" : undefined}>대조표<LinkWait /></Link>
      <Link href={"/ledger" + qs({ tab: "basis", year })} aria-current={tab === "basis" ? "page" : undefined}>두 기준 매출<LinkWait /></Link>
    </SegTabs>
  );
  if (tab === "basis") return <BasisTab year={year} years={years} tabs={tabs} q={q} />;
  const [rows, found, outside] = await Promise.all([listLedger(year, search), find ? findForLedger(year, find) : Promise.resolve([] as LedgerRow[]), issuedOutside(year)]);
  const sort = parseSort(q, LEDGER_SORT);
  const all: Line[] = sortList(rows.map((r) => ({ r, c: calcOf(r, year), ...listCode(r.project_name) })), sort, LEDGER_SORT);
  /** 미입력: 그 해 프로젝트 가운데 회계 원장 매출이나 비용이 빈 줄 (다른 해 프로젝트는 한쪽만 있는 것이 보통이다) */
  const todo = (l: Line) => l.c.own && (l.r.sales === null || l.r.cost === null);
  const blank = q.blank === "1" ? "1" : undefined;
  const lines = blank ? all.filter(todo) : all;
  /** 출력에는 회계 원장 금액을 입력한 프로젝트만 (「미입력만」 보기와 상관없이) */
  const printLines = all.filter((l) => l.r.entered);
  const totalOf = (list: Line[]) => ledgerTotals(list.map((l) => ({ c: l.c, sales: l.r.sales, cost: l.r.cost })));
  const sc: SortCtx = { base: "/ledger", params: { year, search, blank, find }, sort };
  // 저장·추가·삭제 뒤에도, 찾기를 열고 닫을 때도 보던 화면(검색·정렬·찾기)을 지킨다: 찾기가 닫히면 다른 줄에 적던 금액이 사라졌다
  const view = { year, search, blank, ...sortParams(sort) };
  const back = "/ledger" + qs({ ...view, find });
  const printed = { at: Date.now(), by: personName(me.neo_name, me.neo_id) };
  // 두 줄 머리글: 화면은 누르면 정렬되고, 출력은 글자만(링크·화살표 없이)
  const th = (k: string, label: React.ReactNode, p: { rowSpan?: number; className?: string } = {}, print = false) =>
    print ? <th {...p}>{label}</th> : <SortTh k={k} ctx={sc} {...p}>{label}</SortTh>;
  /** 아래 줄 머리글: 위 줄 이름은 화면 읽기 프로그램과 휴대폰 정렬 단추에서만 함께 읽힌다 */
  const of = (grp: string, label: string) => <><span className="sr grp-of">{grp} </span>{label}</>;
  const head = (print: boolean) => {
    const rows = <>
      <tr>
        {th("code", "번호", { rowSpan: 2 }, print)}{th("name", "행사명", { rowSpan: 2, className: "l" }, print)}{th("date", "행사일", { rowSpan: 2 }, print)}
        <th colSpan={3} className="grp">매출</th><th colSpan={3} className="grp">비용</th><th rowSpan={2} className="l">차이가 나는 이유</th>
      </tr>
      <tr>
        {th("sysSales", of("매출", "인트라넷"), { className: "n" }, print)}{th("sales", of("매출", "회계 원장"), { className: "n" }, print)}{th("salesDiff", of("매출", "차이"), { className: "n" }, print)}
        {th("sysCost", of("비용", "인트라넷"), { className: "n" }, print)}{th("cost", of("비용", "회계 원장"), { className: "n" }, print)}{th("costDiff", of("비용", "차이"), { className: "n" }, print)}
      </tr>
    </>;
    return print ? <thead>{rows}</thead> : <SortHead ctx={sc}>{rows}</SortHead>;
  };

  /** 인쇄본의 「차이가 나는 이유」 */
  const why = (l: (typeof printLines)[number]) => [...l.c.reasons.map((x) => `${x.label} (${x.detail})`), l.r.memo ? `비용: ${l.r.memo}` : ""].filter(Boolean).join(" / ");

  return (
    <div className="report has-print ledger m-page">
      {/* 이 화면을 인쇄할 때만 쪽을 A4 가로로. 다른 화면(페이먼트 인쇄 등)은 globals.css 의 A4 세로 그대로 */}
      <style>{LEDGER_PAGE}</style>
      {/* 출력 양식 (A4 가로): 화면에서는 보이지 않고 인쇄할 때만 나온다 */}
      <section className={`print-doc ledger-print${roomy(printLines.map((l) => [[shownName(l.r.project_name), 20], [projectDateLines(l.r.project_date).join(" "), 12], [why(l), 20]]), ROOM.wide) ? " roomy" : ""}`} aria-hidden="true">
        <PrintHead title="회계 원장 대조표" sub={`${year}년 · ${printLines.length}건${search ? ` · 행사명 「${search}」` : ""}`} site={st.siteName} logo={logoOf(st)} printed={printed} unit="원" />
        <table>
          <colgroup><col className="c-code" /><col className="c-name" /><col className="c-date" /><col className="c-n" /><col className="c-n" /><col className="c-n" /><col className="c-n" /><col className="c-n" /><col className="c-n" /><col /></colgroup>
          {head(true)}
          <tbody>
            {printLines.map((l) => (
              <tr key={l.r.pro_num}>
                <td className="keep">{l.code || "-"}</td><td className="l">{shownName(l.r.project_name)}</td><td className="d">{projectDateLines(l.r.project_date).join(" ")}</td>
                <td className="n">{won(l.c.sysSales)}</td><td className="n">{amt(l.r.sales)}</td><td className="n">{l.c.salesDiff === null ? "" : signedAmount(l.c.salesDiff)}</td>
                <td className="n">{won(l.c.sysCost)}</td><td className="n">{amt(l.r.cost)}</td><td className="n">{l.c.costDiff === null ? "" : signedAmount(l.c.costDiff)}</td>
                <td className="l">{why(l)}</td>
              </tr>
            ))}
            {!printLines.length && <tr><td colSpan={10}>회계 원장 금액을 입력한 프로젝트가 없습니다.</td></tr>}
          </tbody>
          {printLines.length > 0 && <TotalRow t={totalOf(printLines)} print />}
        </table>
        <PrintFoot site={st.siteName} printed={printed} note="인트라넷 금액은 인트라넷에 기록된 계산서 합계와 실행금액, 회계 원장 금액은 관리팀이 입력한 값입니다." />
      </section>
      <PrintUnsaved />

      <div className="head">
        <h1>회계 원장 대조표</h1>
        {tabs}
        <div className="row-actions"><PrintButton label="출력" off={printLines.length ? undefined : "회계 원장 금액을 입력한 프로젝트가 없어 출력할 것이 없습니다"} /></div>
      </div>
      <Flash q={q} />
      <FilterFold on={!!search || !!blank || year !== start}>
      <form className="panel filters" method="get">
        <label>연도
          <select name="year" defaultValue={String(year)}>{years.map((y) => <option key={y}>{y}</option>)}</select>
        </label>
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        {find && <input type="hidden" name="find" value={find} />}
        <label>행사명<input name="search" defaultValue={search} size={16} maxLength={100} /></label>
        <label className="inline"><input type="checkbox" name="blank" value="1" defaultChecked={!!blank} /> 미입력만</label>
        <button className="btn primary" type="submit">검색</button>
        <Link className="btn" href="/ledger">초기화</Link>
      </form>
      </FilterFold>

      {canEdit && (
        <div className="panel">
          <form className="filters" method="get">
            <input type="hidden" name="year" value={year} />
            {search && <input type="hidden" name="search" value={search} />}
            {blank && <input type="hidden" name="blank" value="1" />}
            {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
            <label>다른 연도 프로젝트 추가<input name="find" defaultValue={find} size={24} maxLength={100} placeholder="행사명 또는 번호 일부" required /></label>
            <button className="btn" type="submit">검색</button>
            {find && <Link className="btn" href={"/ledger" + qs(view)}>닫기</Link>}
          </form>
          {find && (
            <div className="tbl-wrap m-cards">
              <table className="ledger-find">
                <thead><tr><th>번호</th><th className="l">행사명</th><th>행사일</th><th className="n">인트라넷 매출</th><th className="n">인트라넷 비용</th><th>회계 원장 매출</th><th>회계 원장 비용</th><th>비용 메모</th><th>추가</th></tr></thead>
                <tbody>
                  {found.slice(0, LEDGER_FIND_MAX).map((r) => {
                    const c = calcOf(r, year);
                    const { code } = listCode(r.project_name);
                    const name = shownName(r.project_name);
                    const id = `add-${r.pro_num}`;
                    return (
                      <tr key={r.pro_num}>
                        <td className="nowrap code m-no">{code || "-"}</td>
                        <td className="wrap name m-title"><EventName name={r.project_name} />{!c.own && r.proj_year ? <span className="sub">{r.proj_year}년 프로젝트</span> : null}</td>
                        <td className="nowrap m-date">{projectDateLines(r.project_date).join(" ")}</td>
                        <td className="n" data-l="인트라넷 매출">{won(c.sysSales)}</td><td className="n" data-l="인트라넷 비용">{won(c.sysCost)}</td>
                        <td data-l="회계 원장 매출"><MoneyInput name="sales" form={id} allowNegative size={13} aria-label={`${name} 회계 원장 매출`} /></td>
                        <td data-l="회계 원장 비용"><MoneyInput name="cost" form={id} allowNegative size={13} aria-label={`${name} 회계 원장 비용`} /></td>
                        <td className="m-full" data-l="비용 메모"><input name="memo" form={id} maxLength={300} size={16} aria-label={`${name} 비용 메모`} /></td>
                        <td className="m-acts">
                          <ActionForm id={id} action={addLedger}>
                            <Once />
                            <input type="hidden" name="year" value={year} />
                            <input type="hidden" name="pro_num" value={r.pro_num} />
                            <input type="hidden" name="back" value={back} />
                            <button className="btn mini primary" type="submit" aria-label={`${name} 대조표에 등록`}>등록</button>
                          </ActionForm>
                        </td>
                      </tr>
                    );
                  })}
                  {found.length > LEDGER_FIND_MAX && <tr><td colSpan={9} className="c muted m-full">맞는 프로젝트가 더 있습니다. {year}년에 가까운 {LEDGER_FIND_MAX}건만 표시합니다. 행사명이나 번호를 더 자세히 입력해 다시 검색해 주세요.</td></tr>}
                  {!found.length && <tr><td colSpan={9} className="c muted m-full">「{find}」에 맞는 다른 연도 프로젝트가 없거나, 이미 {year}년 대조표에 있습니다.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {canEdit && (
        <ActionForm id="ledger-all" action={saveLedgerAll}>
          <input type="hidden" name="year" value={year} />
          <input type="hidden" name="back" value={back} />
        </ActionForm>
      )}
      <p className="muted">{cases(all.length)} · 미입력 {cases(all.filter(todo).length)} · 차이 = 회계 원장 − 인트라넷.{outside > 0 && <> {year}년에 계산서를 발행한 다른 연도 프로젝트 <Link href={"/ledger" + qs({ tab: "basis", year })}>{cases(outside)}</Link>은 이 표에 없습니다.</>}</p>
      <div className="tbl-wrap m-cards">
        <table className="ledger-tbl cols-ledger">
          <ListCols of="ledger" />
          {head(false)}
          <tbody>
            {lines.map((l) => (
              // key 에 지문: 다른 관리팀이 고친 줄은 칸도 새 값으로 바꾼다. 지문만 새것이 되면 옛 금액이 「내가 고친 것」으로 저장된다
              <tr key={`${l.r.pro_num}-${sigOf(l.r)}`} data-item={`ledger:${l.r.pro_num}`}>
                <td className="nowrap code m-no">{l.code || "-"}</td>
                <td className="wrap name m-title"><Link href={`/projects/${l.r.pro_num}/edit`}><EventName name={l.r.project_name} /></Link></td>
                <td className="dates m-date">{projectDateLines(l.r.project_date).map((d, i) => <span key={i}>{d}</span>)}</td>
                <td className="n" data-l="인트라넷 매출"><Sys v={l.c.sysSales} l={l} /></td>
                <td className="n" data-l="회계 원장 매출">{canEdit ? <><input type="hidden" name="pro" value={l.r.pro_num} form="ledger-all" /><input type="hidden" name={`was_${l.r.pro_num}`} value={sigOf(l.r)} form="ledger-all" /><MoneyInput name={`sales_${l.r.pro_num}`} form="ledger-all" defaultValue={l.r.sales} allowNegative size={13} aria-label={`${shownName(l.r.project_name)} 회계 원장 매출`} /></> : amt(l.r.sales)}</td>
                <td className={`${diffCls(l.c.salesDiff)} m-full`} data-l="매출 차이">{l.c.salesDiff === null ? "" : signedAmount(l.c.salesDiff)}</td>
                <td className="n" data-l="인트라넷 비용"><Sys v={l.c.sysCost} l={l} /></td>
                <td className="n" data-l="회계 원장 비용">{canEdit ? <MoneyInput name={`cost_${l.r.pro_num}`} form="ledger-all" defaultValue={l.r.cost} allowNegative size={13} aria-label={`${shownName(l.r.project_name)} 회계 원장 비용`} /> : amt(l.r.cost)}</td>
                <td className={`${diffCls(l.c.costDiff)} m-full`} data-l="비용 차이">{l.c.costDiff === null ? "" : signedAmount(l.c.costDiff)}</td>
                <td className="wrap why m-full" data-l="차이가 나는 이유">
                  {l.c.reasons.map((x, i) => <div key={i} className="reason"><span className={WARN_REASONS.has(x.label) ? "chip warn" : "chip info"}>{x.label}</span> {x.detail}</div>)}
                  {canEdit ? (
                    <div className="memo-row">
                      <input name={`memo_${l.r.pro_num}`} form="ledger-all" defaultValue={l.r.memo} maxLength={300} placeholder="비용 차이 메모" aria-label={`${shownName(l.r.project_name)} 비용 메모`} />
                      {!!l.r.entered && <ActionForm data-drops={`ledger:${l.r.pro_num}`} action={removeLedger}>
                        <input type="hidden" name="year" value={year} />
                        <input type="hidden" name="pro_num" value={l.r.pro_num} />
                        <input type="hidden" name="was" value={sigOf(l.r)} />
                        <input type="hidden" name="back" value={back} />
                        <DelButton what={`${shownName(l.r.project_name)} 회계 원장 금액`} message={`${l.c.own ? `「${l.rest}」의 ${year}년 회계 원장 금액을 삭제하시겠습니까?` : `「${l.rest}」${josa(String(l.rest), "을를")} ${year}년 대조표에서 제외하시겠습니까?`}\n입력해 둔 회계 원장 금액과 비용 메모가 삭제되고 프로젝트 기록은 그대로입니다.`} />
                      </ActionForm>}
                    </div>
                  ) : l.r.memo ? <span className="sub">비용 메모: {l.r.memo}</span> : null}
                </td>
              </tr>
            ))}
            {!lines.length && (
              <tr><td colSpan={10} className="c muted m-full">
                {search ? `「${search}」에 맞는 ${blank ? "미입력 " : ""}프로젝트가 ${year}년 대조표에 없습니다.` : blank && all.length ? `${year}년 대조표에 미입력인 프로젝트가 없습니다.` : `${year}년 프로젝트가 없습니다.`}
              </td></tr>
            )}
          </tbody>
          {lines.length > 0 && <TotalRow t={totalOf(lines)} print={false} />}
        </table>
      </div>
      {canEdit && lines.length > 0 && <div className="actions stick"><button className="btn primary" type="submit" form="ledger-all">저장</button></div>}
    </div>
  );
}

/** 두 기준 매출 탭: 그 해 매출을 행사일 기준과 계산서 발행일 기준으로 나란히 보여 준다. 읽기만 한다 */
async function BasisTab({ year, years, tabs, q }: { year: number; years: string[]; tabs: React.ReactNode; q: Record<string, string> }) {
  const basis = await basisOf(year);
  const basisDiff = basis.issue - basis.event;
  const sort = parseSort(q, { ...GAP_SORT, ...MISMATCH_SORT });
  const gaps = sortList(basis.gaps, sort, GAP_SORT);
  const mismatches = sortList(basis.mismatches, sort, MISMATCH_SORT);
  const sc: SortCtx = { base: "/ledger", params: { tab: "basis", year }, sort };
  return (
    <div className="report ledger m-page">
      <div className="head"><h1>회계 원장 대조표</h1>{tabs}</div>
      <Flash q={q} />
      <form className="panel filters" method="get">
        <input type="hidden" name="tab" value="basis" />
        <label>연도
          <select name="year" defaultValue={String(year)}>{years.map((y) => <option key={y}>{y}</option>)}</select>
        </label>
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn primary" type="submit">검색</button>
      </form>
      <section className="panel basis" aria-label={`${year}년 매출 두 기준 합계`}>
        <dl className="basis-sum">
          <div><dt>행사일 기준 매출</dt><dd>{won(basis.event)}</dd><dd className="sub">{year}년 프로젝트 {cases(basis.eventCount)}의 계산서 합계{basis.reserve ? ` · 리저브 사용 ${won(basis.reserve)} 포함` : ""}</dd></div>
          <div><dt>계산서 발행일 기준 매출</dt><dd>{won(basis.issue)}</dd><dd className="sub">{year}년에 발행한 계산서 · 프로젝트 {cases(basis.issueCount)}{basis.issueReserve ? ` · 리저브 사용 ${won(basis.issueReserve)} 포함` : ""}</dd></div>
          <div><dt>차이 (발행일 − 행사일)</dt><dd className={basisDiff ? (basisDiff < 0 ? "minus" : "plus") : ""}>{signedAmount(basisDiff)}</dd></div>
        </dl>
        {(basis.undated > 0 || basis.mismatches.length > 0) && (
          <p className="muted">
            {basis.undated > 0 && `발행일이 없는 계산서 ${cases(basis.undated)}은 행사한 해에 발행한 것으로 계산했습니다. `}
            {basis.mismatches.length > 0 && `매출은 계산서 항목 금액으로 셉니다. 예전 인트라넷에 저장된 계산서 합계가 항목 금액의 합과 다른 프로젝트가 ${cases(basis.mismatches.length)} 있습니다${basis.rounding !== 0 ? ` (모두 더해 ${signedAmount(basis.rounding)})` : " (서로 상쇄되어 합은 같음)"}.`}
          </p>
        )}
        {basis.mismatches.length > 0 && (
          <details className="basis-mismatch">
            <summary>예전 합계 칸이 항목 합과 다른 프로젝트 {cases(basis.mismatches.length)} 보기</summary>
            <div className="tbl-wrap m-cards">
              <table className="cols-mismatch">
                <ListCols of="mismatch" />
                <SortHead ctx={sc}><tr><SortTh k="m_code" ctx={sc}>번호</SortTh><SortTh k="m_name" ctx={sc} className="l">행사명</SortTh><SortTh k="m_lines" ctx={sc} className="n">계산서 항목 금액의 합</SortTh><SortTh k="m_total" ctx={sc} className="n">예전 인트라넷 합계 칸</SortTh><SortTh k="m_diff" ctx={sc} className="n">차이</SortTh></tr></SortHead>
                <tbody>
                  {mismatches.map((m) => (
                    <tr key={m.pro_num}>
                      <td className="nowrap code m-no">{listCode(m.name).code || "-"}</td>
                      <td className="wrap name m-title"><Link href={`/projects/${m.pro_num}/edit`}><EventName name={m.name} /></Link></td>
                      <td className="n" data-l="계산서 항목 금액의 합">{won(m.lines)}</td><td className="n" data-l="예전 인트라넷 합계 칸">{won(m.total)}</td>
                      <td className={m.diff < 0 ? "n minus" : "n plus"} data-l="차이">{signedAmount(m.diff)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted">목록·대조표·두 기준 매출은 모두 항목 금액의 합을 사용합니다. 프로젝트 수정 화면에서 계산서 항목을 확인하고 저장하면 합계 칸도 항목에 맞춰집니다.</p>
          </details>
        )}
      </section>
      <p className="muted">차이가 나는 프로젝트 {cases(basis.gaps.length)}</p>
      <div className="tbl-wrap m-cards">
        <table className="basis-gaps cols-gaps">
          <ListCols of="gaps" />
          <SortHead ctx={sc}><tr><SortTh k="code" ctx={sc}>번호</SortTh><SortTh k="name" ctx={sc} className="l">행사명</SortTh><SortTh k="year" ctx={sc}>프로젝트 해</SortTh><SortTh k="kind" ctx={sc}>구분</SortTh><SortTh k="issued" ctx={sc} className="l">계산서 (발행일 금액)</SortTh><SortTh k="effect" ctx={sc} className="n">차이에 미치는 금액</SortTh></tr></SortHead>
          <tbody>
            {gaps.map((g) => (
              <tr key={`${g.pro_num}-${g.label}`}>
                <td className="nowrap code m-no">{listCode(g.name).code || "-"}</td>
                <td className="wrap name m-title"><Link href={`/projects/${g.pro_num}/edit`}><EventName name={g.name} /></Link></td>
                <td className="nowrap" data-l="프로젝트 해">{g.projYear ?? "-"}</td>
                <td className="nowrap" data-l="구분"><span className="chip info">{g.label}</span></td>
                <td className="wrap l m-full" data-l="계산서 (발행일 금액)">{g.detail}</td>
                <td className={g.effect < 0 ? "n minus m-full" : "n plus m-full"} data-l="차이에 미치는 금액">{signedAmount(g.effect)}</td>
              </tr>
            ))}
            {!basis.gaps.length && <tr><td colSpan={6} className="c muted m-full">{year}년은 두 기준의 매출이 같습니다.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
