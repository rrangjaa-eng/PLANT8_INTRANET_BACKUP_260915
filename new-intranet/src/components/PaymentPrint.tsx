/**
 * 지급요청서 인쇄용 문서.
 * 화면의 입력 양식을 그대로 찍지 않고 A4 한 장짜리 문서로 따로 짠다. 화면에서는 보이지 않고 인쇄할 때만 나온다.
 * 순서: 제목·결재란 → (금액 표시: 실행가 바뀜·다름) → 행사 → 지급 내용(지급 금액 강조, 지급희망일·지급예정일) → 입금 계좌 → 줄 명세 → 세부사항.
 */
import type { CSSProperties } from "react";
import { payFit } from "@/lib/payPrint";
import { PrintFoot, PrintHead, type PrintStamp } from "./PrintHead";
import { Sign, type SignCell } from "./Sign";

export type PrintLine = { num: number; name: string; price: string; qty: string; day: string; expect: string; execute: string };

export function PaymentPrint(props: PrintStamp & {
  no: number;
  registered: string;
  client: string;
  project: string;
  eventDate: string;
  place: string;
  company: string;
  writer: string;
  supply: string;
  tax: string;
  taxAmount: string;
  pay: string;
  payDate: string;
  payDateReason?: string;
  /** 관리팀이 정한 지급예정일(dueOf). 아직 안 정했으면 빈 글자 → 「-」 (종이로 이체를 처리할 때 필요) */
  dueDate: string;
  bank: string;
  account: string;
  /** 입금 계좌가 업체 등록 계좌와 다르면 그 이름(ACCOUNT_DIFF). 인쇄본을 보고 이체할 때도 알게 계좌번호 옆에 찍는다 */
  accountNote?: string;
  holder: string;
  contact: string;
  phone: string;
  lines: PrintLine[];
  sumExpect: string;
  sumExecute: string;
  remark: string;
  signs: SignCell[];
  /** 결재자가 알아야 할 금액 표시(payNotes): 「실행가 바뀜」·「실행가와 다름」 */
  notes?: { label: string; text: string }[];
}) {
  const p = props;
  const fit = payFit(p);
  const dash = (v: string) => (v.trim() ? v : "-");
  return (
    <section className={fit.dense ? "print-doc pay-print dense" : "print-doc pay-print"} style={{ "--tall": `${fit.tall}pt`, "--pages": fit.pages, "--gap": `${fit.gap}pt`, "--rows": p.lines.length + 2 } as CSSProperties} aria-hidden="true">
      <PrintHead title="페이먼트" sub={`P.NO ${p.no} · 등록일 ${dash(p.registered)}`} site={p.site} logo={p.logo} printed={p.printed}>
        <table className="pd-sign">
          <thead><tr>{p.signs.map((s) => <th key={s.title}>{s.title}</th>)}</tr></thead>
          <tbody>
            <tr>{p.signs.map((s) => <td key={s.title}>{s.name || s.state ? <Sign s={s} /> : " "}</td>)}</tr>
          </tbody>
        </table>
      </PrintHead>

      {!!p.notes?.length && (
        <ul className="pd-notes">{p.notes.map((n) => <li key={n.label}><b>{n.label}</b> {n.text}</li>)}</ul>
      )}

      <table className="pd-info">
        <colgroup><col className="k" /><col /><col className="k" /><col /></colgroup>
        <tbody>
          <tr><th>행사명</th><td colSpan={3}>{dash(p.project)}</td></tr>
          <tr><th>클라이언트</th><td>{dash(p.client)}</td><th>행사일</th><td>{dash(p.eventDate)}</td></tr>
          <tr><th>장소</th><td>{dash(p.place)}</td><th>등록자</th><td>{dash(p.writer)}</td></tr>
        </tbody>
      </table>

      <h2>지급 내용</h2>
      <table className="pd-info">
        <colgroup><col className="k" /><col /><col className="k" /><col /></colgroup>
        <tbody>
          <tr><th>업체</th><td colSpan={3} className="strong">{dash(p.company)}</td></tr>
          <tr><th>공급가</th><td className="n">{dash(p.supply)}</td><th>세금</th><td>{dash(p.tax)}{p.taxAmount ? ` · 세액 ${p.taxAmount}` : ""}</td></tr>
          <tr className="pay"><th>지급 금액</th><td className="n">{dash(p.pay)} 원</td><th>지급희망일</th><td>{dash(p.payDate)}{p.payDateReason ? <small> ({p.payDateReason})</small> : null}</td></tr>
          <tr><th>지급예정일</th><td colSpan={3}>{dash(p.dueDate)}</td></tr>
        </tbody>
      </table>

      <h2>입금 계좌</h2>
      <table className="pd-info">
        <colgroup><col className="k" /><col /><col className="k" /><col /></colgroup>
        <tbody>
          <tr><th>은행</th><td>{dash(p.bank)}</td><th>계좌번호</th><td className="strong">{dash(p.account)}{p.accountNote ? <small> ({p.accountNote})</small> : null}</td></tr>
          <tr><th>예금주</th><td colSpan={3}>{dash(p.holder)}</td></tr>
          <tr><th>업체 담당자</th><td>{dash(p.contact)}</td><th>연락처</th><td>{dash(p.phone)}</td></tr>
        </tbody>
      </table>

      <h2>지급 항목</h2>
      <table className="pd-lines">
        <thead><tr><th>번호</th><th className="l">항목</th><th className="n">단가</th><th className="n">수량</th><th className="n">일</th><th className="n">견적가</th><th className="n">실행가</th></tr></thead>
        <tbody>
          {p.lines.map((l) => (
            <tr key={l.num}><td className="keep">{l.num}</td><td className="l">{l.name}</td><td className="n">{l.price}</td><td className="n">{l.qty}</td><td className="n">{l.day}</td><td className="n">{l.expect}</td><td className="n">{l.execute}</td></tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={5}>합계</td><td className="n">{p.sumExpect}</td><td className="n">{p.sumExecute}</td></tr></tfoot>
      </table>

      <h2>세부사항</h2>
      <div className="pd-remark">{p.remark.trim() || "-"}</div>
      <PrintFoot site={p.site} printed={p.printed} />
    </section>
  );
}
