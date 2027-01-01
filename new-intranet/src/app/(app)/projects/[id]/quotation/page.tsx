import { logoOf } from "@/lib/siteLogo";
import Link from "next/link";
import { JumpDown } from "@/components/JumpDown";
import { QuoteCols } from "@/components/QuoteCols";
import { PopLink } from "@/components/Pop";
import { newOnce } from "@/lib/action";
import { requireUser } from "@/lib/session";
import { snapshot } from "@/lib/db";
import type { Member } from "@/lib/roles";
import { projectFor } from "@/lib/guards";
import { idOf, sp } from "@/lib/form";
import { won } from "@/lib/money";
import { LINE_STATUS, lineEditable, lineStateOf, lineTotals, lockedProject, projectLocked } from "@/lib/rules";
import { linePayments } from "@/lib/repo/payments";
import { LINE_SORT, listLines } from "@/lib/repo/lines";
import { requestInfo } from "@/lib/repo/returned";
import { RequestBar, ReturnedNote } from "@/components/RequestBar";
import { saveReopens } from "@/lib/canDo";
import { SortHead, SortTh, type SortCtx } from "@/components/SortTh";
import { parseSort } from "@/lib/sort";

import { pickableCates } from "@/lib/repo/masters";
import { Flash } from "@/components/Flash";
import { CarryNote } from "@/components/CarryNote";
import { QuoteRows } from "@/components/QuoteRows";
import { Once } from "@/components/Once";
import { addQuoteLines } from "../../lineActions";
import { ListLink } from "@/components/ListLink";
import { ActionForm } from "@/components/ActionForm";
import { PrintButton, PrintUnsaved } from "@/components/PrintButton";
import { lineHref } from "@/lib/lineAnchor";
import { QuotePrint } from "@/components/QuotePrint";
import { quotePrintLines } from "@/lib/quotePrint";
import { reportInfo } from "@/lib/reportInfo";
import { getSettings } from "@/lib/settings";
import type { Settings } from "@/lib/settingsRules";
import { listCode } from "@/lib/projectCode";
import { personName } from "@/lib/personName";

/** 브라우저 탭 이름 (탭을 여러 개 열어도 구분되게) */
export const metadata = { title: "견적서" };

/** 견적 세부 내용 등록 (옛 project/quotation) */
export default async function QuotationPage(props: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireUser();
  const { id } = await props.params;
  const q = sp(await props.searchParams);
  const st = await getSettings();
  return snapshot(() => quotationView(me, idOf(id), q, st)); // 읽는 것 전부를 한 시점으로(재-26). 설정은 몇 초 묵은 값을 나눠 쓰므로 먼저 읽는다
}

