import Link from "next/link";
import { requireUser } from "@/lib/session";
import { projectFor } from "@/lib/guards";
import { sp, won } from "@/lib/form";
import { projectLocked } from "@/lib/rules";
import { listLines } from "@/lib/repo/lines";
import { listCate1, listCate2 } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { CategoryPicker } from "@/components/CategoryPicker";
import { AmountFields } from "@/components/AmountFields";
import { addQuoteLine } from "../../lineActions";

/** 견적 세부 내용 등록 (옛 project/quotation) */
export default async function QuotationPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { id } = await props.params;
  const q = sp(await props.searchParams);
  const p = await projectFor(me, Number(id));
  const [lines, c1, c2] = await Promise.all([listLines(p.pro_num), listCate1(), listCate2()]);
  const locked = projectLocked(p);
  const sum = lines.reduce((s, l) => s + Number(l.quo_expect), 0);
  return (
    <>
      <div className="head">
        <h1>견적서 <small className="muted">{p.project_name}</small></h1>
        <div className="row-actions">
          <Link className="btn" href={`/projects/${p.pro_num}/lines`}>페이먼트(실행)</Link>
          <Link className="btn" href={`/projects/${p.pro_num}/preview`} target="_blank">미리보기</Link>
          <Link className="btn" href="/projects">목록</Link>
        </div>
      </div>
      <Flash q={q} />
      {locked ? (
        <p className="flash error">관리팀·대표 승인이 끝난 프로젝트라 견적을 더할 수 없습니다.</p>
      ) : (
        <form action={addQuoteLine} className="panel filters">
          <input type="hidden" name="pro_num" value={p.pro_num} />
          <CategoryPicker cate1={c1} cate2={c2} />
          <AmountFields withExecute={false} />
          <label>비고<input name="remark" maxLength={1000} size={20} /></label>
          <button className="btn primary" type="submit">등록</button>
        </form>
      )}
      <div className="tbl-wrap tbl-cyan">
        <table>
          <thead>
            <tr><th>대분류</th><th>소분류</th><th className="n">단가</th><th className="n">수량</th><th className="n">일</th><th className="n">견적가</th><th>비고</th><th>상태</th></tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.num}>
                <td>{l.cate1_name}</td><td>{l.cate2_name}</td>
                <td className="n">{won(l.quo_price)}</td><td className="n">{won(l.quo_soo)}</td><td className="n">{won(l.quo_day)}</td>
                <td className="n">{won(l.quo_expect)}</td><td className="wrap">{l.quo_remark}</td><td>{l.pay_status}</td>
              </tr>
            ))}
            {!lines.length && <tr><td colSpan={8} className="c muted">등록된 견적 줄이 없습니다.</td></tr>}
          </tbody>
          <tfoot><tr className="total"><td colSpan={5}>합계</td><td className="n">{won(sum)}</td><td colSpan={2} /></tr></tfoot>
        </table>
      </div>
      <p className="muted">줄 수정·삭제와 실행가 입력은 페이먼트 화면에서 합니다.</p>
    </>
  );
}
