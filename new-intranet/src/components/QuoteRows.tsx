"use client";
import { useState } from "react";
import { CategoryPicker } from "./CategoryPicker";
import { AmountFields } from "./AmountFields";
import { NEW_LINE_MAX } from "@/lib/rules";
import { rowLabel, rowName } from "@/lib/form";
import { QuoteCols } from "./QuoteCols";

type C1 = { cate_num: number; cate_title: string };
type C2 = { NUM: number; CATE_NUM: string; SUBCATE_TIT: string };

/** 견적 줄을 표로 여러 줄 한 번에 적는다 (옛 화면의 엑셀식 입력). 비워 둔 줄은 저장하지 않는다. */
export function QuoteRows({ cate1, cate2 }: { cate1: C1[]; cate2: C2[] }) {
  const [n, setN] = useState(5);
  return (
    <>
      <div className="tbl-wrap tbl-cyan entry-tbl">
        <table className="quote-tbl">
          <QuoteCols entry />
          <thead>
            <tr><th>대분류</th><th>소분류</th><th>단가</th><th>수량</th><th>일</th><th>견적가</th><th>비고</th></tr>
          </thead>
          <tbody>
            {Array.from({ length: n }, (_, i) => (
              <tr key={i}>
                <CategoryPicker cate1={cate1} cate2={cate2} idPrefix={`q${i}`} row={rowName(i)} optional />
                <AmountFields withExecute={false} row={rowName(i)} optional />
                <td><input name="remark" maxLength={500} aria-label={rowLabel(rowName(i), "비고")} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="inline">
        <button className="btn primary" type="submit">적은 항목 모두 등록</button>
        <button type="button" className="btn" onClick={() => setN((x) => Math.min(NEW_LINE_MAX, x + 5))}>항목 5개 더</button>
        <small className="muted">대분류와 단가를 적은 항목만 등록됩니다. 수량·일수를 비우면 1로 봅니다.</small>
      </div>
    </>
  );
}
