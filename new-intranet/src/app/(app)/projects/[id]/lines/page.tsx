import Link from "next/link";
import { PopForm, PopLink } from "@/components/Pop";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { idOf, qs, sp } from "@/lib/form";
import { won } from "@/lib/money";
import { verOf } from "@/lib/action";
import { adjustOnlyAdd, adjustPicked, canEditProject, canFixCompany, canReturnCardUse, isCardLine, isLoss, LINE_STATUS, lineBenefit, lineEditable, lineStateOf, lineTotals, projectLocked, rateText } from "@/lib/rules";
import { LINE_SORT, LINE_VER, lineTitles, listLines, usedCategories } from "@/lib/repo/lines";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { payByLine, paymentsForProject, visiblePaymentNums } from "@/lib/repo/payments";
import { pickablePartnerNames, pickableCates } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { SyncDropNote } from "@/components/SyncDropNote";
import { lineDropFix, projectDropFix } from "@/lib/syncDrop";
import { offWhy } from "@/lib/repo/lineLock";
import { CarryNote } from "@/components/CarryNote";
import { AddRowButton, NewLineRows } from "@/components/NewLineRows";
import { CompanyFix, LineBody, LineCates, LineCells, LineRow, WhenShown } from "@/components/LineCells";
import { fixCompany, removeLine, saveLinesBulk } from "../../lineActions";
import { DelButton } from "@/components/DelButton";
import { ConfirmButton } from "@/components/Confirm";
import { CARD_RETURN, CARD_RETURN_ASK } from "@/lib/cardKinds";
import { isMgmt } from "@/lib/roles";
import { CARD_VER, cardUsesForProject } from "@/lib/repo/cards";
import { removeCardUse, returnCard } from "../../../cards/actions";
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
  const p = await projectFor(me, idOf(id));
  const f = { cate1: q.cate1?.trim(), cate2: q.cate2?.trim(), company: q.company };
  const sort = parseSort(q, LINE_SORT);
  const filtered = !!(f.cate1 || f.cate2 || f.company);
  // 표는 모든 항목으로 그리고 조건에 맞지 않는 항목은 숨긴다(LineRow): 적던 항목이 남의 수정으로 조건에서 빠져도 적은 내용이 남게
  const [all, match, used, payments, { c1, c2 }, partnerNames] = await Promise.all([
    listLines(p.pro_num, {}, sort),
    filtered ? listLines(p.pro_num, f).then((x) => new Set(x.map((l) => l.num))) : null,
    usedCategories(p.pro_num),
    paymentsForProject(p.pro_num),
    // 사용 중지한 분류는 고르는 칸에서 뺀다. 이미 그 분류가 적힌 줄은 저장된 이름 그대로 보인다(LineCells)
    pickableCates(),
    pickablePartnerNames(),
  ]);
  const lines = match ? all.filter((l) => match.has(l.num)) : all;
  // 줄을 담은 페이먼트. 묶였는지는 줄 상태 칸이 아니라 이것으로 본다(lineStateOf)
  const payOf = payByLine(payments);
  const payFor = (l: { num: number }) => payOf.get(l.num) ?? null;
  const canOpenPay = await visiblePaymentNums(me, payments);
  // 법카사용 줄: 경영관리는 관리팀 승인 전까지 지울 수 있다. 사용 내역과 함께 지운다
  const cardUses = await cardUsesForProject(p.pro_num);
  /** 다른 사람이 내 프로젝트에 붙인 법인카드 사용: 「내 행사 아님」으로 떼어 돌려보낼 수 있다 */
  const canReturn = (l: { card_num: number | null }) => {
    const use = cardUses.get(Number(l.card_num));
    return !!use && canReturnCardUse(me, use, p);
  };
  const cardDel = isMgmt(me) && !projectLocked(p);
  const locked = projectLocked(p);
  // 잠긴 프로젝트에도 관리팀은 조정 줄을 더할 수 있다. 「줄 추가」로 나오는 새 줄은 「조정」이 켜진 채 고정된다
  const adjustOnly = adjustOnlyAdd(me, p);
  const canAdd = !locked || adjustOnly;
  const base = `/projects/${p.pro_num}/lines`;
  const keep = { ...f, ...sortParams(sort) };
  const back = base + qs(keep);
  const sc: SortCtx = { base, params: f, sort };
  const t = lineTotals(lines);
  const sum = { e: t.expect, x: t.execute };
  // 옛 이름에 붙은 앞뒤 빈칸은 떼고(거르기도 그렇게 견준다), 지금 고른 이름은 그 분류의 항목이 다 바뀌어 없어져도 목록에 남긴다
  const names = (list: (string | null | undefined)[]) => [...new Set(list.map((n) => (n ?? "").trim()).filter(Boolean))];
  const cate1Names = names([...used.map((u) => u.cate1_name), f.cate1]);
  const cate2Names = names([...used.map((u) => u.cate2_name), f.cate2]);
  /** 예전 인트라넷 수정 띠: 항목마다 지금 고칠 수 있는지 */
  const fixOf = new Map(all.map((l) => [l.num, lineDropFix(lineEditable(l, p, payFor(l)) ? null : offWhy(p, l))]));
  const anyEditable = all.some((l) => lineEditable(l, p, payFor(l)));

  return (
    <>
      <datalist id="partner-names">{partnerNames.map((n) => <option key={n} value={n} />)}</datalist>
      {/* 제목이 맨 위, 그 아래 거르개(균형-12: 예전엔 「:::: 대분류 ::::」 거르개가 제목 위에 있었다) */}
      <h1 className="lines-title">실행가·페이먼트 등록</h1>
      <form className="panel filters lines-filter" method="get">
        <select name="cate1" defaultValue={f.cate1 ?? ""} aria-label="대분류"><option value="">:::::::::: 대분류 ::::::::::</option>{cate1Names.map((n) => <option key={n} value={n}>{n}</option>)}</select>
        <select name="cate2" defaultValue={f.cate2 ?? ""} aria-label="소분류"><option value="">:::::::::: 소분류 ::::::::::</option>{cate2Names.map((n) => <option key={n} value={n}>{n}</option>)}</select>
        <label className="inline"><b>업체명:</b><input name="company" defaultValue={f.company ?? ""} size={24} /></label>
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn" type="submit">검색</button>
        {filtered && <Link className="btn" href={base + qs(sortParams(sort))}>초기화</Link>}
      </form>

      <div className="panel crumbbar">
        <span>
          <ListLink base="/projects">홈으로</ListLink> &gt; <Link href={`/projects/${p.pro_num}/edit`}>{p.project_name}</Link> &gt; 실행가·페이먼트 등록
        </span>
        {canAdd && <AddRowButton form="bulk">{adjustOnly ? "조정 항목 추가" : "항목 추가"}</AddRowButton>}
      </div>
      <Flash q={q} />
      <SyncDropNote refs={[{ tbl: "fone_project", pk: p.pro_num, what: "이 프로젝트", ...projectDropFix({ can: canEditProject(me, p), here: false, invoice: isMgmt(me) }) }, ...[...lineTitles(all)].map(([pk, t]) => ({ tbl: "QUOTATION_LINE", pk, what: `견적 항목 [${t}]${match && !match.has(pk) ? "(검색 조건 밖)" : ""}`, fix: fixOf.get(pk) ?? "" }))]} />
      <CarryNote p={p} />
      <p className="note">
        {locked
          ? `*관리팀·대표 승인이 끝난 프로젝트라 항목을 더하거나 고칠 수 없습니다. 이미 등록된 항목의 페이먼트는 올릴 수 있습니다. 업체명은 관리팀·대표만 고칠 수 있습니다(페이먼트를 올리기 전인 항목).${adjustOnly ? " 관리팀은 「조정 항목 추가」로 바로잡을 수 있습니다(지급 없음, 비고에 사유)." : ""}`
          : "*흰 칸(분류·금액·업체명·비고)을 고친 뒤 그 항목의 「수정」을 누르면 그 항목만 바로 저장됩니다. 여러 항목은 아래 「일괄 저장」. 새 항목은 「항목 추가」. 「조정」 항목(실행가 마이너스 포함)은 지급 없이 합계만 바로잡는 항목이라 페이먼트로 올리지 않고, 비고에 사유를 적습니다."}
      </p>

      <PopForm formId="group" kind="pay" />
      <form method="get" action="/payments/request" id="group">
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <LineCates cate1={c1} cate2={c2}>
        <div className="tbl-wrap tbl-cyan lines-tbl">
          <table>
            <thead>
              <tr>
                <th className="c">선택</th><SortTh k="cate1" ctx={sc}>대분류</SortTh><SortTh k="cate2" ctx={sc}>소분류</SortTh><SortTh k="price" ctx={sc}>단가</SortTh><SortTh k="qty" ctx={sc}>수량</SortTh><SortTh k="day" ctx={sc}>일</SortTh>
                <SortTh k="expect" ctx={sc}>견적가</SortTh><SortTh k="execute" ctx={sc}>실행가</SortTh><SortTh k="benefit" ctx={sc}>매출이익</SortTh><SortTh k="company" ctx={sc}>업체명</SortTh><th>비고</th><th>수정</th><SortTh k="status" ctx={sc}>페이먼트</SortTh>
              </tr>
            </thead>
            <LineBody form="bulk" show={idOf(q.showline)}>
              {all.map((l) => {
                const out = !!match && !match.has(l.num);
                const pay = payFor(l);
                const st = lineStateOf(l, pay);
                const payNum = pay?.num;
                const card = isCardLine(l);
                const adjust = !card && st === LINE_STATUS.adjust;
                // 프로젝트가 승인으로 잠겨도, 이미 등록된 줄의 지급요청은 올릴 수 있다
                const open = !card && st === LINE_STATUS.registered;
                // 잠긴 프로젝트에서는 줄을 고칠 수 없으므로, 업체명이 빈 줄은 지급요청 단추를 보이지 않는다(눌러도 요청할 수 없다)
                const free = open && (!locked || !!(l.quo_company ?? "").trim());
                const done = st === LINE_STATUS.ceo;
                const editable = lineEditable(l, p, pay);
                const fill = !payNum && canFixCompany(me, l, p);
                // 표에서 바로 고치는 줄: 분류부터 비고까지의 흰 칸과 줄 「저장」 단추를 LineCells 가 그린다
                const inline = editable;
                const rowBtns = (
                  <>
                    {card && cardDel && <DelButton message={cardUses.has(Number(l.card_num)) ? "이 법인카드 사용 항목을 삭제하시겠습니까? 법인카드 사용 내역에서도 함께 지워집니다." : "법인카드 사용 내역과 이어지지 않은 옛 항목이라 이 견적에서만 지워집니다. 삭제하시겠습니까?"} form={`delc-${l.num}`} what={`${l.cate2_name ?? l.cate1_name ?? ""} 항목`} />}
                    {editable && (
                      <>
                        {/* 지급요청서에 묶인 줄은 지급요청서를 먼저 지워야 하므로 삭제 버튼을 보이지 않는다 */}
                        {!payNum && <DelButton message="이 항목을 삭제하시겠습니까?" form={`del-${l.num}`} what={`${l.cate2_name ?? l.cate1_name ?? ""} 항목`} />}
                      </>
                    )}
                  </>
                );
                if (out && !inline) return null;
                const cells = (
                  <>
                    <td className="c">{free && <WhenShown><input type="checkbox" name="line" value={l.num} data-co={(l.quo_company ?? "").trim()} aria-label={`${l.cate2_name ?? ""} 항목 선택`} /></WhenShown>}</td>
                    {inline ? (
                      <LineCells
                        key={l.num}
                        form="bulk"
                        pro={p.pro_num}
                        num={l.num}
                        ver={verOf(l, LINE_VER)}
                        cate1={l.cate1_num}
                        cate1Name={l.cate1_name ?? ""}
                        cate2Name={l.cate2_name ?? ""}
                        price={l.quo_price}
                        qty={l.quo_soo}
                        days={l.quo_day}
                        execute={l.quo_execute}
                        company={l.quo_company ?? ""}
                        remark={l.quo_remark ?? ""}
                        adjust={adjustPicked(l)}
                        canAdjust={open || adjust}
                        out={out}
                      >
                        {rowBtns}
                      </LineCells>
                    ) : (
                      <>
                        <td><span className="cell">{l.cate1_name}</span></td>
                        <td><span className="cell">{l.cate2_name}</span></td>
                        <td><span className="cell n ro">{won(l.quo_price ?? 0)}</span></td>
                        <td><span className="cell n ro">{won(l.quo_soo ?? 0)}</span></td>
                        <td><span className="cell n ro">{won(l.quo_day ?? 0)}</span></td>
                        <td><span className="cell n calc">{won(l.quo_expect ?? 0)}</span></td>
                        <td><span className="cell n ro">{won(l.quo_execute ?? 0)}</span></td>
                        <td><span className="cell n calc">{won(lineBenefit(l))}</span></td>
                        <td>
                          {fill ? (
                            <CompanyFix num={l.num} company={l.quo_company ?? ""} label={l.cate2_name ?? ""} />
                          ) : (
                            <span className="cell ro co" title={l.company_text || undefined}>{l.company_text}</span>
                          )}
                        </td>
                        <td>{l.remark_text ? <span className="cell l ro">{l.remark_text}</span> : adjust ? <span className="cell l ro muted">(사유 없음)</span> : null}</td>
                      </>
                    )}
                    {!inline && <td className="row-actions">{rowBtns}</td>}
                    <td>
                      {adjust ? (
                        <span className="adjust-tag" title="조정 항목: 지급 없이 합계만 바로잡는 항목이라 페이먼트로 올리지 않습니다">{LINE_STATUS.adjust}</span>
                      ) : card ? (
                        <>
                          {cardUses.has(Number(l.card_num)) ? <Link className="btn small primary pay" href={`/cards?event_num=${p.pro_num}`}>{st}</Link> : <span className="muted" title="이 항목과 이어진 법인카드 사용 내역이 없습니다">{st}</span>}
                          {canReturn(l) && <ConfirmButton className="btn small pay" form={`retc-${l.num}`} message={CARD_RETURN_ASK} title="다른 사람이 잘못 붙인 법인카드 사용이면 붙인 사람에게 돌려보냅니다">{CARD_RETURN}</ConfirmButton>}
                        </>
                      ) : payNum && !canOpenPay.has(payNum) ? (
                        <span className="btn small primary pay" title={`페이먼트 P.NO ${payNum} (다른 사람이 올린 것)`}>{st}</span>
                      ) : payNum ? (
                        <PopLink kind="pay" className="btn small primary pay" href={`/payments/request?num=${payNum}`} title={`페이먼트 P.NO ${payNum}`}>{st}</PopLink>
                      ) : free ? (
                        <PopLink kind="pay" className="btn small pay" href={`/payments/request?pro_num=${p.pro_num}&line=${l.num}`}>페이먼트등록</PopLink>
                      ) : open ? (
                        <span className="muted" title={fill ? "업체명을 적고 저장하면 페이먼트를 올릴 수 있습니다." : "업체명이 비어 있어 페이먼트를 올릴 수 없습니다. 승인이 끝난 프로젝트라 관리팀·대표만 업체명을 고칠 수 있습니다."}>업체명 없음</span>
                      ) : (
                        <span className="btn small primary pay" title="이 항목의 페이먼트를 찾을 수 없습니다. 관리팀에 문의해 주세요.">{st}</span>
                      )}
                    </td>
                  </>
                );
                const cls = done ? "done" : undefined;
                return inline ? <LineRow key={l.num} out={out} className={cls}>{cells}</LineRow> : <tr key={l.num} className={cls}>{cells}</tr>;
              })}
              {!lines.length && (
                <tr><td colSpan={13} className="c muted">
                  {filtered ? "검색 조건에 맞는 항목이 없습니다. 「초기화」를 눌러 보세요." : locked ? "등록된 항목이 없습니다." : "등록된 항목이 없습니다. 「항목 추가」를 눌러 등록하세요."}
                </td></tr>
              )}
              {canAdd && <NewLineRows form="bulk" pro={p.pro_num} adjustOnly={adjustOnly} />}
            </LineBody>
            <tfoot>
              <tr className="total">
                <td colSpan={6}>합계{filtered ? " (검색된 항목만)" : ""}</td><td className="n">{won(sum.e)}</td><td className="n">{won(sum.x)}</td><td className="n">{won(sum.e - sum.x)}</td>
                <td colSpan={4} className={isLoss(sum.e, sum.x) ? "loss" : undefined}>수익률 {rateText(sum.e, sum.x)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        </LineCates>
      </form>

      {/* 표 안의 흰 칸은 이 폼에 속한다 (form 속성) */}
      {/* 새 줄은 줄마다 제 표(n_once)로 두 번 등록을, 고친 줄은 줄마다 지문(l_ver)으로 덮어쓰기를 막는다. 전송 전체의 표는 응답이 끊긴 뒤 다시 누른 사람에게 첫 저장의 결과를 알린다 */}
      <ActionForm id="bulk" action={saveLinesBulk}>
        <Once />
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <input type="hidden" name="back" value={back} />
      </ActionForm>

      {/* 아래 버튼 줄(균형-12): 왼쪽은 이 화면에서 하는 일(저장·줄 추가·묶기, 주 버튼), 오른쪽은 다른 화면으로 가는 버튼.
          예전엔 8개가 회색·남색 섞여 한 줄로 뒤섞여 있었다 */}
      <div className="btnbar">
        {(anyEditable || canAdd) && <button className="btn primary" type="submit" form="bulk" title="표에서 고친 항목과 새로 적은 항목을 모두 저장합니다">일괄 저장</button>}
        {canAdd && <AddRowButton form="bulk">{adjustOnly ? "조정 항목 추가" : "항목 추가"}</AddRowButton>}
        <button className="btn primary" type="submit" form="group" title="체크한 항목을 한 페이먼트로 묶습니다">그룹페이먼트</button>
        <span className="sp" />
        <ListLink className="btn" base="/projects">프로젝트 목록보기</ListLink>
        <PopLink kind="report" className="btn" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink>
        <Link className="btn" href={`/projects/${p.pro_num}/quotation`}>견적서 작성</Link>
        <Link className="btn" href={`/payments?pro_num=${p.pro_num}`}>요청된 페이먼트</Link>
        <Link className="btn" href={`/cards?event_num=${p.pro_num}`}>등록된 법인카드</Link>
      </div>


      {all.filter((l) => lineEditable(l, p, null) && !payOf.has(l.num)).map((l) => (
        <ActionForm key={l.num} id={`del-${l.num}`} ver={verOf(l, LINE_VER)} action={removeLine} hidden data-nokeep data-drops={`line:${l.num}`}>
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
      {lines.filter((l) => isCardLine(l) && canReturn(l)).map((l) => (
        <ActionForm key={`rc${l.num}`} id={`retc-${l.num}`} action={returnCard} hidden data-nokeep>
          <Once />
          <input type="hidden" name="num" value={l.card_num ?? ""} />
          <input type="hidden" name="pro_num" value={p.pro_num} />
          <input type="hidden" name="back" value={back} />
        </ActionForm>
      ))}
      {cardDel && lines.filter(isCardLine).map((l) => {
        const use = l.card_num ? cardUses.get(Number(l.card_num)) : undefined;
        return (
          <ActionForm key={`c${l.num}`} id={`delc-${l.num}`} ver={use ? verOf(use, CARD_VER) : verOf(l, LINE_VER)} action={use ? removeCardUse : removeLine} hidden data-nokeep>
            {use ? <input type="hidden" name="num" value={l.card_num ?? ""} /> : <><input type="hidden" name="pro_num" value={p.pro_num} /><input type="hidden" name="num" value={l.num} /></>}
            <input type="hidden" name="back" value={back} />
          </ActionForm>
        );
      })}
    </>
  );
}
