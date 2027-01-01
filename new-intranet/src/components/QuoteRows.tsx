"use client";
import { useEffect, useRef, useState } from "react";
import { FieldName } from "@/components/FieldName";
import { EntryCells, LineCates } from "./EntryCells";
import { gridPaste } from "./entryGrid";
import { listen } from "./formDom";
import { FORM_SAVED, tellEdited, useKeepGroup } from "./keepGroup";
import { useUnsavedRow } from "./unsavedRows";
import { saveLabel } from "@/lib/canDo";
import { rowName } from "@/lib/form";
import { BLANK, newLineTouched, tellRow, type Vals } from "@/lib/lineMerge";
import { fmtAmount } from "@/lib/money";
import { newOnceToken } from "@/lib/onceToken";
import type { C1, C2 } from "@/lib/pasteCells";
import { lineTotals, NEW_LINE_MAX, previewAmounts } from "@/lib/rules";
import { QuoteCols } from "./QuoteCols";

/** once: 그 줄의 한 번용 표(action.rowsOnce). 줄이 등록되거나 빠질 때까지 바꾸지 않는다 */
type Row = { id: number; v: Vals; once: string };

/**
 * 견적 줄을 표로 여러 줄 한 번에 적는다 (옛 화면의 엑셀식 입력). 비워 둔 줄은 저장하지 않는다.
 * onces: 처음 보이는 줄마다의 한 번용 표. 서버가 만든다(브라우저가 처음 그릴 때와 같아야 한다). 그 수만큼 빈 줄로 시작한다
 */
export function QuoteRows({ cate1, cate2, onces, reopens = false }: { cate1: C1[]; cate2: C2[]; onces: string[]; /** 등록하면 팀장 승인이 풀린다(canDo.saveReopens) */ reopens?: boolean }) {
  const next = useRef(0);
  const blanks = (n: number): Row[] => Array.from({ length: n }, () => ({ id: next.current++, v: BLANK, once: newOnceToken() }));
  const [rows, setRows] = useState<Row[]>(() => onces.map((once, i) => ({ id: i - onces.length, v: BLANK, once })));
  const [note, setNote] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const form = () => box.current?.closest("form") ?? null;
  // 등록이 끝나면 빈 줄로 새로 시작한다: 등록한 값이 남아 있으면 한 번 더 눌렀을 때 같은 항목이 또 등록됐다
  useEffect(() => listen([[window, FORM_SAVED, (e: CustomEvent<HTMLFormElement>) => {
    if (e.detail !== form()) return;
    setRows(blanks(1));
    setNote("");
  }]]), []);
  const touched = rows.filter((r) => newLineTouched(r.v));
  useUnsavedRow(touched.length > 0);
  const nameOf = (n: number) => cate1.find((c) => c.cate_num === n)?.cate_title;
  // 저장이 거절되거나 로그인이 풀렸다 돌아오면 적던 줄을 통째로 되돌려 받는다: 칸마다 따로 채우면 줄이 모자라거나 분류와 금액이 다른 줄에 섞인다(2차 검토 14)
  useKeepGroup({
    key: "quote-rows",
    form,
    get: () => (touched.length ? { orig: [], mine: rows.map(({ v, once }) => ({ v, once })) } : null),
    put: (_orig, mine) => {
      // 맡긴 뒤에 더해 적은 줄도 버리지 않고 뒤에 둔다. 같은 표의 줄은 맡긴 것이다
      const back = mine as Omit<Row, "id">[], more = touched.filter((r) => !back.some((x) => x.once === r.once));
      setRows([...back.map((x) => ({ ...x, id: next.current++ })), ...more]);
      return back.some((x) => newLineTouched(x.v));
    },
    tell: () => rows.flatMap((r, i) => (newLineTouched(r.v) ? [tellRow(rowName(i), BLANK, r.v, nameOf)] : [])).join(" / "),
  });
  /** 마지막 줄에 적으면 빈 줄 하나가 저절로 생긴다 */
  const roomy = (list: Row[]) => (list.length < NEW_LINE_MAX && newLineTouched(list[list.length - 1].v) ? [...list, ...blanks(1)] : list);
  const set = (id: number) => (fn: (o: Vals) => Vals) => setRows((list) => roomy(list.map((r) => (r.id === id ? { ...r, v: fn(r.v) } : r))));
  const paste = (e: React.ClipboardEvent) => {
    const said = gridPaste(e, cate1, cate2, BLANK, (list) => {
      const add = list.slice(0, NEW_LINE_MAX - rows.length);
      // 마지막 줄이 채워지며 저절로 생긴 빈 줄은 빼고 그 자리부터 잇는다
      setRows((r) => roomy([...r.slice(0, rows.length), ...add.map((v) => ({ id: next.current++, v, once: newOnceToken() }))]));
      return add.length;
    });
    if (said === null) return;
    setNote(said);
    tellEdited(form());
  };
  const sum = lineTotals(touched.map(({ v }) => ({ quo_expect: previewAmounts({ price: v.price, qty: v.qty, days: v.days }).expect }))).expect;
  return (
    <LineCates cate1={cate1} cate2={cate2}>
      <div className="tbl-wrap tbl-cyan m-cards entry-tbl" ref={box}>
        <table className="quote-tbl">
          <QuoteCols entry />
          <thead>
            <tr><th className="l"><FieldName req>대분류</FieldName></th><th className="l">소분류</th><th className="n"><FieldName req>단가</FieldName></th><th className="n">수량</th><th className="n">일</th><th className="n">견적가</th><th className="l">비고</th></tr>
          </thead>
          <tbody data-grid="" data-keep-own="" onPaste={paste}>
            {rows.map(({ id, v }, i) => <tr key={id}><EntryCells v={v} set={set(id)} pre="" row={rowName(i)} id={`q${i}`} /></tr>)}
          </tbody>
          <tfoot><tr className="total"><td colSpan={5}>입력한 항목 합계</td><td className="n" data-l="견적가">{fmtAmount(sum)}</td><td /></tr></tfoot>
        </table>
      </div>
      {rows.map(({ id, once }) => <input key={id} type="hidden" name="_row_once" value={once} />)}
      {note && <p className="flash warn" role="status">{note}</p>}
      <div className="inline">
        <button className="btn primary" type="submit">{saveLabel(reopens, "입력한 항목 모두 등록")}</button>
        <button type="button" className="btn" disabled={rows.length >= NEW_LINE_MAX} onClick={() => setRows((r) => [...r, ...blanks(Math.min(5, NEW_LINE_MAX - r.length))])}>항목 5개 추가</button>
      </div>
    </LineCates>
  );
}
