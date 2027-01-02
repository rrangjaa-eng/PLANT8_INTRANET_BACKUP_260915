import Link from "next/link";
import { JumpDown } from "@/components/JumpDown";
import { EmptyActs } from "@/components/EmptyList";
import { PopForm, PopLink } from "@/components/Pop";
import { requireUser } from "@/lib/session";
import { snapshot } from "@/lib/db";
import { projectFor } from "@/lib/guards";
import { idOf, qs, rowName, sp } from "@/lib/form";
import { won } from "@/lib/money";
import { verOf } from "@/lib/action";
import { adjustOnlyAdd, adjustPicked, canEditProject, canFixCompany, gainCls, moneyCls, groupPickProblem, isCardLine, LINE_STATUS, lineBenefit, lineTone, lineEditable, lineStateOf, lineTotals, lockedProject, PAY_COMPANY_MAX, projectLocked } from "@/lib/rules";
import { payTodo, saveReopens } from "@/lib/canDo";
import { LINE_DELETE_VER, LINE_SORT, LINE_VER, lineTitles, listLines, usedCategories } from "@/lib/repo/lines";
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { ListCols } from "@/components/ListCols";
import { FilterFold } from "@/components/FilterFold";
import { parseSort, sortParams } from "@/lib/sort";

import { madeBy, payByLine, paymentsForProject, visiblePaymentNums } from "@/lib/repo/payments";
import { pickableCates, unknownPartners } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { SyncDropNote } from "@/components/SyncDropNote";
import { lineDropFix, projectDropFix } from "@/lib/syncDrop";
import { offWhy } from "@/lib/repo/lineLock";
import { LastEdit } from "@/components/LastEdit";
import { CarryNote } from "@/components/CarryNote";
import { AddRowButton, NewLineRows } from "@/components/NewLineRows";
import { LineCates } from "@/components/EntryCells";
import { CompanyFix, LineBody, LineCells, LineRow, WhenShown } from "@/components/LineCells";
import { LineTotal } from "@/components/LineTotal";
import { fixCompany, removeLine, saveLinesBulk } from "../../lineActions";
import { cardDeleteAsk } from "@/lib/cardKinds";
import { DelButton } from "@/components/DelButton";
import { isMgmt, type Member } from "@/lib/roles";
import { cardDeleteSeen, cardUsesForProject } from "@/lib/repo/cards";
import { removeCardUse } from "../../../cards/actions";
import { Why } from "@/components/Why";
import { HashRow } from "@/components/HashRow";
import { PickSum } from "@/components/PickSum";
import { LineMove } from "@/components/LineOrder";
import { BulkSave, RowToasts } from "@/components/RowToasts";
import { REOPEN_NOTE } from "@/lib/repo/projects";
import { requestInfo } from "@/lib/repo/returned";
import { RequestBar, ReturnedNote } from "@/components/RequestBar";
import { getSettings } from "@/lib/settings";
import type { Settings } from "@/lib/settingsRules";
import { PartnerNames, UnknownPartners } from "@/components/PartnerNames";
import { lineAnchor } from "@/lib/lineAnchor";
import { Download } from "@/components/Download";
import { ListLink } from "@/components/ListLink";
import { ActionForm } from "@/components/ActionForm";
import { Once } from "@/components/Once";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "실행가·페이먼트 등록" };

/** 페이먼트(실행 견적) 화면 (옛 project/payment) */
export default async function LinesPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { id } = await props.params;
  const q = sp(await props.searchParams);
  const st = await getSettings();
  return snapshot(() => linesView(me, idOf(id), q, st)); // 읽는 것 전부를 한 시점으로(재-26). 설정은 몇 초 묵은 값을 나눠 쓰므로 먼저 읽는다
}

