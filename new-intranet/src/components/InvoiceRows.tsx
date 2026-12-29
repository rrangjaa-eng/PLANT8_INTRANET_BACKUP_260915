"use client";
import { DateInput } from "@/components/DateInput";
import { DATE_RANGE, showDate } from "@/lib/dates";
import { ClashNote } from "./ClashNote";
import { useKeptValue } from "./keepGroup";
import { keptRaw, sameInvoices, savedInvoices, type InvoiceRow } from "@/lib/sameSaved";

type Row = InvoiceRow;
const EMPTY: Row = { money: "", date: "" };
const say = (l: Row[]) => savedInvoices(l).map((r) => `${r.money || "금액 없음"} (${showDate(r.date) || r.raw || "발행일 없음"})`).join(", ");
/** 끝의 빈 줄을 정리하고 적을 자리를 남긴다(앞쪽 줄의 차례는 그대로: 줄마다 붙는 표시가 차례로 맞춰진다) */
const pad = (rows: Row[]) => {
  let n = rows.length;
  while (n && !rows[n - 1].money.trim() && !rows[n - 1].date && !keptRaw(rows[n - 1])) n--;
  const has = rows.slice(0, n);
  return [...has, ...Array.from({ length: Math.max(1, 3 - has.length) }, () => EMPTY)];
};

/**
 * 계산서 발행 줄. 옛 화면처럼 「추가」로 줄을 늘린다. 금액·발행일을 모두 비운 줄은 저장하지 않는다.
 * 금액 칸은 옛 자료처럼 숫자 뒤에 메모를 붙일 수 있다: 22,629,017(카결 28,999,000). 합계에는 맨 앞 숫자만 들어간다.
 * 다시 저장 충돌 때는 계산서 전체를 한 덩어리로 합친다(1차 검토 3): 줄에 번호가 없어, 한 사람이 가운데 줄을 지우고 다른 사람이 줄을 더하면
 * 차례로 합칠 때 금액과 날짜가 서로 다른 계산서의 것으로 섞인다.
 */
export function InvoiceRows({ rows, advance = [] }: {
  rows: { money: string; date: string; raw?: string }[];
  /** 줄마다 「선수금」인가 (rows 와 같은 순서). 판단은 서버가 carryRules.advanceFlags 로 한다. 이 부품은 연도를 읽지 않는다 */
  advance?: boolean[];
}) {
  const now: Row[] = rows.map((r) => ({ money: r.money, date: r.date, ...(r.raw && { raw: r.raw, alone: !r.money }) }));
  const { box, val: list, setVal: setList, clash, take } = useKeptValue<Row[]>({ key: "invoices", now, same: sameInvoices, load: pad, tell: (v) => `계산서: ${say(v) || "(모두 삭제)"}` });
  const set = (i: number, patch: Partial<Row>) => setList((l) => l.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  // 저장된 줄의 표시(선수금)는 그 줄 내용이 저장된 그대로일 때만 맞다
  const kept = (i: number) => !!rows[i] && !!list[i] && rows[i].money === list[i].money && rows[i].date === list[i].date && (rows[i].raw || "") === (list[i].raw ?? "");
  return (
    <div className="keep-own" data-keep-own="" data-clash={clash ? "1" : undefined} ref={box as React.Ref<HTMLDivElement>}>
      {list.map((r, i) => (
        <div key={i} className="inline">
          <label>금액<input className="num" name="invoice_money" value={r.money} onChange={(e) => set(i, { money: e.target.value })} maxLength={60} size={26} title="숫자로 시작. 메모는 숫자 뒤 괄호 안에" /></label>
          <label>발행일<DateInput name="invoice_date" value={r.date} onChange={(e) => set(i, { date: e.target.value, raw: undefined })} {...DATE_RANGE} /></label>
          <input type="hidden" name="invoice_raw" value={keptRaw(r)} />
          {advance[i] && kept(i) ? <span className="chip info">선수금</span> : null}
          {keptRaw(r) ? <small className="muted">저장된 발행일: 「{keptRaw(r)}」. 날짜를 선택하면 바뀌고, 비워 두면 그대로 둡니다.</small> : null}
        </div>
      ))}
      {clash && <ClashNote label="계산서" other={say(clash)} onTake={take} />}
      <div className="inline">
        <button type="button" className="btn small" onClick={() => setList((l) => [...l, EMPTY])}>계산서 항목 추가</button>
        <small className="muted">금액 뒤에 (카결 28,999,000)처럼 메모를 추가할 수 있습니다. 합계에는 맨 앞 숫자만 반영됩니다.</small>
      </div>
    </div>
  );
}
