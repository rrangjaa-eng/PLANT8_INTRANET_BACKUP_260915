import Link from "next/link";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { qs, sp, won } from "@/lib/form";
import { LINE_STATUS, lineEditable, parseQuoNums, profitRate, projectLocked } from "@/lib/rules";
import { listLines, usedCategories } from "@/lib/repo/lines";
import { paymentsForProject } from "@/lib/repo/payments";
import { listCate1, listCate2, listPartners } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { CategoryPicker } from "@/components/CategoryPicker";
import { AmountFields } from "@/components/AmountFields";
import { PartnerInput } from "@/components/PartnerInput";
import { ConfirmButton } from "@/components/Confirm";
import { removeLine, saveLine } from "../../lineActions";

/** 페이먼트(실행 견적) 화면 (옛 project/payment) */
export default async function LinesPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { id } = await props.params;
  const q = sp(await props.searchParams);
  const p = await projectFor(me, Number(id));
  const f = { cate1: q.cate1, cate2: q.cate2, company: q.company };
  const [lines, used, payments, c1, c2, partners] = await Promise.all([
    listLines(p.pro_num, f),
    usedCategories(p.pro_num),
    paymentsForProject(p.pro_num),
    listCate1(),
    listCate2(),
    listPartners("", 0, 5000),
  ]);
  const payOf = new Map<number, number>();
  for (const pay of payments) for (const n of parseQuoNums(pay.quo_num)) if (!payOf.has(n)) payOf.set(n, pay.num);
  const locked = projectLocked(p);
  const editing = q.edit ? lines.find((l) => l.num === Number(q.edit)) : undefined;
  const base = `/projects/${p.pro_num}/lines`;
  const back = base + qs(f);
  const sum = lines.reduce((s, l) => ({ e: s.e + Number(l.quo_expect), x: s.x + Number(l.quo_execute) }), { e: 0, x: 0 });
  const cate1Names = [...new Set(used.map((u) => u.cate1_name).filter(Boolean))];
  const cate2Names = [...new Set(used.map((u) => u.cate2_name).filter(Boolean))];

  const partnerNames = [...new Set(partners.map((x) => x.company ?? "").filter(Boolean))];
  const formArea =
    editing && lineEditable(editing, p) ? (
      <form action={saveLine} className="panel filters" key={`e${editing.num}`}>
        <h2 className="wide">줄 수정</h2>
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <input type="hidden" name="num" value={editing.num} />
        <input type="hidden" name="back" value={back} />
        <CategoryPicker cate1={c1} cate2={c2} value={{ cate1: editing.cate1_num, cate2: editing.cate2_num, cate1_name: editing.cate1_name, cate2_name: editing.cate2_name }} />
        <AmountFields withExecute value={{ price: editing.quo_price, qty: editing.quo_soo, days: editing.quo_day, execute: editing.quo_execute }} />
        <PartnerInput names={partnerNames} defaultValue={editing.quo_company ?? ""} />
        <label>비고<input name="remark" defaultValue={editing.quo_remark ?? ""} maxLength={1000} size={20} /></label>
        <button className="btn primary" type="submit">저장</button>
        <Link className="btn" href={back}>취소</Link>
      </form>
    ) : locked ? null : (
      <form action={saveLine} className="panel filters" key="new" id="add">
        <h2 className="wide">페이먼트 등록 (새 줄)</h2>
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <input type="hidden" name="back" value={back} />
        <CategoryPicker cate1={c1} cate2={c2} />
        <AmountFields withExecute />
        <PartnerInput names={partnerNames} />
        <label>비고<input name="remark" maxLength={1000} size={20} /></label>
        <button className="btn primary" type="submit">등록</button>
      </form>
    );

  return (
    <>
      {/* 옛 화면처럼 맨 위 테두리 상자에 거르개 */}
      <form className="panel filters lines-filter" method="get">
        <select name="cate1" defaultValue={f.cate1 ?? ""} aria-label="대분류"><option value="">:::::::::: 대분류 ::::::::::</option>{cate1Names.map((n) => <option key={n}>{n}</option>)}</select>
        <select name="cate2" defaultValue={f.cate2 ?? ""} aria-label="소분류"><option value="">:::::::::: 소분류 ::::::::::</option>{cate2Names.map((n) => <option key={n}>{n}</option>)}</select>
        <label className="inline"><b>업체명:</b><input name="company" defaultValue={f.company ?? ""} size={24} /></label>
        <button className="btn" type="submit">거르기</button>
        {(f.cate1 || f.cate2 || f.company) && <Link className="btn" href={base}>초기화</Link>}
      </form>

      <h1 className="lines-title">최종 실행가 및 페이먼트 작성</h1>
      <div className="panel crumbbar">
        <span>
          <Link href="/projects">홈으로</Link> &gt; <Link href={`/projects/${p.pro_num}/edit`}>{p.project_name}</Link> &gt; 페이먼트 등록
        </span>
        {!locked && !editing && <a className="btn" href="#add">새 줄 등록하기</a>}
      </div>
      <Flash q={q} />
      <p className="note">
        {locked
          ? "*관리팀·대표 승인이 끝난 프로젝트라 줄을 더하거나 고칠 수 없습니다."
          : "*페이먼트 승인단계에서 견적가를 수정하고 싶으면 견적등록에서 수정하세요."}
      </p>

      {editing && formArea}

      <form method="get" action="/payments/request" id="group">
        <input type="hidden" name="pro_num" value={p.pro_num} />
        <div className="tbl-wrap tbl-cyan lines-tbl">
          <table>
            <thead>
              <tr>
                <th className="c">선택</th><th>대분류</th><th>소분류</th><th>단가</th><th>수량</th><th>일</th>
                <th>최종견적가</th><th>최종실행가</th><th>매출이익</th><th>업체명</th><th>비고</th><th>저장</th><th>페이먼트</th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => {
                const st = (l.pay_status ?? LINE_STATUS.registered).trim();
                const payNum = payOf.get(l.num);
                const card = st === LINE_STATUS.card;
                const free = !card && !payNum && st === LINE_STATUS.registered && !locked;
                const done = st === LINE_STATUS.ceo;
                return (
                  <tr key={l.num} className={done ? "done" : undefined}>
                    <td className="c">{free && <input type="checkbox" name="line" value={l.num} aria-label={`${l.cate2_name ?? ""} 줄 선택`} />}</td>
                    <td><span className="cell">{l.cate1_name}</span></td>
                    <td><span className="cell">{l.cate2_name}</span></td>
                    <td><span className="cell n">{won(l.quo_price)}</span></td>
                    <td><span className="cell n">{won(l.quo_soo)}</span></td>
                    <td><span className="cell n">{won(l.quo_day)}</span></td>
                    <td><span className="cell n calc">{won(l.quo_expect)}</span></td>
                    <td><span className="cell n">{won(l.quo_execute)}</span></td>
                    <td><span className="cell n calc">{won(l.quo_benefit)}</span></td>
                    <td><span className="cell">{l.quo_company}</span></td>
                    <td>{l.quo_remark ? <span className="cell l">{l.quo_remark}</span> : null}</td>
                    <td className="row-actions">
                      {lineEditable(l, p) && (
                        <>
                          <Link className="btn small" href={base + qs({ ...f, edit: l.num })}>수정</Link>
                          <ConfirmButton message="이 줄을 삭제하시겠습니까?" className="btn small danger" form={`del-${l.num}`}>삭제</ConfirmButton>
                        </>
                      )}
                    </td>
                    <td>
                      {card ? (
                        <Link className="btn small teal pay" href={`/cards?event_num=${p.pro_num}`}>{st}</Link>
                      ) : payNum ? (
                        <Link className="btn small teal pay" href={`/payments/request?num=${payNum}`} title={`지급요청 P.NO ${payNum}`}>{st}</Link>
                      ) : free ? (
                        <Link className="btn small pay" href={`/payments/request?pro_num=${p.pro_num}&line=${l.num}`}>페이먼트등록</Link>
                      ) : (
                        <span className={st === LINE_STATUS.registered ? "btn small pay" : "btn small teal pay"}>{st}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
              {!lines.length && <tr><td colSpan={13} className="c muted">줄이 없습니다.</td></tr>}
            </tbody>
            <tfoot>
              <tr className="total">
                <td colSpan={6}>합계</td><td className="n">{won(sum.e)}</td><td className="n">{won(sum.x)}</td><td className="n">{won(sum.e - sum.x)}</td>
                <td colSpan={4}>수익률 {profitRate(sum.e, sum.x).toFixed(2)}%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </form>

      {/* 옛 화면 아래 버튼 줄 */}
      <div className="btnbar">
        <Link className="btn" href="/projects">프로젝트 목록보기</Link>
        {!locked && <a className="btn" href="#add">페이먼트 등록</a>}
        <Link className="btn" href={`/projects/${p.pro_num}/preview`} target="_blank">완료보고 미리보기</Link>
        {!locked && <button className="btn navy" type="submit" form="group" title="체크한 줄을 한 지급요청서로 묶습니다">그룹페이먼트</button>}
        <Link className="btn" href={`/projects/${p.pro_num}/quotation`}>견적서 작성</Link>
        <Link className="btn" href={`/payments?pro_num=${p.pro_num}`}>요청된 페이먼트</Link>
        <Link className="btn" href={`/cards?event_num=${p.pro_num}`}>등록된 법인카드</Link>
      </div>

      {!editing && formArea}

      {lines.filter((l) => lineEditable(l, p)).map((l) => (
        <form key={l.num} id={`del-${l.num}`} action={removeLine} hidden>
          <input type="hidden" name="pro_num" value={p.pro_num} />
          <input type="hidden" name="num" value={l.num} />
          <input type="hidden" name="back" value={back} />
        </form>
      ))}
    </>
  );
}
