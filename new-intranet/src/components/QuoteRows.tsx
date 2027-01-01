"use client";
import { useEffect, useRef, useState } from "react";
import { FieldName } from "@/components/FieldName";
import { FORM_SAVED, useKeepGroup } from "./keepGroup";
import { CategoryPicker } from "./CategoryPicker";
import { AmountFields } from "./AmountFields";
import { NEW_LINE_MAX } from "@/lib/rules";
import { rowLabel, rowName } from "@/lib/form";
import { QuoteCols } from "./QuoteCols";

type C1 = { cate_num: number; cate_title: string };
type C2 = { NUM: number; CATE_NUM: string; SUBCATE_TIT: string };

/** 처음 보이는 줄 수 */
const FIRST = 5;

/** 견적 줄을 표로 여러 줄 한 번에 적는다 (옛 화면의 엑셀식 입력). 비워 둔 줄은 저장하지 않는다. */
export function QuoteRows({ cate1, cate2 }: { cate1: C1[]; cate2: C2[] }) {
  const [n, setN] = useState(FIRST);
  const [gen, setGen] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  // 등록이 끝나면 줄을 새로 그린다: 폼은 그대로라 분류·금액처럼 부품이 값을 쥔 칸에 등록한 값이 남아, 한 번 더 누르면 같은 항목이 또 등록됐다
  useEffect(() => {
    const done = (e: Event) => {
      if ((e as CustomEvent<HTMLFormElement>).detail !== box.current?.closest("form")) return;
      setGen((g) => g + 1);
      setN(FIRST);
    };
    window.addEventListener(FORM_SAVED, done);
    return () => window.removeEventListener(FORM_SAVED, done);
  }, []);
  // 줄 수도 되돌려 받는다: 저장이 거절되거나 로그인이 풀렸다 돌아오면 줄이 다시 5개라 6번째부터 적던 것이 들어갈 칸이 없었다(2차 검토 14).
  // 줄이 생기면 칸 값은 FormKeeper 가 이어서 채운다
  useKeepGroup({
    key: "quote-rows",
    form: () => box.current?.closest("form") ?? null,
    get: () => (n > FIRST ? { orig: FIRST, mine: n } : null),
    put: (_orig, mine) => {
      setN((x) => Math.min(NEW_LINE_MAX, Math.max(x, Number(mine) || 0)));
      return false;
    },
    // 줄 수만 맡는다. 줄에 적은 것은 칸마다 따로 남긴다
    tell: () => "",
  });
  return (
    <>
      <div className="tbl-wrap tbl-cyan m-cards entry-tbl" ref={box}>
        <table className="quote-tbl">
          <QuoteCols entry />
          <thead>
            <tr><th className="l"><FieldName req>대분류</FieldName></th><th className="l">소분류</th><th className="n"><FieldName req>단가</FieldName></th><th className="n">수량</th><th className="n">일</th><th className="n">견적가</th><th className="l">비고</th></tr>
          </thead>
          <tbody>
            {Array.from({ length: n }, (_, i) => (
              <tr key={`${gen}-${i}`}>
                <CategoryPicker cate1={cate1} cate2={cate2} idPrefix={`q${i}`} row={rowName(i)} optional />
                <AmountFields withExecute={false} row={rowName(i)} optional />
                <td className="l m-full" data-l="비고"><input name="remark" maxLength={500} aria-label={rowLabel(rowName(i), "비고")} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="inline">
        <button className="btn primary" type="submit">입력한 항목 모두 등록</button>
        <button type="button" className="btn" onClick={() => setN((x) => Math.min(NEW_LINE_MAX, x + 5))}>항목 5개 추가</button>
        <small className="muted">수량·일수를 비우면 1로 봅니다.</small>
      </div>
    </>
  );
}