async function quotationView(me: Member, id: number, q: Record<string, string>, st: Settings) {
  const p = await projectFor(me, id);
  const request = await requestInfo(me, p);
  const sort = parseSort(q, LINE_SORT);
  const sc: SortCtx = { base: `/projects/${p.pro_num}/quotation`, params: {}, sort };
  // 사용 중지한 분류는 새 줄에 고를 수 없다
  // 줄 상태는 묶인 페이먼트까지 본다(lineStateOf: 상태 칸이 '페이먼트등록'으로 남은 옛 묶인 줄)
  const [lines, { c1, c2 }, payOf] = await Promise.all([listLines(p.pro_num, {}, sort), pickableCates(), linePayments(p.pro_num)]);
  const locked = projectLocked(p);
  const sum = lineTotals(lines).expect;
  const printed = quotePrintLines(lines);
  return (
    <div className="report has-print">
      <PrintUnsaved />
      <QuotePrint
        site={st.siteName} logo={logoOf(st)} printed={{ at: Date.now(), by: personName(me.neo_name, me.neo_id) }} code={listCode(p.project_name).code} info={reportInfo(p)}
        lines={printed} sumExpect={won(sum)}
      />
      <div className="head">
        <h1>견적서 <small className="muted">{p.project_name}</small></h1>
        {!locked && lines.length > 0 && <JumpDown to="quote-list" text="견적 내역" />}
        <div className="row-actions">
          <PrintButton off={printed.length ? undefined : "인쇄할 견적 항목이 없습니다"} />
          <Link className="btn" href={`/projects/${p.pro_num}/lines`}>실행가·페이먼트 등록</Link>
          <PopLink kind="report" className="btn" href={`/projects/${p.pro_num}/preview`}>완료보고서</PopLink>
          <Link className="btn" href={`/projects/${p.pro_num}/edit`}>프로젝트 정보</Link>
          <ListLink className="btn" base="/projects">목록</ListLink>
        </div>
      </div>
      <Flash q={q} />
      <ReturnedNote r={request} />
      {/* 스스로 DB 를 읽는 부품도 여기서 불러 같은 시점으로 읽는다(부품으로 두면 화면을 돌려준 뒤에 따로 읽는다, 삼-04) */}
      {await CarryNote({ p })}
      {locked ? (
        <p className="flash error">{lockedProject(p)}라 견적을 추가할 수 없습니다.</p>
      ) : (
        <ActionForm action={addQuoteLines} className="panel quote-entry">
          <input type="hidden" name="pro_num" value={p.pro_num} />
          <Once />
          {/* 아직 항목이 없으면 빈 줄 다섯, 있으면 하나로 시작한다: 방금 등록한 항목이 빈 다섯 줄 아래로 밀렸다 */}
          <QuoteRows cate1={c1} cate2={c2} onces={Array.from({ length: lines.length ? 1 : 5 }, newOnce)} reopens={saveReopens(p)} />
        </ActionForm>
      )}
      <div className="tbl-wrap tbl-cyan m-cards" id="quote-list">
        <table className="quote-tbl">
          <QuoteCols />
          <SortHead ctx={sc}>
            <tr><SortTh k="cate1" ctx={sc} className="l">대분류</SortTh><SortTh k="cate2" ctx={sc} className="l">소분류</SortTh><SortTh k="price" ctx={sc} className="n">단가</SortTh><SortTh k="qty" ctx={sc} className="n">수량</SortTh><SortTh k="day" ctx={sc} className="n">일</SortTh><SortTh k="expect" ctx={sc} className="n">견적가</SortTh><th className="l">비고</th><SortTh k="status" ctx={sc}>상태</SortTh></tr>
          </SortHead>
          <tbody>
            {lines.map((l) => {
              const pay = payOf.get(l.num) ?? null, state = lineStateOf(l, pay);
              return (
              <tr key={l.num}>
                <td className="l" data-l="대분류">{l.cate1_name}</td><td className="l" data-l="소분류">{l.cate2_name}</td>
                <td className="n" data-l="단가">{won(l.quo_price)}</td><td className="n few" data-l="수량">{won(l.quo_soo)}</td><td className="n few day" data-l="일">{won(l.quo_day)}</td>
                <td className="n" data-l="견적가">{won(l.quo_expect)}</td><td className="wrap" data-l="비고">{l.remark_text}</td><td className="m-full" data-l="상태">
                  {state === LINE_STATUS.registered ? "페이먼트 미등록" : state /* 저장된 값 「페이먼트등록」은 등록이 끝난 것으로 읽힌다 */}
                  {/* 고치는 화면은 실행가·페이먼트 등록 하나다. 고칠 수 있는 항목만 그 화면의 그 항목으로 바로 간다 */}
                  {lineEditable(l, p, pay) && <> <a className="btn mini keep" href={lineHref(p.pro_num, l.num)} aria-label={`${l.cate2_name ?? "항목"} 수정하러 가기`}>수정</a></>}
                </td>
              </tr>
              );
            })}
            {!lines.length && <tr><td colSpan={8} className="c muted">등록된 견적 항목이 없습니다.</td></tr>}
          </tbody>
          <tfoot><tr className="total"><td colSpan={5}>합계</td><td className="n" data-l="견적가">{won(sum)}</td><td /><td /></tr></tfoot>
        </table>
      </div>
      <RequestBar r={request} p={p} back={`/projects/${p.pro_num}/quotation`} st={st} />
    </div>
  );
}