async function linesView(me: Member, id: number, q: Record<string, string>, st: Settings) {
  const p = await projectFor(me, id);
  const request = await requestInfo(me, p);
  const f = { cate1: q.cate1?.trim(), cate2: q.cate2?.trim(), company: q.company };
  // 「안 올린 것만」: 목록의 미등록 건수와 같은 항목(canDo.payTodo). 조정·법인카드 항목과 실행가가 0인 항목은 빠진다
  const todo = q.todo === "1";
  const sort = parseSort(q, LINE_SORT);
  const named = !!(f.cate1 || f.cate2 || f.company);
  // 표는 모든 항목으로 그리고 조건에 맞지 않는 항목은 숨긴다(LineRow): 적던 항목이 남의 수정으로 조건에서 빠져도 적은 내용이 남게
  const [all, match, used, payments, { c1, c2 }] = await Promise.all([
    listLines(p.pro_num, {}, sort),
    named ? listLines(p.pro_num, f).then((x) => new Set(x.map((l) => l.num))) : null,
    usedCategories(p.pro_num),
    paymentsForProject(p.pro_num),
    // 사용 중지한 분류는 고르는 칸에서 뺀다. 이미 그 분류가 적힌 줄은 저장된 이름 그대로 보인다(LineCells)
    pickableCates(),
  ]);
  // 줄을 담은 페이먼트. 묶였는지는 줄 상태 칸이 아니라 이것으로 본다(lineStateOf)
  const payOf = payByLine(payments);
  const payFor = (l: { num: number }) => payOf.get(l.num) ?? null;
  const isTodo = (l: (typeof all)[number]) => !isCardLine(l) && lineStateOf(l, payFor(l)) === LINE_STATUS.registered;
  const fits = (l: (typeof all)[number]) => (!match || match.has(l.num)) && (!todo || payTodo(l, payFor(l)));
  const lines = all.filter(fits);
  /** 표에서 몇 번째 줄인가: 같은 분류의 줄이 여럿이어도 단추·칸 이름으로 구분된다 */
  const rowNo = (num: number) => {
    const i = lines.findIndex((l) => l.num === num);
    return i < 0 ? "조건에 맞지 않는" : rowName(i);
  };
  // 업체 등록에 없는 업체명이 적힌 안 올린 항목: 페이먼트를 올릴 때에야 막히지 않게 미리 알린다
  // 페이먼트 업체명 칸보다 긴 이름은 업체 등록을 해도 올릴 수 없다: 등록을 권하지 않고 이름을 줄이게 한다(groupPickProblem 과 같은 한도)
  const nameOf = (l: (typeof all)[number]) => (l.quo_company ?? "").trim();
  const todoNames = [...new Set(lines.filter(isTodo).map(nameOf))];
  const tooLong = todoNames.filter((n) => n.length > PAY_COMPANY_MAX)
    .map((name) => ({ name, at: lines.filter((l) => isTodo(l) && nameOf(l) === name) }));
  const unknownAll = new Set(await unknownPartners([...new Set(all.filter(isTodo).map(nameOf))].filter((n) => n.length <= PAY_COMPANY_MAX)));
  const unknown = todoNames.filter((n) => unknownAll.has(n));
  // 페이먼트를 올릴 수 있는 항목: 업체명이 있고, 페이먼트 칸에 들어가는 길이이며, 업체 등록에 있는 이름. 아니면 「선택」과 「페이먼트등록」을 끈다.
  // 까닭은 빈 업체명 칸과 표 위의 띠(등록 안 된 업체·너무 긴 이름)에 이미 보인다. 계좌가 없는 업체는 끄지 않는다: 눌러야 무엇을 고칠지 알 수 있다
  const canPick = (l: (typeof all)[number]) => isTodo(l) && !groupPickProblem([nameOf(l)]) && !unknownAll.has(nameOf(l));
  const canOpenPay = visiblePaymentNums(me, payments);
  /** 내가 열 수 없는 페이먼트를 올린 사람: 누구에게 물어볼지 알게 */
  const madeByOf = new Map(await Promise.all(payments.filter((x) => !canOpenPay.has(x.num)).map(async (x) => [x.num, await madeBy(x)] as const)));
  /** 「증빙 모두 받기」는 내가 열 수 있는 페이먼트에 증빙이 있을 때만 */
  const hasFiles = payments.some((x) => canOpenPay.has(x.num) && !!x.body_files && !x.body_files.startsWith("0:"));
  // 법카사용 줄: 경영관리는 관리팀 승인 전까지 지울 수 있다. 사용 내역과 함께 지운다
  const cardUses = await cardUsesForProject(p.pro_num);
  const cardDel = isMgmt(me) && !projectLocked(p);
  const cardVer = cardDel ? await cardDeleteSeen([...cardUses.values()], undefined, all.filter((l) => l.card_num)) : new Map<number, string>();
  const locked = projectLocked(p);
  // 잠긴 프로젝트에도 관리팀은 조정 줄을 더할 수 있다. 「줄 추가」로 나오는 새 줄은 「조정」이 켜진 채 고정된다
  const adjustOnly = adjustOnlyAdd(me, p);
  const canAdd = !locked || adjustOnly;
  const base = `/projects/${p.pro_num}/lines`;
  const filter = { ...f, todo: todo ? "1" : undefined };
  const keep = { ...filter, ...sortParams(sort) };
  const back = base + qs(keep);
  const sc: SortCtx = { base, params: filter, sort };
  const filtered = named || todo;
  // 순서 바꾸기는 모든 항목이 제 차례로 보일 때만(골라 보거나 정렬한 표에서는 「한 칸 위」가 무엇인지 알 수 없다)
  const canOrder = !locked && !sort && !filtered;
  const sum = lineTotals(lines);
  // 저장하면 팀장 승인이 풀리는 동안은 저장 단추에 그렇게 적는다
  const reopens = saveReopens(p);
  // 옛 이름에 붙은 앞뒤 빈칸은 떼고(거르기도 그렇게 견준다), 지금 고른 이름은 그 분류의 항목이 다 바뀌어 없어져도 목록에 남긴다
  const names = (list: (string | null | undefined)[]) => [...new Set(list.map((n) => (n ?? "").trim()).filter(Boolean))];
  const cate1Names = names([...used.map((u) => u.cate1_name), f.cate1]);
  const cate2Names = names([...used.map((u) => u.cate2_name), f.cate2]);
  /** 예전 인트라넷 수정 띠: 항목마다 지금 고칠 수 있는지 */
  const fixOf = new Map(all.map((l) => [l.num, lineDropFix(lineEditable(l, p, payFor(l)) ? null : offWhy(p, l))]));
  const anyEditable = all.some((l) => lineEditable(l, p, payFor(l)));

  return (
    <>
      <PartnerNames />
      <HashRow rows={all.map((l) => l.num).join()} />
      {/* 제목이 맨 위, 그 아래 거르개(균형-12: 예전엔 「:::: 대분류 ::::」 거르개가 제목 위에 있었다) */}
      <div className="title-row"><h1 className="lines-title">실행가·페이먼트 등록</h1><JumpDown to="lines-end" text="합계·저장" /></div>
      <FilterFold on={filtered}>
      <form className="panel filters lines-filter" method="get">
        <select name="cate1" defaultValue={f.cate1 ?? ""} aria-label="대분류"><option value="">대분류 전체</option>{cate1Names.map((n) => <option key={n} value={n}>{n}</option>)}</select>
        <select name="cate2" defaultValue={f.cate2 ?? ""} aria-label="소분류"><option value="">소분류 전체</option>{cate2Names.map((n) => <option key={n} value={n}>{n}</option>)}</select>
        <label className="inline">업체명<input name="company" defaultValue={f.company ?? ""} data-list="line-companies" size={24} /><datalist id="line-companies">{names(all.map((l) => l.company_text)).map((n) => <option key={n} value={n} />)}</datalist></label>
        <label className="inline"><input type="checkbox" name="todo" value="1" defaultChecked={todo} />페이먼트 미등록 항목만</label>
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn" type="submit">검색</button>
        {filtered && <Link className="btn" href={base + qs(sortParams(sort))}>초기화</Link>}
      </form>
      </FilterFold>

      <Flash q={q} />
      <ReturnedNote r={request} />
      {/* 스스로 DB 를 읽는 부품은 여기서 불러 같은 시점으로 읽는다(부품으로 두면 화면을 돌려준 뒤에 따로 읽는다, 삼-04) */}
      {await SyncDropNote({ refs: [{ tbl: "fone_project", pk: p.pro_num, what: "이 프로젝트", ...projectDropFix({ can: canEditProject(me, p), here: false, invoice: isMgmt(me) }) }, ...[...lineTitles(all)].map(([pk, t]) => ({ tbl: "QUOTATION_LINE", pk, what: `견적 항목 [${t}]${match && !match.has(pk) ? "(검색 조건 밖)" : ""}`, fix: fixOf.get(pk) ?? "" }))] })}
      {await CarryNote({ p })}
      {tooLong.length > 0 && (
        <div className="flash warn long-names" role="note">
          업체명이 {PAY_COMPANY_MAX}자를 넘는 항목은 페이먼트를 올릴 수 없습니다. 항목의 업체명을 줄여 주세요.
          <ul>
            {tooLong.map(({ name, at }) => (
              <li key={name}>
                {at.map((l) => <a key={l.num} href={`#${lineAnchor(l.num)}`}>{rowNo(l.num)} {l.cate2_name || l.cate1_name || "이름 없는"} 항목</a>)}
                <details><summary>{name.slice(0, 30)}… ({name.length}자, 전체 보기)</summary>{name}</details>
              </li>
            ))}
          </ul>
        </div>
      )}
      <UnknownPartners names={unknown} />
      <PopForm formId="group" kind="pay" />
      {/* 경로 줄과 항목 표를 카드 하나로(사용자 결정 12-30 23:41): 둘 사이의 여백을 없앤다. 안내 띠는 카드 위에 둔다 */}
      <div className="joined">
      <div className="crumbbar">
        <span>
          <ListLink base="/projects">프로젝트 목록</ListLink> &gt; <Link href={`/projects/${p.pro_num}/edit`}>{p.project_name}</Link> &gt; 실행가·페이먼트 등록
        </span>
        {await LastEdit({ of: "lines", num: p.pro_num })}
        {hasFiles && <Download className="btn" href={`/projects/${p.pro_num}/files`}>증빙 모두 받기</Download>}
        {canAdd && <AddRowButton form="bulk">{adjustOnly ? "조정 항목 추가" : "항목 추가"}</AddRowButton>}
      </div>
      <form method="get" action="/payments/request" id="group">
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <LineCates cate1={c1} cate2={c2}>
        <div className="tbl-wrap tbl-cyan m-cards lines-tbl">
          <table className="cols-lines">
            <ListCols of="lines" />
            <SortHead ctx={sc}>
              <tr>
                <th className="c">선택</th><SortTh k="cate1" ctx={sc} className="l">대분류</SortTh><SortTh k="cate2" ctx={sc} className="l">소분류</SortTh><SortTh k="price" ctx={sc} className="n">단가</SortTh><SortTh k="qty" ctx={sc} className="n">수량</SortTh><SortTh k="day" ctx={sc} className="n">일</SortTh>
                <SortTh k="expect" ctx={sc} className="n">견적가</SortTh><SortTh k="execute" ctx={sc} className="n">실행가</SortTh><SortTh k="benefit" ctx={sc} className="n">매출이익</SortTh><SortTh k="company" ctx={sc} className="l co">업체명</SortTh><th className="l">비고</th><th className="l">수정</th><SortTh k="status" ctx={sc}>페이먼트</SortTh>
              </tr>
            </SortHead>
            <LineBody form="bulk" show={idOf(q.showline)}>
              {all.map((l, i) => {
                const out = !fits(l);
                const row = rowNo(l.num);
                const pay = payFor(l);
                const st = lineStateOf(l, pay);
                const payNum = pay?.num;
                const card = isCardLine(l);
                const adjust = !card && st === LINE_STATUS.adjust;
                // 프로젝트가 승인으로 잠겨도, 이미 등록된 줄의 지급요청은 올릴 수 있다
                const open = !card && st === LINE_STATUS.registered;
                const free = canPick(l);
                const done = st === LINE_STATUS.ceo;
                const editable = lineEditable(l, p, pay);
                const fill = !payNum && canFixCompany(me, l, p);
                // 표에서 바로 고치는 줄: 분류부터 비고까지의 흰 칸과 줄 「저장」 단추를 LineCells 가 그린다
                const inline = editable;
                const label = [row, l.cate2_name || l.cate1_name || "이름 없는", (l.quo_company ?? "").trim()].filter(Boolean).join(" ");
                const rowBtns = (
                  <>
                    {card && cardDel && <DelButton message={cardUses.has(Number(l.card_num)) ? `${cardDeleteAsk(cardUses.get(Number(l.card_num))!)} 법인카드 사용 내역에서도 함께 삭제됩니다.` : "법인카드 사용 내역과 연결되지 않은 예전 항목이라 이 견적에서만 삭제됩니다. 삭제하시겠습니까?"} form={`delc-${l.num}`} what={`${label} 항목`} />}
                    {editable && (
                      <>
                        {/* 지급요청서에 묶인 줄은 지급요청서를 먼저 지워야 하므로 삭제 버튼을 보이지 않는다 */}
                        {!payNum && <DelButton message={`「${label}」 항목을 삭제하시겠습니까?`} form={`del-${l.num}`} what={`${label} 항목`} />}
                      </>
                    )}
                  </>
                );
                if (out && !inline) return null;
                const cells = (
                  <>
                    <td className="c pick-cell" data-l={canOrder ? "순서" : undefined}>{canOrder && <LineMove pro={p.pro_num} num={l.num} label={label} pos={i + 1} above={lines[i - 1]?.num} below={lines[i + 1]?.num} />}{open && (free || !locked) && <WhenShown><input key={String(free)} type="checkbox" name="line" value={l.num} disabled={!free} data-co={nameOf(l)} data-exe={Number(l.quo_execute ?? 0)} aria-label={`${label} 항목 선택`} /></WhenShown>}</td>
                    {inline ? (
                      <LineCells
                        key={l.num}
                        form="bulk"
                        pro={p.pro_num}
                        num={l.num}
                        row={row}
                        ver={verOf(l, LINE_VER)}
                        cate1={l.cate1_num}
                        cate1Name={l.cate1_name ?? ""}
                        cate2Name={l.cate2_name ?? ""}
                        price={l.quo_price}
                        qty={l.quo_soo}
                        days={l.quo_day}
                        execute={l.quo_execute}
                        expect={l.quo_expect}
                        company={l.quo_company ?? ""}
                        remark={l.quo_remark ?? ""}
                        adjust={adjustPicked(l)}
                        canAdjust={open || adjust}
                        out={out}
                        reopens={reopens}
                      >
                        {rowBtns}
                      </LineCells>
                    ) : (
                      <>
                        <td className="pick" data-l="대분류"><span className="cell" title={l.cate1_name || undefined}>{l.cate1_name}</span></td>
                        <td className="pick" data-l="소분류"><span className="cell" title={l.cate2_name || undefined}>{l.cate2_name}</span></td>
                        <td data-l="단가"><span className="cell n ro">{won(l.quo_price ?? 0)}</span></td>
                        <td className="few" data-l="수량"><span className="cell n ro">{won(l.quo_soo ?? 0)}</span></td>
                        <td className="few day" data-l="일"><span className="cell n ro">{won(l.quo_day ?? 0)}</span></td>
                        <td className={moneyCls(l.quo_expect ?? 0, l.quo_execute ?? 0)} data-l="견적가"><span className="cell n calc">{won(l.quo_expect ?? 0)}</span></td>
                        <td className="exe" data-l="실행가"><span className="cell n ro">{won(l.quo_execute ?? 0)}</span></td>
                        <td className={gainCls(l.quo_expect ?? 0, l.quo_execute ?? 0)} data-l="매출이익"><span className="cell n calc">{won(lineBenefit(l))}</span></td>
                        <td className="co" title={l.company_text || undefined} data-l="업체명">
                          {fill ? (
                            <CompanyFix num={l.num} company={l.quo_company ?? ""} label={label} />
                          ) : (
                            <span className="cell ro co" title={l.company_text || undefined}>{l.company_text}</span>
                          )}
                        </td>
                        <td className="memo" data-l="비고">{l.remark_text ? <span className="cell l ro">{l.remark_text}</span> : adjust ? <span className="cell l ro muted">(사유 없음)</span> : null}</td>
                      </>
                    )}
                    {!inline && <td className="row-actions">{rowBtns}</td>}
                    <td className="pay-cell">
                      {adjust ? (
                        <Why className="adjust-tag" text="조정 항목: 지급 없이 합계만 정정하므로 페이먼트로 올리지 않습니다">{LINE_STATUS.adjust}</Why>
                      ) : card ? (
                        <>
                          {cardUses.has(Number(l.card_num)) ? <Link className={`btn small primary pay ${lineTone(st)}`} href={`/cards?event_num=${p.pro_num}`}>{st}</Link> : <Why className="muted" text="이 항목과 연결된 법인카드 사용 내역이 없습니다">{st}</Why>}
                        </>
                      ) : payNum && !canOpenPay.has(payNum) ? (
                        <><Why className={`btn small primary pay ${lineTone(st)}`} text={`페이먼트 P.NO ${payNum}. 조회 권한이 없어 열 수 없습니다. 등록자에게 문의해 주세요.`}>{st}</Why><span className="sub">{madeByOf.get(payNum)}</span></>
                      ) : payNum ? (
                        <PopLink kind="pay" className={`btn small primary pay ${lineTone(st)}`} href={`/payments/request?num=${payNum}`} title={`페이먼트 P.NO ${payNum}`}>{st}</PopLink>
                      ) : free ? (
                        <PopLink kind="pay" className="btn small pay" href={`/payments/request?pro_num=${p.pro_num}&line=${l.num}`}>페이먼트등록</PopLink>
                      ) : open && !(locked && !nameOf(l)) ? (
                        <button className="btn small pay" type="button" disabled>페이먼트등록</button>
                      ) : open ? (
                        <Why className="muted" text={fill ? "업체명을 입력하고 저장하면 페이먼트를 올릴 수 있습니다." : "업체명이 비어 있어 페이먼트를 올릴 수 없습니다. 승인이 끝난 프로젝트라 관리팀·대표만 업체명을 수정할 수 있습니다."}>업체명 없음</Why>
                      ) : (
                        <Why className={`btn small primary pay ${lineTone(st)}`} text="이 항목의 페이먼트를 찾을 수 없습니다. 관리팀에 문의해 주세요.">{st}</Why>
                      )}
                    </td>
                  </>
                );
                const own = { id: lineAnchor(l.num), className: done ? "done" : undefined };
                return inline ? <LineRow key={l.num} out={out} {...own}>{cells}</LineRow> : <tr key={l.num} {...own}>{cells}</tr>;
              })}
              {!lines.length && (
                <tr><td colSpan={13} className="c muted">
                  {filtered ? <EmptyActs text="맞는 항목이 없습니다." acts={[["초기화", base + qs(sortParams(sort))]]} /> : locked ? "등록된 항목이 없습니다." : "등록된 항목이 없습니다. 「항목 추가」를 눌러 등록하세요."}
                </td></tr>
              )}
              {canAdd && <NewLineRows form="bulk" pro={p.pro_num} adjustOnly={adjustOnly} reopens={reopens} />}
            </LineBody>
            <tfoot>
              <LineTotal expect={sum.expect} execute={sum.execute} note={filtered ? " (검색된 항목만)" : ""} />
            </tfoot>
          </table>
        </div>
        </LineCates>
      </form>
      </div>
      {/* 안내문은 단추 줄에 넣지 않고 표 바로 밑에 한 줄로 둔다(사용자 결정 12-29). 폭에 맞춰 글자를 11~12px 로 맞추는 것은 globals.css .lines-note */}
      {locked && (
        <div className="lines-note">
          <p className="note">{`*${lockedProject(p)}라 ${adjustOnly ? "조정 항목만 추가할 수 있습니다" : "항목을 추가하거나 수정할 수 없습니다"}. ${all.some((l) => !payOf.has(l.num) && canFixCompany(me, l, p)) ? "업체명 입력과 페이먼트 등록은" : "페이먼트 등록은"} 할 수 있습니다.`}</p>
        </div>
      )}

      {/* 표 안의 흰 칸은 이 폼에 속한다 (form 속성) */}
      {/* 새 줄은 줄마다 제 표(n_once)로 두 번 등록을, 고친 줄은 줄마다 지문(l_ver)으로 덮어쓰기를 막는다. 전송 전체의 표는 응답이 끊긴 뒤 다시 누른 사람에게 첫 저장의 결과를 알린다 */}
      <ActionForm id="bulk" action={saveLinesBulk}>
        <Once />
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <input type="hidden" name="back" value={back} />
      </ActionForm>

      {/* 아래 버튼 줄(균형-12): 왼쪽은 이 화면에서 하는 일(저장·줄 추가·묶기, 주 버튼), 오른쪽은 다른 화면으로 가는 버튼.
          예전엔 8개가 회색·남색 섞여 한 줄로 뒤섞여 있었다 */}
      <RowToasts reopen={REOPEN_NOTE}>
        {(anyEditable || canAdd) && <BulkSave form="bulk" reopens={reopens} dock />}
        <PickSum formId="group" rev={lines.filter(canPick).map((l) => `${l.num}:${l.quo_execute}:${l.quo_company}`).join()} />
      </RowToasts>
      <div className="btnbar lines-bar" id="lines-end">
        {(anyEditable || canAdd) && <BulkSave form="bulk" reopens={reopens} />}
        {/* 고른 항목이 없을 때의 자리: 항목을 고르면 아래 자리(PickSum)의 같은 단추로 누른다 */}
        <button className="btn primary group-go" type="submit" form="group" disabled title="체크한 항목을 한 페이먼트로 묶습니다">그룹페이먼트</button>
        {canAdd && <AddRowButton form="bulk">{adjustOnly ? "조정 항목 추가" : "항목 추가"}</AddRowButton>}
        <div className="btnbar go">
          <ListLink className="btn" base="/projects">프로젝트 목록보기</ListLink>
          <PopLink kind="report" className="btn" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink>
          <Link className="btn" href={`/projects/${p.pro_num}/quotation`}>견적서 작성</Link>
          <Link className="btn" href={`/payments?pro_num=${p.pro_num}`}>요청된 페이먼트</Link>
          <Link className="btn" href={`/cards?event_num=${p.pro_num}`}>등록된 법인카드</Link>
        </div>
      </div>
      <RequestBar r={request} p={p} back={back} st={st} />

      {all.filter((l) => lineEditable(l, p, null) && !payOf.has(l.num)).map((l) => (
        <ActionForm key={l.num} id={`del-${l.num}`} ver={verOf(l, LINE_DELETE_VER)} action={removeLine} hidden data-nokeep data-drops={`line:${l.num}`}>
          <input type="hidden" name="pro_num" value={p.pro_num} />
          <input type="hidden" name="num" value={l.num} />
          <input type="hidden" name="back" value={back} />
        </ActionForm>
      ))}
      {lines.filter((l) => !payOf.has(l.num) && canFixCompany(me, l, p)).map((l) => (
        <ActionForm key={`co${l.num}`} id={`co-${l.num}`} action={fixCompany} hidden>
          <input type="hidden" name="pro_num" value={p.pro_num} />
          <input type="hidden" name="num" value={l.num} />
          <input type="hidden" name="was" value={l.quo_company ?? ""} />
          <input type="hidden" name="back" value={back} />
        </ActionForm>
      ))}
      {cardDel && lines.filter(isCardLine).map((l) => {
        const use = l.card_num ? cardUses.get(Number(l.card_num)) : undefined;
        return (
          <ActionForm key={`c${l.num}`} id={`delc-${l.num}`} ver={use ? cardVer.get(Number(use.num)) ?? "" : verOf(l, LINE_DELETE_VER)} action={use ? removeCardUse : removeLine} hidden data-nokeep>
            {use ? <input type="hidden" name="num" value={l.card_num ?? ""} /> : <><input type="hidden" name="pro_num" value={p.pro_num} /><input type="hidden" name="num" value={l.num} /></>}
            <input type="hidden" name="back" value={back} />
          </ActionForm>
        );
      })}
    </>
  );
}
