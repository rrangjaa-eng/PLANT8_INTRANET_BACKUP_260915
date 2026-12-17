"use client";
import { DATE_RANGE } from "@/lib/dates";
import { useState } from "react";

/**
 * 계산서 발행 줄. 옛 화면처럼 「추가」로 줄을 늘린다. 금액·발행일을 모두 비운 줄은 저장하지 않는다.
 * 금액 칸은 옛 자료처럼 숫자 뒤에 메모를 붙일 수 있다: 22,629,017(카결 28,999,000). 합계에는 맨 앞 숫자만 들어간다.
 */
export function InvoiceRows({ rows, advanceBefore }: { rows: { money: string; date: string; raw?: string }[]; /** 이월된 해: 이 해보다 앞서 발행한 줄에 「선수금」을 붙인다 */ advanceBefore?: number }) {
  const isAdvance = (i: number) => !!advanceBefore && !!rows[i]?.money && /^\d{4}-/.test(rows[i]?.date ?? "") && Number(rows[i].date.slice(0, 4)) < advanceBefore;
  const [n, setN] = useState(Math.max(3, rows.length + 1));
  return (
    <>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="inline">
          <label>금액<input className="num" name="invoice_money" defaultValue={rows[i]?.money ?? ""} maxLength={60} size={26} title="숫자로 시작. 메모는 숫자 뒤 괄호 안에" /></label>
          <label>발행일<input type="date" name="invoice_date" defaultValue={rows[i]?.date ?? ""} {...DATE_RANGE} /></label>
          {isAdvance(i) ? <span className="chip info">선수금</span> : null}
          {rows[i]?.raw ? <small className="muted">저장된 발행일 「{rows[i].raw}」을 날짜로 읽을 수 없습니다. 다시 골라 주세요.</small> : null}
        </div>
      ))}
      <div className="inline">
        <button type="button" className="btn small" onClick={() => setN((x) => x + 1)}>계산서 줄 추가</button>
        <small className="muted">금액 뒤에 (카결 28,999,000)처럼 메모를 붙일 수 있습니다. 합계에는 맨 앞 숫자만 들어갑니다.</small>
      </div>
    </>
  );
}
