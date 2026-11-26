import Link from "next/link";
import { PopForm, PopLink } from "@/components/Pop";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { idOf, qs, sp, won } from "@/lib/form";
import { verOf } from "@/lib/action";
import { canFixCompany, LINE_STATUS, lineEditable, parseQuoNums, profitRate, projectLocked } from "@/lib/rules";
import { LINE_SORT, LINE_VER, listLines, usedCategories } from "@/lib/repo/lines";
import { SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort, sortParams } from "@/lib/sort";

import { paymentsForProject, visiblePaymentNums } from "@/lib/repo/payments";
import { listCate1, listCate2, listPartners } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { CarryNote } from "@/components/CarryNote";
import { CategoryPicker } from "@/components/CategoryPicker";
import { AmountFields } from "@/components/AmountFields";
import { PartnerInput } from "@/components/PartnerInput";
import { LineCells } from "@/components/LineCells";
import { Once } from "@/components/Once";
import { fixCompany, removeLine, saveLine, saveLinesBulk } from "../../lineActions";
import { DelButton } from "@/components/DelButton";
import { isMgmt } from "@/lib/roles";
import { cardNumsForProject } from "@/lib/repo/cards";
import { removeCardUse } from "../../../cards/actions";

/** 페이먼트(실행 견적) 화면 (옛 project/payment) */
export default async function LinesPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { id } = await props.params;
  const q = sp(await props.searchParams);
  const p = await projectFor(me, idOf(id));
  const f = { cate1: q.cate1, cate2: q.cate2, company: q.company };
  const sort = parseSort(q, LINE_SORT);
  const [lines, used, payments, c1, c2, partners] = await Promise.all([
    listLines(p.pro_num, f, sort),
    usedCategories(p.pro_num),
    paymentsForProject(p.pro_num),
    listCate1(),
    listCate2(),
    listPartners("", 0, 5000),
  ]);
  const payOf = new Map<number, number>();
  for (const pay of payments) for (const n of parseQuoNums(pay.quo_num)) if (!payOf.has(n)) payOf.set(n, pay.num);
  const canOpenPay = await visiblePaymentNums(me, payments);
  // 법카사용 줄: 경영관리는 관리팀 승인 전까지 지울 수 있다. 사용 내역과 함께 지운다 (사용자 결정 2026-11-25)
  const cardNums = await cardNumsForProject(p.pro_num);
  const cardDel = isMgmt(me) && !projectLocked(p);
  const locked = projectLocked(p);
  const editNum = idOf(q.edit);
  const editing = editNum ? lines.find((l) => l.num === editNum) : undefined;
  const base = `/projects/${p.pro_num}/lines`;
  const keep = { ...f, ...sortParams(sort) };
  const back = base + qs(keep);
  const sc: SortCtx = { base, params: f, sort };
  const filtered = !!(f.cate1 || f.cate2 || f.company);
  const sum = lines.reduce((s, l) => ({ e: s.e + Number(l.quo_expect ?? 0), x: s.x + Number(l.quo_execute ?? 0) }), { e: 0, x: 0 });
  const cate1Names = [...new Set(used.map((u) => u.cate1_name).filter(Boolean))];
  const cate2Names = [...new Set(used.map((u) => u.cate2_name).filter(Boolean))];
  const partnerNames = [...new Set(partners.map((x) => x.company ?? "").filter(Boolean))];
  const anyEditable = lines.some((l) => lineEditable(l, p));

  const formArea =
    editing && lineEditable(editing, p) ? (
      <form action={saveLine} className="panel filters" key={`e${editing.num}`}>
        <h2 className="wide">줄 수정 (분류까지 바꿀 때)</h2>
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <input type="hidden" name="num" value={editing.num} />
        <input type="hidden" name="back" value={back} />
        <input type="hidden" name="_ver" value={verOf(editing, LINE_VER)} />
        <CategoryPicker cate1={c1} cate2={c2} value={{ cate1: editing.cate1_num, cate2: editing.cate2_num, cate1_name: editing.cate1_name, cate2_name: editing.cate2_name }} />
        <AmountFields withExecute value={{ price: editing.quo_price, qty: editing.quo_soo, days: editing.quo_day, execute: editing.quo_execute }} />
        <PartnerInput defaultValue={editing.quo_company ?? ""} />
        <label>비고<input name="remark" defaultValue={editing.quo_remark ?? ""} maxLength={500} size={20} /></label>
        <button className="btn primary" type="submit">저장</button>
        <Link className="btn" href={back}>취소</Link>
      </form>
    ) : locked ? null : (
      <form action={saveLine} className="panel filters" key="new" id="add">
        <h2 className="wide">페이먼트 등록 (새 줄)</h2>
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <input type="hidden" name="back" value={back} />
        <Once />
        <CategoryPicker cate1={c1} cate2={c2} />
        <AmountFields withExecute />
        <PartnerInput />
        <label>비고<input name="remark" maxLength={500} size={20} /></label>
        <button className="btn primary" type="submit">등록</button>
      </form>
    );

  return (
    <>
      <datalist id="partner-names">{partnerNames.map((n) => <option key={n} value={n} />)}</datalist>
      {/* 옛 화면처럼 맨 위 테두리 상자에 거르개 */}
      <form className="panel filters lines-filter" method="get">
        <select name="cate1" defaultValue={f.cate1 ?? ""} aria-label="대분류"><option value="">:::::::::: 대분류 ::::::::::</option>{cate1Names.map((n) => <option key={n}>{n}</option>)}</select>
        <select name="cate2" defaultValue={f.cate2 ?? ""} aria-label="소분류"><option value="">:::::::::: 소분류 ::::::::::</option>{cate2Names.map((n) => <option key={n}>{n}</option>)}</select>
        <label className="inline"><b>업체명:</b><input name="company" defaultValue={f.company ?? ""} size={24} /></label>
        {sort && <><input type="hidden" name="sort" value={sort.key} /><input type="hidden" name="dir" value={sort.dir} /></>}
        <button className="btn" type="submit">거르기</button>
        {filtered && <Link className="btn" href={base + qs(sortParams(sort))}>초기화</Link>}
      </form>

      <h1 className="lines-title">최종 실행가 및 페이먼트 작성</h1>
      <div className="panel crumbbar">
        <span>
          <Link href="/projects">홈으로</Link> &gt; <Link href={`/projects/${p.pro_num}/edit`}>{p.project_name}</Link> &gt; 페이먼트 등록
        </span>
        {!locked && !editing && <a className="btn" href="#add">새 줄 등록하기</a>}
      </div>
      <Flash q={q} />
      <CarryNote p={p} />
      <p className="note">
        {locked
          ? "*관리팀·대표 승인이 끝난 프로젝트라 줄을 더하거나 고칠 수 없습니다. 이미 등록된 줄의 페이먼트(지급요청)는 올릴 수 있습니다. 업체명은 경영관리만 고칠 수 있습니다(지급요청 전인 줄)."
          : "*흰 칸은 표에서 바로 고친 뒤 「일괄 저장」을 누르세요. 분류를 바꾸려면 「수정」을 누릅니다."}
      </p>

      {editing && formArea}

      <PopForm formId="group" kind="pay" />
      <form method="get" action="/payments/request" id="group">
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <div className="tbl-wrap tbl-cyan lines-tbl">
          <table>
            <thead>
              <tr>
                <th className="c">선택</th><SortTh k="cate1" ctx={sc}>대분류</SortTh><SortTh k="cate2" ctx={sc}>소분류</SortTh><SortTh k="price" ctx={sc}>단가</SortTh><SortTh k="qty" ctx={sc}>수량</SortTh><SortTh k="day" ctx={sc}>일</SortTh>
                <SortTh k="expect" ctx={sc}>최종견적가</SortTh><SortTh k="execute" ctx={sc}>최종실행가</SortTh><SortTh k="benefit" ctx={sc}>매출이익</SortTh><SortTh k="company" ctx={sc}>업체명</SortTh><th>비고</th><th>저장</th><SortTh k="status" ctx={sc}>페이먼트</SortTh>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const st = (l.pay_status ?? LINE_STATUS.registered).trim();
                const payNum = payOf.get(l.num);
                const card = st === LINE_STATUS.card;
                // 프로젝트가 승인으로 잠겨도, 이미 등록된 줄의 지급요청은 올릴 수 있다
                const open = !card && !payNum && (st === LINE_STATUS.registered || st === "페이먼트");
                // 잠긴 프로젝트에서는 줄을 고칠 수 없으므로, 업체명이 빈 줄은 지급요청 단추를 보이지 않는다(눌러도 요청할 수 없다)
                const free = open && (!locked || !!(l.quo_company ?? "").trim());
                const done = st === LINE_STATUS.ceo;
                const editable = lineEditable(l, p);
                const fill = !payNum && canFixCompany(me, l, p);
                return (
                  <tr key={l.num} className={done ? "done" : undefined}>
                    <td className="c">{free && <input type="checkbox" name="line" value={l.num} aria-label={`${l.cate2_name ?? ""} 줄 선택`} />}</td>
                    <td><span className="cell">{l.cate1_name}</span></td>
                    <td><span className="cell">{l.cate2_name}</span></td>
                    {editable && !editing ? (
                      <LineCells
                        key={verOf(l, LINE_VER)}
                        form="bulk"
                        num={l.num}
                        ver={verOf(l, LINE_VER)}
                        price={l.quo_price}
                        qty={l.quo_soo}
                        days={l.quo_day}
                        execute={l.quo_execute}
                        company={l.quo_company ?? ""}
                        remark={l.quo_remark ?? ""}
                        label={`${l.cate1_name ?? ""} ${l.cate2_name ?? ""}`.trim()}
                      />
                    ) : (
                      <>
                        <td><span className="cell n ro">{won(l.quo_price ?? 0)}</span></td>
                        <td><span className="cell n ro">{won(l.quo_soo ?? 0)}</span></td>
                        <td><span className="cell n ro">{won(l.quo_day ?? 0)}</span></td>
                        <td><span className="cell n calc">{won(l.quo_expect ?? 0)}</span></td>
                        <td><span className="cell n ro">{won(l.quo_execute ?? 0)}</span></td>
                        <td><span className="cell n calc">{won(l.quo_benefit ?? 0)}</span></td>
                        <td>
                          {fill ? (
                            <span className="inline">
                              <input className="cell in" form={`co-${l.num}`} name="company" defaultValue={l.quo_company ?? ""} list="partner-names" maxLength={45} required placeholder="업체명" title="승인이 끝난 프로젝트라 경영관리만 업체명을 고칠 수 있습니다" aria-label={`${l.cate2_name ?? ""} 줄 업체명`} />
                              <button className="btn small" type="submit" form={`co-${l.num}`}>저장</button>
                            </span>
                          ) : (
                            <span className="cell ro">{l.quo_company}</span>
                          )}
                        </td>
                        <td>{l.quo_remark ? <span className="cell l ro">{l.quo_remark}</span> : null}</td>
                      </>
                    )}
                    <td className="row-actions">
                      {card && cardDel && <DelButton message="이 법카사용 줄을 삭제하시겠습니까? 법인카드 사용 내역에서도 함께 지워집니다." form={`delc-${l.num}`} />}
                      {editable && (
                        <>
                          <Link className="btn small" href={base + qs({ ...keep, edit: l.num })}>수정</Link>
                          {/* 지급요청서에 묶인 줄은 지급요청서를 먼저 지워야 하므로 삭제 버튼을 보이지 않는다 */}
                          {!payNum && <DelButton message="이 줄을 삭제하시겠습니까?" form={`del-${l.num}`} />}
                        </>
                      )}
                    </td>
                    <td>
                      {card ? (
                        <Link className="btn small teal pay" href={`/cards?event_num=${p.pro_num}`}>{st}</Link>
                      ) : payNum && !canOpenPay.has(payNum) ? (
                        <span className="btn small teal pay" title={`지급요청 P.NO ${payNum} (다른 사람이 올린 요청서)`}>{st === LINE_STATUS.registered ? "임시저장" : st}</span>
                      ) : payNum ? (
                        <PopLink kind="pay" className="btn small teal pay" href={`/payments/request?num=${payNum}`} title={`지급요청 P.NO ${payNum}`}>{st === LINE_STATUS.registered ? "임시저장" : st}</PopLink>
                      ) : free ? (
                        <PopLink kind="pay" className="btn small pay" href={`/payments/request?pro_num=${p.pro_num}&line=${l.num}`}>페이먼트등록</PopLink>
                      ) : open ? (
                        <span className="muted" title={fill ? "업체명을 적고 저장하면 지급요청을 올릴 수 있습니다." : "업체명이 비어 있어 지급요청할 수 없습니다. 승인이 끝난 프로젝트라 경영관리만 업체명을 고칠 수 있습니다."}>업체명 없음</span>
                      ) : (
                        <span className="btn small teal pay" title="이 줄의 지급요청서를 찾을 수 없습니다. 관리팀에 문의해 주세요.">{st}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!lines.length && (
                <tr><td colSpan={13} className="c muted">
                  {filtered ? "거르기 조건에 맞는 줄이 없습니다. 「초기화」를 눌러 보세요." : "등록된 줄이 없습니다. 아래 「페이먼트 등록 (새 줄)」에서 등록하세요."}
                </td></tr>
              )}
            </tbody>
            <tfoot>
              <tr className="total">
                <td colSpan={6}>합계{filtered ? " (거른 줄만)" : ""}</td><td className="n">{won(sum.e)}</td><td className="n">{won(sum.x)}</td><td className="n">{won(sum.e - sum.x)}</td>
                <td colSpan={4}>수익률 {profitRate(sum.e, sum.x).toFixed(2)}%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </form>

      {/* 표 안의 흰 칸은 이 폼에 속한다 (form 속성) */}
      <form id="bulk" action={saveLinesBulk}>
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <input type="hidden" name="back" value={back} />
      </form>

      {/* 옛 화면 아래 버튼 줄 */}
      <div className="btnbar">
        <Link className="btn" href="/projects">프로젝트 목록보기</Link>
        {anyEditable && !editing && <button className="btn navy" type="submit" form="bulk" title="표에서 고친 줄을 모두 저장합니다">일괄 저장</button>}
        {!locked && (editing ? <Link className="btn" href={`${back}#add`}>페이먼트 등록</Link> : <a className="btn" href="#add">페이먼트 등록</a>)}
        <PopLink kind="report" className="btn" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink>
        <button className="btn navy" type="submit" form="group" title="체크한 줄을 한 지급요청서로 묶습니다">그룹페이먼트</button>
        <Link className="btn" href={`/projects/${p.pro_num}/quotation`}>견적서 작성</Link>
        <Link className="btn" href={`/payments?pro_num=${p.pro_num}`}>요청된 페이먼트</Link>
        <Link className="btn" href={`/cards?event_num=${p.pro_num}`}>등록된 법인카드</Link>
      </div>

      {!editing && formArea}

      {lines.filter((l) => lineEditable(l, p) && !payOf.has(l.num)).map((l) => (
        <form key={l.num} id={`del-${l.num}`} action={removeLine} hidden data-nokeep>
          <input type="hidden" name="pro_num" value={p.pro_num} />
          <input type="hidden" name="num" value={l.num} />
          <input type="hidden" name="back" value={back} />
        </form>
      ))}
      {lines.filter((l) => !payOf.has(l.num) && canFixCompany(me, l, p)).map((l) => (
        <form key={`co${l.num}`} id={`co-${l.num}`} action={fixCompany} hidden data-nokeep>
          <input type="hidden" name="pro_num" value={p.pro_num} />
          <input type="hidden" name="num" value={l.num} />
          <input type="hidden" name="was" value={l.quo_company ?? ""} />
          <input type="hidden" name="back" value={back} />
        </form>
      ))}
      {cardDel && lines.filter((l) => (l.pay_status ?? "").trim() === LINE_STATUS.card).map((l) => {
        const linked = !!l.card_num && cardNums.has(Number(l.card_num));
        return (
          <form key={`c${l.num}`} id={`delc-${l.num}`} action={linked ? removeCardUse : removeLine} hidden data-nokeep>
            {linked ? <input type="hidden" name="num" value={l.card_num ?? ""} /> : <><input type="hidden" name="pro_num" value={p.pro_num} /><input type="hidden" name="num" value={l.num} /></>}
            <input type="hidden" name="back" value={back} />
          </form>
        );
      })}
    </>
  );
}
